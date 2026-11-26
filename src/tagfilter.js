'use strict';

/**
 * GitHub Flavored Markdown's "Disallowed Raw HTML" rule (the tagfilter extension, GFM spec §6.11):
 * a raw tag with one of these names is shown as text, not parsed. Without it, a stray `<title>` or
 * `<textarea>` in a note (a placeholder like "Draft: <title>") opens an element whose content is
 * plain text up to its closing tag, so the rest of the document disappears from the preview.
 *
 * It runs on the HTML VS Code's Markdown engine renders, where text and code have their `<` escaped
 * already: any of these tags still in it came from raw HTML in the file.
 */
const DISALLOWED = /<(\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext))(?=[\s/>]|$)/gi;

function filterTags(html) {
	return html.replace(DISALLOWED, '&lt;$1');
}

module.exports = { filterTags };
