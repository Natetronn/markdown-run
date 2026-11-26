'use strict';

const vscode = require('vscode');

/** Files the user asked to see as text (Show Source), until this time: uri → ms. */
const WANTS_TEXT = new Map();
const GRACE_MS = 1500;

/** Marks a file's next text tab as asked for, so it isn't sent back to the preview. */
function wantText(uri) {
	WANTS_TEXT.set(uri.toString(), Date.now() + GRACE_MS);
}

function wantsText(uri) {
	const until = WANTS_TEXT.get(uri.toString());
	if (until === undefined) return false;
	if (until >= Date.now()) return true;
	WANTS_TEXT.delete(uri.toString());
	return false;
}

/**
 * Whether the user made the preview the default for this file in `workbench.editorAssociations`
 * (an object of glob → view type, or the older list of { filenamePattern, viewType }).
 */
function isDefaultFor(uri, viewType) {
	const associations = vscode.workspace.getConfiguration('workbench').get('editorAssociations');
	const entries = Array.isArray(associations)
		? associations.map((entry) => [entry.filenamePattern, entry.viewType])
		: Object.entries(associations ?? {});
	const name = uri.path.split('/').pop() ?? '';
	return entries.some(([pattern, type]) => type === viewType && matches(pattern, name));
}

/** The globs editor associations use for files: `*`, `?` and `{a,b}`, on the file name. */
function matches(pattern, name) {
	if (typeof pattern !== 'string' || pattern.includes('/')) return false;
	const source = pattern
		.replace(/[.+^$()|[\]\\]/g, '\\$&')
		.replace(/\*/g, '.*')
		.replace(/\?/g, '.')
		.replace(/\{([^}]*)\}/g, (_, list) => `(?:${list.split(',').join('|')})`);
	return new RegExp(`^${source}$`, 'i').test(name);
}

/**
 * Other extensions (Claude Code's file links, for one) open files as text with `showTextDocument`,
 * which ignores editor associations. When the preview is the default for a file, such a text tab is
 * swapped for the preview, in the same group. Show Source and Reopen With… the text editor stay text.
 * @param {(uri: vscode.Uri, column: vscode.ViewColumn) => Promise<void>} openPreview
 * @param {string} viewType
 */
function redirectTextTabs(openPreview, viewType) {
	return vscode.window.tabGroups.onDidChangeTabs((event) => {
		for (const tab of event.closed) {
			if (tab.input instanceof vscode.TabInputCustom && tab.input.viewType === viewType) wantText(tab.input.uri);
		}
		for (const tab of event.opened) {
			const uri = tab.input instanceof vscode.TabInputText ? tab.input.uri : undefined;
			if (!uri || wantsText(uri) || !isDefaultFor(uri, viewType)) continue;
			void openPreview(uri, tab.group.viewColumn).catch((error) => {
				void vscode.window.showWarningMessage(`Markdown Run couldn't open the preview: ${error.message}`);
			});
		}
	});
}

module.exports = { redirectTextTabs, wantText, isDefaultFor, matches };
