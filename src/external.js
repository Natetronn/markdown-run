'use strict';

const vscode = require('vscode');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

/** Single-quotes text for a POSIX shell, or double-quotes it for cmd.exe on Windows. */
function quote(text) {
	return process.platform === 'win32' ? `"${text.replace(/"/g, '""')}"` : `'${text.replace(/'/g, `'\\''`)}'`;
}

/** The shell command line for a viewer setting and a file: `${file}` is replaced, else the file is appended. */
function commandLine(viewer, file) {
	const quoted = quote(file);
	return viewer.includes('${file}') ? viewer.split('${file}').join(quoted) : `${viewer} ${quoted}`;
}

/**
 * Opens a Markdown file outside VS Code: in the program `markdownRun.externalViewer` names
 * (a command line, e.g. `typora` or `firefox ${file}`), or else the system's default app for it.
 * @param {vscode.Uri | undefined} uri
 */
async function openExternal(uri) {
	const target = uri instanceof vscode.Uri ? uri : activeMarkdownUri();
	if (!target) {
		void vscode.window.showInformationMessage('Open a Markdown file to view it externally.');
		return;
	}
	if (target.scheme !== 'file') {
		void vscode.window.showInformationMessage('Only files on disk can be opened in an external viewer.');
		return;
	}
	const remote = Boolean(vscode.env.remoteName);
	const viewer = String(vscode.workspace.getConfiguration('markdownRun', target).get('externalViewer', '')).trim();
	if (!viewer && remote) {
		// The file is on another machine, where there is no desktop app to open it in: serve the
		// rendered page over a local port, which VS Code forwards to the browser on this machine.
		return openInBrowser(target);
	}
	if (!viewer) {
		if (!(await vscode.env.openExternal(target))) {
			void vscode.window.showWarningMessage('Couldn’t open the file in the system’s default app.');
		}
		return;
	}
	const child = spawn(commandLine(viewer, target.fsPath), { shell: true, detached: true, stdio: 'ignore' });
	child.on('error', (error) => void vscode.window.showErrorMessage(`Couldn’t start the external viewer: ${error.message}`));
	child.on('exit', (code) => {
		if (code) void vscode.window.showErrorMessage(`The external viewer (${viewer}) exited with code ${code}.`);
	});
	child.unref();
}

/** @type {http.Server | undefined} */
let server;
/** @type {Promise<number> | undefined} */
let listening;
/** Served documents by secret path segment: the page is `/<token>/<file name>`, and files beside it load from there. */
const served = new Map();

async function openInBrowser(uri) {
	const port = await (listening ??= startServer());
	const dir = path.dirname(uri.fsPath);
	let token = [...served].find(([, entry]) => entry.uri.toString() === uri.toString())?.[0];
	if (!token) {
		token = crypto.randomBytes(16).toString('hex');
		served.set(token, { uri, dir });
	}
	const page = vscode.Uri.parse(`http://127.0.0.1:${port}/${token}/${encodeURIComponent(path.basename(uri.fsPath))}`);
	await vscode.env.openExternal(await vscode.env.asExternalUri(page));
}

function startServer() {
	server = http.createServer((request, response) => void handle(request, response).catch(() => fail(response, 500)));
	return new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve(server.address().port));
	}).catch((error) => {
		listening = undefined;
		throw error;
	});
}

async function handle(request, response) {
	const [, token, ...rest] = decodeURIComponent(new URL(request.url, 'http://x').pathname).split('/');
	const entry = served.get(token);
	if (!entry || request.method !== 'GET') return fail(response, 404);
	const name = rest.join('/');
	if (name === path.basename(entry.uri.fsPath)) {
		const document = await vscode.workspace.openTextDocument(entry.uri);
		const body = await require('./preview').render(document);
		response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
		return void response.end(PAGE(path.basename(entry.uri.fsPath), body));
	}
	// Anything else is a file beside the document (its images), and only inside the document's folder.
	const file = path.resolve(entry.dir, name);
	if (file !== entry.dir && !file.startsWith(entry.dir + path.sep)) return fail(response, 404);
	const real = await fs.promises.realpath(file).catch(() => undefined);
	if (!real || !real.startsWith((await fs.promises.realpath(entry.dir)) + path.sep)) return fail(response, 404);
	const data = await fs.promises.readFile(real);
	response.writeHead(200, { 'Content-Type': TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream' });
	response.end(data);
}

function fail(response, status) {
	if (!response.headersSent) response.writeHead(status);
	response.end();
}

const TYPES = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.svg': 'image/svg+xml',
	'.css': 'text/css',
	'.html': 'text/html',
	'.md': 'text/plain; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
};

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const PAGE = (title, body) => `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; }
body { font: 16px/1.6 system-ui, sans-serif; max-width: 52rem; margin: 2rem auto; padding: 0 1rem; }
pre, code { font-family: ui-monospace, monospace; }
pre { padding: 1rem; overflow: auto; background: color-mix(in srgb, currentColor 8%, transparent); border-radius: 6px; }
code { background: color-mix(in srgb, currentColor 8%, transparent); padding: .1em .3em; border-radius: 4px; }
pre code { background: none; padding: 0; }
img { max-width: 100%; }
table { border-collapse: collapse; }
td, th { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); padding: .3rem .6rem; }
blockquote { margin-left: 0; padding-left: 1rem; border-left: 4px solid color-mix(in srgb, currentColor 25%, transparent); }
</style></head><body>${body}</body></html>`;

function disposeServer() {
	server?.close();
	server = undefined;
	listening = undefined;
	served.clear();
}

/** The file in the active tab: a text editor or a custom editor. */
function activeMarkdownUri() {
	const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
	return input?.uri ?? vscode.window.activeTextEditor?.document.uri;
}

module.exports = { openExternal, commandLine, disposeServer };
