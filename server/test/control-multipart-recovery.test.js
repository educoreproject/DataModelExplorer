'use strict';
// control-multipart-recovery.test.js — BRIEF-panelJsonFix-121426. No server, no model.
// askMilo writes the Visualization panel inside <control>...</control>; a block is plain HTML or a multipart object
// {"html": "...", "attachments": {...}}. html/composables/useMultipartContent.js parseMultipartContent reads it. When the
// model broke the JSON (seen on production 2026-12-14: an unescaped "birth" inside the html string), JSON5 refused, the
// parser returned null and EdunatorPanel showed the raw {"html": "...\n..."} text. These gates hold:
//   1. valid JSON and JSON5 blocks parse as before, with no recovery flag;
//   2. a broken block that is clearly multipart gives back its html, unescaped, flagged and warned;
//   3. attachments in a broken block are kept when their own text parses, dropped with a warning when it does not;
//   4. plain HTML, and a { that is not a multipart object, still give null (the panel shows them as HTML).
// CONTROL_MULTIPART_HTML_PATH=<another tree's html dir> runs the same gates there (the base, to watch them fail).

const path = require('path');
const { pathToFileURL } = require('url');

const htmlPath = process.env.CONTROL_MULTIPART_HTML_PATH || path.join(__dirname, '..', '..', 'html');
const moduleFilePath = path.join(htmlPath, 'composables', 'useMultipartContent.js');

let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${String(detailText).slice(0, 600)}` : ''}`);
};
const finish = () => {
	console.log(`\ncontrol-multipart-recovery: ${passedCount} passed, ${failedCount} failed`);
	process.exit(failedCount === 0 ? 0 : 1);
};

// The production failure, 2026-12-14 (TQ, Sonnet, prompt v1.1): the model wrote quotes inside the html string unescaped.
// String.raw keeps the \n as the two characters the model wrote.
const BIRTH_DATE_BROKEN_BLOCK = String.raw`{"html": "<h3>Birth Date Across Standards</h3>\n<table>\n<tr><th>Standard</th><th>Element</th></tr>\n<tr><td>CEDS</td><td>Birthdate (P000033)</td></tr>\n<tr><td>Ed-Fi</td><td>Student.birthDate</td></tr>\n<tr><td>CTDL</td><td>CTDL contains no property with "birth" in its name</td></tr>\n</table>"}`;
const DIAGRAM_ATTACHMENTS_TEXT = '{"diagram1": {"type": "dot", "content": "digraph { a -> b }"}}';

const warnCapture = { warnList: [] };
const originalWarn = console.warn;
const parsedWithWarnings = (parseMultipartContent, rawText) => {
	warnCapture.warnList = [];
	console.warn = (...argList) => warnCapture.warnList.push(argList.join(' '));
	const parsedResult = parseMultipartContent(rawText);
	console.warn = originalWarn;
	return parsedResult;
};

