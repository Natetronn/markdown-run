'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { findBlocks, runnableBlocks, parseInfo } = require('./blocks');

const SHELL = ['sh', 'bash', 'zsh', 'shell', 'console'];

test('finds fenced blocks with their lines', () => {
	const text = ['# Title', '', '```sh', 'npm run demo', '```', '', '~~~js', 'let a = 1;', '~~~'].join('\n');
	assert.deepEqual(
		findBlocks(text).map(({ lang, code, start, end }) => ({ lang, code, start, end })),
		[
			{ lang: 'sh', code: 'npm run demo', start: 2, end: 4 },
			{ lang: 'js', code: 'let a = 1;', start: 6, end: 8 },
		],
	);
});

test('a longer fence holds shorter ones, and only its own kind closes it', () => {
	const text = ['````md', '```sh', 'echo hi', '```', '````'].join('\n');
	const [block] = findBlocks(text);
	assert.equal(block.lang, 'md');
	assert.equal(block.code, '```sh\necho hi\n```');
});

test('fences inside list items lose the item indent', () => {
	const text = ['- step', '', '  ```sh', '  npm test', '  ```'].join('\n');
	assert.equal(findBlocks(text)[0].code, 'npm test');
});

test('an unclosed fence runs to the end', () => {
	assert.equal(findBlocks('```sh\nnpm test\n').at(0).code, 'npm test\n');
});

test('info strings: key=value and JSON attributes', () => {
	assert.deepEqual(parseInfo('sh {name="Demo server" cwd=docs}'), { lang: 'sh', attrs: { name: 'Demo server', cwd: 'docs' } });
	assert.deepEqual(parseInfo('sh {"name":"Demo","background":true}'), { lang: 'sh', attrs: { name: 'Demo', background: true } });
	assert.deepEqual(parseInfo('Bash'), { lang: 'bash', attrs: {} });
	assert.deepEqual(parseInfo(''), { lang: '', attrs: {} });
});

test('runnable: shell languages only, unique keys, run=false skipped', () => {
	const text = [
		'```sh',
		'npm test',
		'```',
		'```js',
		'console.log(1)',
		'```',
		'```sh',
		'npm test',
		'```',
		'```sh {name=Docs}',
		'npm run docs',
		'```',
		'```sh {run=false}',
		'rm -rf /',
		'```',
		'```sh',
		'',
		'```',
	].join('\n');
	assert.deepEqual(
		runnableBlocks(text, SHELL).map(({ key, command }) => ({ key, command })),
		[
			{ key: 'npm test', command: 'npm test' },
			{ key: 'npm test (2)', command: 'npm test' },
			{ key: 'Docs', command: 'npm run docs' },
		],
	);
});

test('console blocks run only their prompted lines', () => {
	const text = ['```console', '$ npm test', 'output line', '$ npm run lint', '```'].join('\n');
	assert.equal(runnableBlocks(text, SHELL)[0].command, 'npm test\nnpm run lint');
});

test('long first lines make short keys', () => {
	const command = `echo ${'x'.repeat(80)}`;
	const [block] = runnableBlocks(`\`\`\`sh\n${command}\n\`\`\``, SHELL);
	assert.equal(block.key.length, 48);
	assert.ok(block.key.endsWith('…'));
});
