'use strict';

const vscode = require('vscode');
const crypto = require('node:crypto');
const path = require('node:path');
const { blocksOf } = require('./documents');
const { filterTags } = require('./tagfilter');
const { wantText } = require('./redirect');

const VIEW_TYPE = 'markdownRun.preview';
const BUILT_IN = 'vscode.markdown-language-features';
/** A task-list item: `- [ ] …`, `* [x] …`, `1. [X] …`, also in block quotes. Group 1 ends at the box's inside. */
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/;

/** @type {Set<PreviewView>} */
const views = new Set();

/**
 * The preview as a custom editor: listed in "Reopen Editor With" beside VS Code's own
 * Markdown Preview, opening in place of the file's tab, one view per tab.
 * @implements {vscode.CustomTextEditorProvider}
 */
class PreviewEditorProvider {
	/**
	 * @param {vscode.ExtensionContext} context
	 * @param {import('./runner').Runner} runner
	 * @param {Record<'run' | 'stop' | 'show' | 'copy', (block: any) => unknown>} actions
	 */
	constructor(context, runner, actions) {
		this.context = context;
		this.runner = runner;
		this.actions = actions;
	}

	/** @param {vscode.TextDocument} document @param {vscode.WebviewPanel} panel */
	async resolveCustomTextEditor(document, panel) {
		await new PreviewView(this, document, panel).load();
	}
}

/** The view in the active tab, if it's a preview. */
function activeView() {
	return [...views].find((view) => view.panel.active);
}

/** Opens a Markdown file in the preview in place of its tab, as choosing it in "Reopen Editor With" does. */
async function openPreview(uri, viewColumn) {
	const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
	if (!target) {
		void vscode.window.showInformationMessage('Open a Markdown file to preview it.');
		return;
	}
	const column = viewColumn ?? vscode.window.tabGroups.activeTabGroup.viewColumn;
	await vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE, column);
	await closeTabs(target, column, (tab) => tab.input instanceof vscode.TabInputText);
}

/** One preview tab: a webview showing one document, rendered by VS Code's own Markdown engine. */
class PreviewView {
	#ticket = 0;
	#timer;
	#disposables;

