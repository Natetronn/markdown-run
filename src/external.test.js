'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

// external.js needs `vscode` only for its command; stub it so the pure helper can be tested.
const load = Module._load;
Module._load = (request, ...rest) => (request === 'vscode' ? { Uri: class {} } : load(request, ...rest));
const { commandLine } = require('./external');
Module._load = load;

test('appends the file when there is no placeholder', () => {
	assert.strictEqual(commandLine('typora', '/a b/c.md'), process.platform === 'win32' ? 'typora "/a b/c.md"' : `typora '/a b/c.md'`);
});

test('replaces ${file}', () => {
	const line = commandLine('firefox --new-window ${file}', '/x.md');
	assert.ok(line.startsWith('firefox --new-window ') && line.includes('/x.md') && !line.includes('${file}'));
});

test('quotes single quotes safely', { skip: process.platform === 'win32' }, () => {
	assert.strictEqual(commandLine('v', `/it's.md`), `v '/it'\\''s.md'`);
});
