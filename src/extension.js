'use strict';

const vscode = require('vscode');
const { blocksOf, blockAt } = require('./documents');
const { RunLenses } = require('./lenses');
const { openExternal, disposeServer } = require('./external');
const { PreviewEditorProvider, VIEW_TYPE, activeView, openPreview } = require('./preview');
const { redirectTextTabs } = require('./redirect');
const { Runner } = require('./runner');

/** @param {vscode.ExtensionContext} context */
function activate(context) {
	const runner = new Runner();
	const actions = {
		run: (block) => runner.run(block),
		stop: (block) => runner.stop(block),
		show: (block) => runner.show(block),
		copy: async (block) => {
			await vscode.env.clipboard.writeText(block.command);
			vscode.window.setStatusBarMessage('$(check) Copied', 2000);
		},
	};
	const lenses = new RunLenses(runner);

	/** A command run on one block of one file, as CodeLens sends them: (uri, key). */
	const onBlock = (action) => async (uri, key) => {
		const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(uri));
		const block = blocksOf(document).find((candidate) => candidate.key === key);
		if (block) return action(block);
		void vscode.window.showWarningMessage('That code block has changed. Try again.');
	};

	context.subscriptions.push(
		{ dispose: disposeServer },
		runner,
		lenses,
		vscode.window.registerCustomEditorProvider(VIEW_TYPE, new PreviewEditorProvider(context, runner, actions), {
			webviewOptions: { enableFindWidget: true },
			supportsMultipleEditorsPerDocument: true,
		}),
		redirectTextTabs((uri, column) => openPreview(uri, column), VIEW_TYPE),
		vscode.languages.registerCodeLensProvider({ language: 'markdown' }, lenses),
		vscode.commands.registerCommand('markdownRun.openPreview', (uri) => openPreview(uri)),
		vscode.commands.registerCommand('markdownRun.showSource', () => activeView()?.showSource()),
		vscode.commands.registerCommand('markdownRun.openExternal', (uri) => openExternal(uri)),
		vscode.commands.registerCommand('markdownRun.runAtCursor', () => {
			const editor = vscode.window.activeTextEditor;
			const block = editor && blockAt(editor.document, editor.selection.active.line);
			if (block) return actions.run(block);
			void vscode.window.showInformationMessage('Put the cursor in a shell code block to run it.');
		}),
		vscode.commands.registerCommand('markdownRun.run', onBlock(actions.run)),
		vscode.commands.registerCommand('markdownRun.stop', onBlock(actions.stop)),
		vscode.commands.registerCommand('markdownRun.showTerminal', onBlock(actions.show)),
		vscode.commands.registerCommand('markdownRun.copy', onBlock(actions.copy)),
	);
}

function deactivate() {}

module.exports = { activate, deactivate };