	/**
	 * @param {PreviewEditorProvider} provider
	 * @param {vscode.TextDocument} document
	 * @param {vscode.WebviewPanel} panel
	 */
	constructor({ context, runner, actions }, document, panel) {
		this.context = context;
		this.runner = runner;
		this.actions = actions;
		this.document = document;
		this.panel = panel;

		panel.webview.options = { enableScripts: true, localResourceRoots: this.#roots() };
		this.#disposables = [
			panel.webview.onDidReceiveMessage((message) => this.#receive(message)),
			vscode.workspace.onDidChangeTextDocument((event) => {
				if (sameUri(event.document.uri, document.uri)) this.#schedule();
			}),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (['markdown', 'markdownRun', 'editor'].some((section) => event.affectsConfiguration(section))) void this.load();
			}),
			runner.onDidChange(() => this.#postState()),
		];
		panel.onDidDispose(() => this.#dispose());
		views.add(this);
	}

	/** Loads the whole page (on open, and when settings change). */
	async load() {
		const ticket = ++this.#ticket;
		const html = await this.#page();
		if (ticket === this.#ticket && views.has(this)) this.panel.webview.html = html;
	}

	/** Shows the file's text at the given line: in its visible editor, or else in place of this tab. */
	async showSource(line) {
		wantText(this.document.uri);
		const selection = Number.isInteger(line) ? new vscode.Range(line, 0, line, 0) : undefined;
		const visible = vscode.window.visibleTextEditors.find((editor) => sameUri(editor.document.uri, this.document.uri));
		if (visible) {
			await vscode.window.showTextDocument(this.document, { viewColumn: visible.viewColumn, selection });
			return;
		}
		const column = this.panel.viewColumn ?? vscode.ViewColumn.Active;
		await vscode.window.showTextDocument(this.document, { viewColumn: column, selection });
		await closeTabs(this.document.uri, column, (tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === VIEW_TYPE);
	}

	#dispose() {
		clearTimeout(this.#timer);
		views.delete(this);
		for (const disposable of this.#disposables) disposable.dispose();
	}

	#schedule() {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.#refresh(), 150);
	}

	/** Sends the page new content in place, keeping its scroll. */
	async #refresh() {
		const ticket = ++this.#ticket;
		const html = await render(this.document);
		if (ticket !== this.#ticket || !views.has(this)) return;
		void this.panel.webview.postMessage({ type: 'update', html, ...this.#blockState() });
	}

	#postState() {
		void this.panel.webview.postMessage({ type: 'state', running: this.#blockState().running });
	}

	#blockState() {
		const blocks = blocksOf(this.document);
		return {
			blocks: blocks.map(({ key, code }) => ({ key, code })),
			running: blocks.filter((block) => this.runner.isRunning(block)).map((block) => block.key),
		};
	}

	async #receive(message) {
		if (typeof message?.type !== 'string') return;
		switch (message.type) {
			case 'ready':
				return this.#refresh(); // a (re)loaded page: make sure it shows the latest text
			case 'run':
			case 'stop':
			case 'show':
			case 'copy': {
				const block = blocksOf(this.document).find(({ key }) => key === message.key);
				return block && this.actions[message.type](block);
			}
			case 'copyText':
				return this.actions.copy({ command: String(message.text) });
			case 'toggleTask':
				return this.#toggleTask(Number(message.line));
			case 'link':
				return this.#openLink(String(message.href));
			case 'reveal':
				return this.showSource(Number(message.line));
		}
	}

	/** Ticks or unticks the task-list item on that line of the source (`- [ ]` ↔ `- [x]`). */
	async #toggleTask(line) {
		if (!Number.isInteger(line) || line < 0 || line >= this.document.lineCount) return;
		const match = TASK.exec(this.document.lineAt(line).text);
		if (!match) return;
		const at = match[1].length;
		const edit = new vscode.WorkspaceEdit();
		edit.replace(this.document.uri, new vscode.Range(line, at, line, at + 1), match[2] === ' ' ? 'x' : ' ');
		await vscode.workspace.applyEdit(edit);
	}

	async #openLink(href) {
		if (/^(https?|mailto):/i.test(href)) return vscode.env.openExternal(vscode.Uri.parse(href));
		if (/^[a-z][\w+.-]*:/i.test(href) && !/^file:/i.test(href)) return; // command:, vscode: and the like aren't followed
		const [link, fragment = ''] = href.split('#');
		if (!link) return;
		const line = /^L(\d+)/i.exec(fragment)?.[1];
		const selection = line ? new vscode.Range(Number(line) - 1, 0, Number(line) - 1, 0) : undefined;
		const viewColumn = this.panel.viewColumn ?? vscode.ViewColumn.Active;
		await vscode.commands.executeCommand('vscode.open', resolveLink(this.document, link), { viewColumn, selection });
	}

	#roots() {
		return [
			vscode.Uri.joinPath(this.context.extensionUri, 'media'),
			...contributions().roots,
			...(vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri),
			...(this.document.uri.scheme === 'file' ? [vscode.Uri.joinPath(this.document.uri, '..')] : []),
		];
	}

	#media(name) {
		return this.panel.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', name));
	}

	async #page() {
		const { webview } = this.panel;
		const { document } = this;
		const nonce = crypto.randomBytes(16).toString('base64');
		const markdown = vscode.workspace.getConfiguration('markdown', document.uri);
		const editor = vscode.workspace.getConfiguration('editor', { uri: document.uri, languageId: 'markdown' });
		const contributed = contributions();
		const body = await render(document);

		const fonts = [
			markdown.get('preview.fontFamily') ? `--markdown-font-family: ${markdown.get('preview.fontFamily')};` : '',
			Number.isFinite(markdown.get('preview.fontSize')) ? `--markdown-font-size: ${markdown.get('preview.fontSize')}px;` : '',
			Number.isFinite(markdown.get('preview.lineHeight')) ? `--markdown-line-height: ${markdown.get('preview.lineHeight')};` : '',
		].join(' ');
		const stylesheets = [
			...contributed.styles.map((uri) => webview.asWebviewUri(uri)),
			...userStyles(webview, document, markdown.get('styles', [])),
			this.#media('preview.css'),
		]
			.map((href) => `<link rel="stylesheet" href="${attr(String(href))}">`)
			.join('\n\t\t');
		// Ours runs first (it shares the webview API with any script that asks for it); then the
		// scripts other extensions give the preview, such as Mermaid's.
		const scripts = [
			{ src: this.#media('preview.js'), module: false },
			...contributed.scripts.map(({ uri, module }) => ({ src: webview.asWebviewUri(uri), module })),
		]
			.map(({ src, module }) => `<script nonce="${nonce}"${module ? ' type="module"' : ''} src="${attr(String(src))}"></script>`)
			.join('\n\t\t');
		const csp = [
			"default-src 'none'",
			`img-src ${webview.cspSource} https: data:`,
			`media-src ${webview.cspSource} https: data:`,
			`style-src ${webview.cspSource} https: 'unsafe-inline'`,
			`font-src ${webview.cspSource} https: data:`,
			`script-src 'nonce-${nonce}' ${webview.cspSource}`, // the source lets modules load their chunks
			`worker-src ${webview.cspSource} blob:`,
			`connect-src ${webview.cspSource}`,
		].join('; ');
		const bodyClass = [
			'vscode-body',
			editor.get('scrollBeyondLastLine') ? 'scrollBeyondLastLine' : '',
			editor.get('wordWrap', 'off') !== 'off' ? 'wordWrap' : '',
		].join(' ');

		return `<!DOCTYPE html>
<html style="${attr(fonts)}">
	<head>
		<meta charset="UTF-8">
		<meta http-equiv="Content-Security-Policy" content="${attr(csp)}">
		${stylesheets}
		<meta id="markdown-run-state" data-state="${attr(JSON.stringify(this.#blockState()))}">
		<base href="${attr(webview.asWebviewUri(document.uri).toString())}">
	</head>
	<body class="${bodyClass.trim()}">
		<div class="markdown-body" dir="auto">${body}</div>
		${scripts}
	</body>
</html>`;
	}
}