import(pathToFileURL(moduleFilePath).href).then(({ parseMultipartContent }) => {
	// ---- 1. what parsed before still parses the same way
	console.log('- 1. valid JSON and JSON5 blocks are unchanged');
	const validBlock = JSON.stringify({ html: '<p>CTDL has no "birth" property</p>', attachments: JSON.parse(DIAGRAM_ATTACHMENTS_TEXT) });
	const validResult = parsedWithWarnings(parseMultipartContent, validBlock);
	ok('valid JSON gives its html and attachments', validResult && validResult.html === '<p>CTDL has no "birth" property</p>' && validResult.attachments.diagram1.type === 'dot', JSON.stringify(validResult));
	ok('valid JSON is not flagged as recovered and warns nothing', validResult && !validResult.recoveredFromBrokenJson && warnCapture.warnList.length === 0, JSON.stringify({ validResult, warnList: warnCapture.warnList }));
	const json5Block = "{html: '<p>single quoted</p>', attachments: {},}";
	const json5Result = parsedWithWarnings(parseMultipartContent, json5Block);
	ok('JSON5 (unquoted key, single quotes, trailing comma) gives its html', json5Result && json5Result.html === '<p>single quoted</p>' && !json5Result.recoveredFromBrokenJson, JSON.stringify(json5Result));
	const noAttachmentsResult = parsedWithWarnings(parseMultipartContent, '{"html": "<p>alone</p>"}');
	ok('valid JSON without attachments gives an empty attachments map', noAttachmentsResult && JSON.stringify(noAttachmentsResult.attachments) === '{}');

	// ---- 2. the production failure
	console.log('- 2. a broken multipart block gives back its html');
	const birthResult = parsedWithWarnings(parseMultipartContent, BIRTH_DATE_BROKEN_BLOCK);
	ok('the birth-date block (unescaped quotes) is not null', birthResult !== null, 'parseMultipartContent returned null: the panel would show raw JSON');
	const birthHtml = (birthResult && birthResult.html) || '';
	ok('its html starts at the heading, with no JSON wrapper', birthHtml.startsWith('<h3>Birth Date Across Standards</h3>') && birthHtml.endsWith('</table>'), birthHtml.slice(0, 80));
	ok('the quoted word survives as quotes', birthHtml.includes('no property with "birth" in its name'), birthHtml);
	ok('\\n escapes become line breaks; no literal backslash-n is left', birthHtml.includes('</h3>\n<table>') && !birthHtml.includes('\\n'), JSON.stringify(birthHtml.slice(0, 60)));
	ok('the result says it was recovered, and a warning was logged', birthResult && birthResult.recoveredFromBrokenJson === true && warnCapture.warnList.some((warnText) => /recovered/i.test(warnText)), JSON.stringify(warnCapture.warnList));
	ok('attachments of a block that had none are an empty map', birthResult && JSON.stringify(birthResult.attachments) === '{}');

	const escapeBlock = String.raw`{"html": "<p>tab\there, slash \/ end, backslash \\ done, été, said "hi"</p>"}`;
	const escapeResult = parsedWithWarnings(parseMultipartContent, escapeBlock);
	ok('\\t \\/ \\\\ and \\uXXXX are unescaped', escapeResult && escapeResult.html === '<p>tab\there, slash / end, backslash \\ done, été, said "hi"</p>', JSON.stringify(escapeResult && escapeResult.html));
	const singleQuoteBlock = "{'html': '<p>it's broken</p>'}";
	const singleQuoteResult = parsedWithWarnings(parseMultipartContent, singleQuoteBlock);
	ok("a single-quoted html value with a stray ' is recovered", singleQuoteResult && singleQuoteResult.html === "<p>it's broken</p>", JSON.stringify(singleQuoteResult));
	const escapedQuoteBlock = String.raw`{"html": "<p>an escaped \"word\" and a bare "word"</p>"}`;
	const escapedQuoteResult = parsedWithWarnings(parseMultipartContent, escapedQuoteBlock);
	ok('escaped and bare quotes in one value both come out as quotes', escapedQuoteResult && escapedQuoteResult.html === '<p>an escaped "word" and a bare "word"</p>', JSON.stringify(escapedQuoteResult));

	// ---- 3. attachments in a broken block
	console.log('- 3. attachments in a broken block');
	const brokenWithGoodAttachments = String.raw`{"html": "<p>CTDL has no "birth" property</p>\n<img src=\"cid:diagram1\">", "attachments": ` + DIAGRAM_ATTACHMENTS_TEXT + '}';
	const goodAttachmentsResult = parsedWithWarnings(parseMultipartContent, brokenWithGoodAttachments);
	ok('html is recovered up to the attachments', goodAttachmentsResult && goodAttachmentsResult.html === '<p>CTDL has no "birth" property</p>\n<img src="cid:diagram1">', JSON.stringify(goodAttachmentsResult && goodAttachmentsResult.html));
	ok('attachments whose own text parses are kept', goodAttachmentsResult && goodAttachmentsResult.attachments.diagram1 && goodAttachmentsResult.attachments.diagram1.content === 'digraph { a -> b }', JSON.stringify(goodAttachmentsResult && goodAttachmentsResult.attachments));
	const brokenAttachmentsBlock = String.raw`{"html": "<p>a "bare" quote</p>", "attachments": {"diagram1": {"type": "dot", "content": "digraph { a [label="x"] }"}}}`;
	const brokenAttachmentsResult = parsedWithWarnings(parseMultipartContent, brokenAttachmentsBlock);
	ok('broken attachments are dropped, html kept', brokenAttachmentsResult && brokenAttachmentsResult.html === '<p>a "bare" quote</p>' && JSON.stringify(brokenAttachmentsResult.attachments) === '{}', JSON.stringify(brokenAttachmentsResult));
	ok('dropping them is warned', warnCapture.warnList.some((warnText) => /attachments/i.test(warnText) && /dropped/i.test(warnText)), JSON.stringify(warnCapture.warnList));
	const attachmentsFirstBlock = '{"attachments": ' + DIAGRAM_ATTACHMENTS_TEXT + String.raw`, "html": "<p>html last, "quoted"</p>"}`;
	const attachmentsFirstResult = parsedWithWarnings(parseMultipartContent, attachmentsFirstBlock);
	ok('html as the last key is recovered up to the closing brace', attachmentsFirstResult && attachmentsFirstResult.html === '<p>html last, "quoted"</p>', JSON.stringify(attachmentsFirstResult));

	// ---- 4. what is not multipart stays null
	console.log('- 4. plain HTML and non-multipart braces give null');
	ok('plain HTML gives null', parsedWithWarnings(parseMultipartContent, '<h3>Plain</h3><p>"quoted"</p>') === null);
	ok('plain HTML with leading whitespace gives null', parsedWithWarnings(parseMultipartContent, '\n  <table><tr><td>x</td></tr></table>\n') === null);
	ok('a { that is not JSON and names no html gives null', parsedWithWarnings(parseMultipartContent, '{curly text} <p>not multipart</p>') === null);
	ok('valid JSON without an html string gives null', parsedWithWarnings(parseMultipartContent, '{"title": "no html here"}') === null);
	ok('broken JSON without an html key gives null', parsedWithWarnings(parseMultipartContent, '{"title": "a "broken" title"}') === null);
	ok('an html key whose value never closes gives null', parsedWithWarnings(parseMultipartContent, '{"html": "<p>cut off mid-stream') === null);
	ok('the word html in text after a { is not a key', parsedWithWarnings(parseMultipartContent, '{ see the html "docs" } <p>x</p>') === null);

	finish();
}).catch((thrown) => {
	console.warn = originalWarn;
	ok('useMultipartContent.js loads and runs', false, thrown && thrown.stack);
	finish();
});
