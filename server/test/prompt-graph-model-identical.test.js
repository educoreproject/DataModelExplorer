'use strict';
// prompt-graph-model-identical.test.js — the <graph_model> block of askMilo's DME prompt is the same, byte for byte, in the web prompt
// (_globalPrompts/DataModelExplorer.ini) and the Slack prompt (_globalPrompts/DataModelExplorerSlack.ini), and sits in both between
// </domain> and <tool_guidance> (EDUcoreDmeOntology finish, phase S1, 2026-12-12; work order finding 14: the Slack prompt is a hand-kept
// copy that has drifted before). Reads this checkout's own configs, so from the bench it reads the bench's prompts. No graph, no model.
//   a  each file holds exactly one <graph_model> block, placed after </domain> and before <tool_guidance>, with nothing between it and
//      <tool_guidance> but the one <ontology_standard> block (phase S3 put that block there; until 2026-12-13 this conjunct refused it)
//   b  the two <graph_model> blocks are byte-identical
//   c  each file holds exactly one <ontology_standard> block and the two are byte-identical (descriptive wording, 2026-12-13)
// Each conjunct has a twin, a named change to the Slack text made in memory, OBSERVED RED.
//
// Run: node server/test/prompt-graph-model-identical.test.js

const fs = require('fs');
const path = require('path');

const GLOBAL_PROMPTS_DIR_PATH = path.join(__dirname, '..', '..', '..', 'configs', 'instanceSpecific', '_globalPrompts');
const WEB_PROMPT_TEXT = fs.readFileSync(path.join(GLOBAL_PROMPTS_DIR_PATH, 'DataModelExplorer.ini'), 'utf8');
const SLACK_PROMPT_TEXT = fs.readFileSync(path.join(GLOBAL_PROMPTS_DIR_PATH, 'DataModelExplorerSlack.ini'), 'utf8');
const BLOCK_PATTERN = /<graph_model>[\s\S]*?<\/graph_model>/g;
const ONTOLOGY_BLOCK_PATTERN = /<ontology_standard>[\s\S]*?<\/ontology_standard>/g;

// the one block, or a refusal naming what is wrong with its count or its place
const graphModelBlockFor = (promptText) => {
	const blockList = promptText.match(BLOCK_PATTERN) || [];
	if (blockList.length !== 1) return { refusalText: `${blockList.length} <graph_model> blocks (must be 1)` };
	// placed means: nothing but white space between </domain> and the block, and nothing but white space and the <ontology_standard> block
	// between the block and <tool_guidance>
	// (the Slack file names <tool_guidance> in its header comment, so the tags are looked for beside the block, not first in the file)
	const blockIndex = promptText.indexOf(blockList[0]);
	const blockEndIndex = blockIndex + blockList[0].length;
	const domainEndIndex = promptText.lastIndexOf('</domain>', blockIndex);
	const toolGuidanceIndex = promptText.indexOf('<tool_guidance>', blockEndIndex);
	const placed = domainEndIndex !== -1 && toolGuidanceIndex !== -1
		&& promptText.slice(domainEndIndex + '</domain>'.length, blockIndex).trim() === ''
		&& promptText.slice(blockEndIndex, toolGuidanceIndex).replace(ONTOLOGY_BLOCK_PATTERN, '').trim() === '';
	if (!placed) return { refusalText: `not directly between </domain> and <tool_guidance> (block at ${blockIndex}, </domain> before it at ${domainEndIndex}, <tool_guidance> after it at ${toolGuidanceIndex})` };
	return { blockText: blockList[0] };
};

