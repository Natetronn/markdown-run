'use strict';

const vscode = require('vscode');
const os = require('node:os');
const path = require('node:path');
const { runnableBlocks } = require('./blocks');

const DEFAULT_LANGUAGES = ['sh', 'bash', 'zsh', 'shell', 'shellscript', 'console'];

/**
 * The document's runnable blocks, each with the folder it runs in: the workspace
 * folder (or the file's own, by `markdownRun.cwd`), or the block's `cwd` attribute
 * resolved against it.
 * @param {vscode.TextDocument} document
 */
function blocksOf(document) {
	const config = vscode.workspace.getConfiguration('markdownRun', document.uri);
	const root = rootOf(document, config.get('cwd', 'workspace'));
	return runnableBlocks(document.getText(), config.get('languages', DEFAULT_LANGUAGES)).map((block) => ({
		...block,
		cwd: block.attrs.cwd ? resolveCwd(root, String(block.attrs.cwd)) : root,
	}));
}

/** The runnable block whose fence holds the given line, if any. */
function blockAt(document, line) {
	return blocksOf(document).find((block) => block.start <= line && line <= block.end);
}

function rootOf(document, mode) {
	const own = document.uri.scheme === 'file' ? path.dirname(document.uri.fsPath) : undefined;
	if (mode === 'file' && own) return own;
	return vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath ?? own;
}

function resolveCwd(root, cwd) {
	const expanded = cwd.replace(/^~(?=$|\/)/, os.homedir());
	return root ? path.resolve(root, expanded) : path.resolve(expanded);
}

module.exports = { blocksOf, blockAt };
