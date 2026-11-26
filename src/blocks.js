'use strict';

// Fenced code blocks in Markdown source, and which of them can run.
// Pure (no vscode import), so it's tested with plain `node --test`.

const OPEN = /^(\s*)(`{3,}|~{3,})(.*)$/;

/**
 * Every fenced code block in the text.
 * @param {string} text
 * @returns {{ lang: string, attrs: Record<string, unknown>, code: string, start: number, end: number }[]}
 */
function findBlocks(text) {
	const lines = text.split(/\r?\n/);
	const blocks = [];
	let open = null;

	lines.forEach((line, index) => {
		if (!open) {
			const match = OPEN.exec(line);
			if (!match) return;
			const [, indent, fence, info] = match;
			if (fence[0] === '`' && info.includes('`')) return; // a backtick fence's info can't hold backticks
			open = { indent: indent.length, fence, info: info.trim(), start: index, body: [] };
			return;
		}
		if (closes(line, open.fence)) {
			blocks.push(toBlock(open, index));
			open = null;
			return;
		}
		open.body.push(dedent(line, open.indent));
	});

	if (open) blocks.push(toBlock(open, lines.length - 1)); // an unclosed fence runs to the end
	return blocks;
}

/**
 * The blocks in the given languages, each with a key that's unique in the document:
 * its `name` attribute, or else its first line.
 * @param {string} text
 * @param {string[]} languages
 */
function runnableBlocks(text, languages) {
	const wanted = new Set(languages.map((lang) => lang.toLowerCase()));
	const seen = new Map();

	return findBlocks(text)
		.filter((block) => wanted.has(block.lang) && String(block.attrs.run) !== 'false')
		.map((block) => ({ ...block, command: commandOf(block) }))
		.filter((block) => block.command.trim() !== '')
		.map((block) => {
			const base = String(block.attrs.name ?? summary(block.command));
			const count = (seen.get(base) ?? 0) + 1;
			seen.set(base, count);
			return { ...block, key: count === 1 ? base : `${base} (${count})` };
		});
}

/** What to send to the shell: for `console` blocks, only the `$ ` lines, without the prompt. */
function commandOf({ lang, code }) {
	if (lang !== 'console') return code.trim();
	const prompted = code.split('\n').filter((line) => /^\s*\$ /.test(line));
	return prompted.length ? prompted.map((line) => line.replace(/^\s*\$ /, '')).join('\n') : code.trim();
}

/** `sh {name="Demo" cwd=docs}` or `sh {"name": "Demo"}` → lang and attributes. */
function parseInfo(info) {
	const [, lang = '', rest = ''] = /^([^\s{]*)\s*(.*)$/.exec(info) ?? [];
	return { lang: lang.toLowerCase(), attrs: parseAttrs(rest.trim()) };
}

function parseAttrs(text) {
	const inner = text.replace(/^\{([\s\S]*)\}$/, '$1').trim();
	if (!inner) return {};
	try {
		const parsed = JSON.parse(`{${inner}}`);
		if (parsed && typeof parsed === 'object') return parsed;
	} catch {
		// not JSON: key=value pairs
	}
	const attrs = {};
	for (const [, key, quoted, single, bare] of inner.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,}]+))/g)) {
		attrs[key] = quoted ?? single ?? bare;
	}
	return attrs;
}

function toBlock(open, end) {
	return { ...parseInfo(open.info), code: open.body.join('\n'), start: open.start, end };
}

function closes(line, fence) {
	const trimmed = line.trim();
	return trimmed.length >= fence.length && [...trimmed].every((char) => char === fence[0]);
}

function dedent(line, indent) {
	const leading = /^\s*/.exec(line)[0].length;
	return line.slice(Math.min(leading, indent));
}

function summary(command) {
	const first = command.split('\n').find((line) => line.trim()) ?? '';
	return first.length > 48 ? `${first.slice(0, 47)}…` : first;
}

module.exports = { findBlocks, runnableBlocks, commandOf, parseInfo };