const conjunctByRefId = {
	a: ({ webText, slackText }) => {
		const webBlock = graphModelBlockFor(webText);
		const slackBlock = graphModelBlockFor(slackText);
		return { pass: !webBlock.refusalText && !slackBlock.refusalText, detail: `web: ${webBlock.refusalText || 'placed'}; slack: ${slackBlock.refusalText || 'placed'}` };
	},
	b: ({ webText, slackText }) => {
		const webBlock = graphModelBlockFor(webText).blockText;
		const slackBlock = graphModelBlockFor(slackText).blockText;
		const firstDifferenceIndex = webBlock && slackBlock ? [...webBlock].findIndex((oneCharacter, index) => oneCharacter !== slackBlock[index]) : -2;
		return { pass: !!webBlock && webBlock === slackBlock, detail: !webBlock || !slackBlock ? `a block is missing (web ${webBlock ? 'present' : 'absent'}, slack ${slackBlock ? 'present' : 'absent'})` : webBlock === slackBlock ? `identical, ${webBlock.length} characters` : `differ (first difference at ${firstDifferenceIndex}; lengths ${(webBlock || '').length} and ${(slackBlock || '').length})` };
	},
	c: ({ webText, slackText }) => {
		const webBlockList = webText.match(ONTOLOGY_BLOCK_PATTERN) || [];
		const slackBlockList = slackText.match(ONTOLOGY_BLOCK_PATTERN) || [];
		const oneEach = webBlockList.length === 1 && slackBlockList.length === 1;
		return { pass: oneEach && webBlockList[0] === slackBlockList[0], detail: !oneEach ? `<ontology_standard> blocks: web ${webBlockList.length}, slack ${slackBlockList.length} (must be 1 each)` : webBlockList[0] === slackBlockList[0] ? `identical, ${webBlockList[0].length} characters` : `differ (lengths ${webBlockList[0].length} and ${slackBlockList[0].length})` };
	},
};

const TWIN_LIST = [
	{ conjunctRefId: 'a', twinName: 'Slack block moved after <tool_guidance>', changeSlack: (slackText) => slackText.replace(BLOCK_PATTERN, '').replace('Choose tools deliberately.', `Choose tools deliberately.\n${(slackText.match(BLOCK_PATTERN) || [''])[0]}`) },
	{ conjunctRefId: 'b', twinName: 'one word of the Slack block changed', changeSlack: (slackText) => slackText.replace('COUNT JUDGMENTS, NOT EDGES.', 'COUNT JUDGEMENTS, NOT EDGES.') },
	{ conjunctRefId: 'c', twinName: 'one word of the Slack ontology block changed', changeSlack: (slackText) => slackText.replace('IT IS NOT EDUCATION DATA.', 'IT IS NOT EDUCATIONAL DATA.') },
];

const resultList = [];
const record = (label, pass, detail) => resultList.push({ label, pass, detail });
Object.keys(conjunctByRefId).forEach((conjunctRefId) => {
	const verdict = conjunctByRefId[conjunctRefId]({ webText: WEB_PROMPT_TEXT, slackText: SLACK_PROMPT_TEXT });
	record(`${conjunctRefId} holds on the real prompts`, verdict.pass, verdict.detail);
	console.log(`  ${verdict.pass ? 'PASS' : 'FAIL'} ${conjunctRefId}: ${verdict.detail}`);
});
TWIN_LIST.forEach((oneTwin) => {
	const changedSlackText = oneTwin.changeSlack(SLACK_PROMPT_TEXT);
	const verdict = changedSlackText === SLACK_PROMPT_TEXT
		? { pass: true, detail: 'the twin changed nothing (its find-text is absent), so it cannot be observed red' }
		: conjunctByRefId[oneTwin.conjunctRefId]({ webText: WEB_PROMPT_TEXT, slackText: changedSlackText });
	record(`${oneTwin.conjunctRefId} observed RED under '${oneTwin.twinName}'`, !verdict.pass, verdict.detail);
	console.log(`  --   RED-OBSERVED ${oneTwin.conjunctRefId} twin='${oneTwin.twinName}' → ${verdict.pass ? 'STILL PASSING' : 'FAIL'}: ${verdict.detail}`);
});
const failedList = resultList.filter((oneResult) => !oneResult.pass);
console.log(`prompt-graph-model-identical: ${resultList.length - failedList.length}/${resultList.length} passed, ${failedList.length} failed.`);
failedList.forEach((oneResult) => console.log(`  - ${oneResult.label}: ${oneResult.detail}`));
process.exitCode = failedList.length ? 1 : 0;
