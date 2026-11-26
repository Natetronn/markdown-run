'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

// redirect.js needs `vscode` only for its tab listener; the glob matcher is pure.
const load = Module._load;
Module._load = (request, ...rest) => (request === 'vscode' ? {} : load(request, ...rest));
const { matches } = require('./redirect');
Module._load = load;

test('matches the globs editor associations use', () => {
	assert.ok(matches('*.md', 'README.md'));
	assert.ok(matches('*.{md,markdown}', 'a.markdown'));
	assert.ok(!matches('*.md', 'a.mdx'));
	assert.ok(!matches('docs/*.md', 'a.md'));
});