/** Closes the file's tabs in one group that match: how a reopen replaces one editor with another. */
async function closeTabs(uri, viewColumn, matches) {
	const group = vscode.window.tabGroups.all.find((candidate) => candidate.viewColumn === viewColumn);
	const tabs = (group?.tabs ?? []).filter((tab) => sameUri(tab.input?.uri, uri) && matches(tab) && !tab.isDirty);
	if (tabs.length) await vscode.window.tabGroups.close(tabs, true);
}

/** HTML from VS Code's own Markdown engine (with every extension's markdown-it plugins), with GFM's tag filter. */
async function render(document) {
	try {
		return filterTags(String(await vscode.commands.executeCommand('markdown.api.render', document)));
	} catch {
		try {
			return filterTags(String(await vscode.commands.executeCommand('markdown.api.render', document.getText())));
		} catch (error) {
			return `<p>Couldn’t render this file: ${escapeHtml(String(error?.message ?? error))}</p>`;
		}
	}
}

/**
 * What extensions give VS Code's Markdown preview: stylesheets (its own markdown.css and
 * highlight.css, KaTeX's for math) and scripts (Mermaid's), with the folders they load from.
 * The built-in preview's own script is left out: it drives that preview, not this one.
 */
function contributions() {
	const styles = [];
	const scripts = [];
	const roots = [];
	const extensions = [...vscode.extensions.all].sort((a, b) => Number(b.id === BUILT_IN) - Number(a.id === BUILT_IN));
	for (const extension of extensions) {
		const contributes = extension.packageJSON?.contributes ?? {};
		const ownStyles = arrayOf(contributes['markdown.previewStyles']).filter((style) => typeof style === 'string');
		const ownScripts = extension.id === BUILT_IN ? [] : arrayOf(contributes['markdown.previewScripts']);
		if (!ownStyles.length && !ownScripts.length) continue;
		roots.push(extension.extensionUri);
		for (const style of ownStyles) styles.push(vscode.Uri.joinPath(extension.extensionUri, style));
		for (const script of ownScripts) {
			const file = typeof script === 'string' ? script : script?.path;
			if (typeof file === 'string') {
				scripts.push({ uri: vscode.Uri.joinPath(extension.extensionUri, file), module: script?.type === 'module' });
			}
		}
	}
	return { styles, scripts, roots };
}

function arrayOf(value) {
	return Array.isArray(value) ? value : [];
}

/** `markdown.styles`, resolved the way the built-in preview does. */
function userStyles(webview, document, styles) {
	return styles.map((style) => {
		if (/^https?:/i.test(style)) return style;
		if (/^file:/i.test(style)) return webview.asWebviewUri(vscode.Uri.parse(style));
		if (path.isAbsolute(style)) return webview.asWebviewUri(vscode.Uri.file(style));
		const folder = vscode.workspace.getWorkspaceFolder(document.uri)?.uri ?? vscode.Uri.joinPath(document.uri, '..');
		return webview.asWebviewUri(vscode.Uri.joinPath(folder, style));
	});
}

function resolveLink(document, link) {
	if (/^file:/i.test(link)) return vscode.Uri.parse(link);
	const decoded = safeDecode(link);
	if (decoded.startsWith('/')) {
		const folder = vscode.workspace.getWorkspaceFolder(document.uri);
		return folder ? vscode.Uri.joinPath(folder.uri, decoded) : vscode.Uri.file(decoded);
	}
	return vscode.Uri.joinPath(document.uri, '..', decoded);
}

function sameUri(a, b) {
	return Boolean(a && b) && a.toString() === b.toString();
}

function safeDecode(text) {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

function escapeHtml(text) {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function attr(text) {
	return escapeHtml(text).replace(/"/g, '&quot;');
}

module.exports = { PreviewEditorProvider, VIEW_TYPE, activeView, openPreview, render };
