'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { filterTags } = require('./tagfilter');

test('shows disallowed raw tags as text, opening and closing, in any case', () => {
	assert.equal(filterTags('<p>Draft: <title> here</p>'), '<p>Draft: &lt;title> here</p>');
	assert.equal(filterTags('<TextArea rows=2></textarea>'), '&lt;TextArea rows=2>&lt;/textarea>');
	assert.equal(filterTags('<script src="x.js"/>'), '&lt;script src="x.js"/>');
	assert.equal(filterTags('<style>'), '&lt;style>');
	assert.equal(filterTags('<plaintext'), '&lt;plaintext');
});

test('keeps every other tag, and names that only start the same', () => {
	const html = '<p><em>a</em> <kbd>b</kbd> <titles> <stylesheet> <scripted></p>';
	assert.equal(filterTags(html), html);
});

test('leaves text the engine already escaped alone', () => {
	const html = '<pre><code>&lt;title&gt;x&lt;/title&gt;</code></pre>';
	assert.equal(filterTags(html), html);
});
