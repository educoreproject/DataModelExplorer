'use strict';
// askmilo-activity-parts.test.js — BRIEF-activityOrder-121426. No server, no model.
// The Activity panel shows a turn's process log (stderr HTML) and askMilo's <working> notes. Two rulings (TQ):
// the panel ENDS with the cost line and "Session saved", and heartbeat lines fold into one count line once a note
// has appeared. html/stores/askMiloActivityParts.js activityPartsOf arranges the log. These gates hold:
//   1. no notes: the log is untouched (leading + closing is the log, heartbeats shown);
//   2. the closing part runs from the final cost line to the end; nothing before it while it has not arrived;
//   3. per-stage cost lines ("[Expand] Cost: $...") never start the closing part;
//   4. with notes: every heartbeat goes, one count line takes the first one's place, other text is untouched;
//   5. a heartbeat landing mid-line, and one after the cost line, are handled;
//   6. bad input is refused by name;
//   7. the patterns still match what ws-graphinator.js and askMilo.js actually write;
//   8. EdunatorPanel renders leading log, then the notes, then the closing log, all from one computed.
// ASKMILO_ACTIVITY_PARTS_HTML_PATH=<another tree's html dir> runs the same gates there (the base, to watch them fail).

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const htmlPath = process.env.ASKMILO_ACTIVITY_PARTS_HTML_PATH || path.join(__dirname, '..', '..', 'html');
const activityPartsFilePath = path.join(htmlPath, 'stores', 'askMiloActivityParts.js');
const edunatorPanelFilePath = path.join(htmlPath, 'components', 'EdunatorPanel.vue');
const wsGraphinatorFilePath = path.join(__dirname, '..', 'lib', 'ws-graphinator.js');
const askMiloFilePath = path.join(__dirname, '..', 'data-model', 'lib', 'ask-milo-multitool', 'askMilo.js');

let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${String(detailText).slice(0, 600)}` : ''}`);
};
const finish = () => {
	console.log(`\naskmilo-activity-parts: ${passedCount} passed, ${failedCount} failed`);
	process.exit(failedCount === 0 ? 0 : 1);
};
const shown = (partsResult) => JSON.stringify(partsResult);
const refusalOf = (callFunction) => {
	try { callFunction(); } catch (refusalError) { return refusalError.message; }
	return '';
};

const NOTES = { hasWorkingNotes: true };
const NO_NOTES = { hasWorkingNotes: false };
const heartbeatHtmlOf = (colorText, symbolText, timeText) => `<span style="color:${colorText}">${symbolText} heartbeat: Process ALIVE ${timeText}</span>\n`;
const HEARTBEAT_A = heartbeatHtmlOf('#e74c3c', '♥', '3:04:05 PM');
const HEARTBEAT_B = heartbeatHtmlOf('#3498db', '♦', '3:04:10 PM');
const HEARTBEAT_C = heartbeatHtmlOf('#2ecc71', '♣', '3:04:15 PM');
const PROCESS_START_HTML = '[SingleCall] Mode: singleCallWithTools, Prompt: DataModelExplorer, Model: sonnet\n';
const TOOL_LINE_HTML = 'tool: dme_find_mappings {&quot;term&quot;:&quot;birth date&quot;}\n';
const COST_LINE_HTML = 'Cost: $1.4520  (264034 input / 5275 output)  Model: claude-sonnet  Elapsed: 61.2s\n';
const QUERY_LOG_HTML = 'Query logged: 2026-12-14T15:05:06\n';
const SESSION_SAVED_HTML = 'Session saved: dme_20261214_150506\n';
const CLOSING_HTML = `${COST_LINE_HTML}${QUERY_LOG_HTML}${SESSION_SAVED_HTML}`;
const FULL_LOG_HTML = `${PROCESS_START_HTML}${HEARTBEAT_A}${TOOL_LINE_HTML}${HEARTBEAT_B}${HEARTBEAT_C}${CLOSING_HTML}`;
const leadingPlusClosingOf = (partsResult) => `${partsResult.leadingLogHtml}${partsResult.closingLogHtml}`;

import(pathToFileURL(activityPartsFilePath).href).then(({ activityPartsOf }) => {
	// ---- 1. no notes: untouched
	console.log('- 1. no working notes: the log is untouched');
	const noNotesParts = activityPartsOf(FULL_LOG_HTML, NO_NOTES);
	ok('leading + closing is the whole log', leadingPlusClosingOf(noNotesParts) === FULL_LOG_HTML, shown(noNotesParts));
	ok('heartbeats still shown, none counted away', noNotesParts.leadingLogHtml.includes(HEARTBEAT_A) && noNotesParts.leadingLogHtml.includes(HEARTBEAT_C) && !noNotesParts.leadingLogHtml.includes('activity-heartbeat-count'), shown(noNotesParts));
	ok('heartbeatCount is 3', noNotesParts.heartbeatCount === 3, shown(noNotesParts));
	ok('empty log gives empty parts', shown(activityPartsOf('', NO_NOTES)) === shown({ leadingLogHtml: '', closingLogHtml: '', heartbeatCount: 0 }));
	ok('empty log with notes gives empty parts', shown(activityPartsOf('', NOTES)) === shown({ leadingLogHtml: '', closingLogHtml: '', heartbeatCount: 0 }));

	// ---- 2. closing part
	console.log('- 2. the closing part is the cost line to the end');
	ok('closing is cost line, query log, session saved', noNotesParts.closingLogHtml === CLOSING_HTML, shown(noNotesParts));
	ok('leading holds no cost line', !noNotesParts.leadingLogHtml.includes('Cost: $'), shown(noNotesParts));
	const streamingParts = activityPartsOf(`${PROCESS_START_HTML}${HEARTBEAT_A}${TOOL_LINE_HTML}`, NO_NOTES);
	ok('no cost line yet: closing is empty, leading is all', streamingParts.closingLogHtml === '' && streamingParts.leadingLogHtml === `${PROCESS_START_HTML}${HEARTBEAT_A}${TOOL_LINE_HTML}`, shown(streamingParts));
	const chorusCostHtml = 'Cost: $0.9000  (1200 input / 300 output)  3 perspectives  Elapsed: 40.0s\n';
	const chorusParts = activityPartsOf(`${PROCESS_START_HTML}${chorusCostHtml}${SESSION_SAVED_HTML}`, NO_NOTES);
	ok('chorus-mode cost line also starts the closing part', chorusParts.closingLogHtml === `${chorusCostHtml}${SESSION_SAVED_HTML}`, shown(chorusParts));
	const costAtEndParts = activityPartsOf(`${PROCESS_START_HTML}Cost: $0.0100  (1 input / 2 output)`, NO_NOTES);
	ok('a cost line with no newline yet still closes', costAtEndParts.closingLogHtml === 'Cost: $0.0100  (1 input / 2 output)' && costAtEndParts.leadingLogHtml === PROCESS_START_HTML, shown(costAtEndParts));

	// ---- 3. per-stage cost lines
	console.log('- 3. per-stage cost lines never start the closing part');
	const stageCostHtml = '[Expand] Cost: $9.0000\n[agent 1] Input tokens: 10 | Output tokens: 5 | Cost: $0.0100\n';
	const stageParts = activityPartsOf(`${PROCESS_START_HTML}${stageCostHtml}${TOOL_LINE_HTML}`, NO_NOTES);
	ok('stage costs stay in the leading part', stageParts.closingLogHtml === '', shown(stageParts));
	const stageThenFinalParts = activityPartsOf(`${stageCostHtml}${CLOSING_HTML}`, NO_NOTES);
	ok('the final cost line after stage costs starts the closing part', stageThenFinalParts.closingLogHtml === CLOSING_HTML && stageThenFinalParts.leadingLogHtml === stageCostHtml, shown(stageThenFinalParts));

	// ---- 4. notes: heartbeats folded
	console.log('- 4. once a note has appeared, heartbeats fold into one count line');
	const notesParts = activityPartsOf(FULL_LOG_HTML, NOTES);
	const countLineHtml = '<span class="activity-heartbeat-count" data-testid="activity-heartbeat-count">3 heartbeats: Process ALIVE</span>\n';
	ok('no heartbeat line remains', !leadingPlusClosingOf(notesParts).includes('heartbeat: Process ALIVE 3:'), shown(notesParts));
	ok('one count line, in the first heartbeat\'s place', notesParts.leadingLogHtml === `${PROCESS_START_HTML}${countLineHtml}${TOOL_LINE_HTML}`, shown(notesParts));
	ok('the closing part is unchanged', notesParts.closingLogHtml === CLOSING_HTML, shown(notesParts));
	ok('heartbeatCount is 3', notesParts.heartbeatCount === 3, shown(notesParts));
	const oneHeartbeatParts = activityPartsOf(`${HEARTBEAT_A}${TOOL_LINE_HTML}`, NOTES);
	ok('one heartbeat reads "1 heartbeat"', oneHeartbeatParts.leadingLogHtml.includes('>1 heartbeat: Process ALIVE</span>'), shown(oneHeartbeatParts));
	const noHeartbeatParts = activityPartsOf(`${PROCESS_START_HTML}${TOOL_LINE_HTML}`, NOTES);
	ok('no heartbeats: no count line', noHeartbeatParts.leadingLogHtml === `${PROCESS_START_HTML}${TOOL_LINE_HTML}`, shown(noHeartbeatParts));
	const lookalikeHtml = 'askMilo said: &lt;span style=&quot;color:#e74c3c&quot;&gt;♥ heartbeat: Process ALIVE 1:00:00 PM&lt;/span&gt;\n';
	ok('escaped heartbeat look-alike text from askMilo is not a heartbeat', activityPartsOf(lookalikeHtml, NOTES).leadingLogHtml === lookalikeHtml && activityPartsOf(lookalikeHtml, NOTES).heartbeatCount === 0);

	// ---- 5. awkward placements
	console.log('- 5. a heartbeat mid-line, and one after the cost line');
	const midLineHtml = `${PROCESS_START_HTML}Cost: $1.4520  (264034 input${HEARTBEAT_A.trimEnd()} / 5275 output)  Model: x  Elapsed: 1.0s\n${SESSION_SAVED_HTML}`;
	const midLineNoNotesParts = activityPartsOf(midLineHtml, NO_NOTES);
	ok('a heartbeat inside the cost line does not hide it', midLineNoNotesParts.leadingLogHtml === PROCESS_START_HTML && leadingPlusClosingOf(midLineNoNotesParts) === midLineHtml, shown(midLineNoNotesParts));
	const lateHeartbeatParts = activityPartsOf(`${PROCESS_START_HTML}${HEARTBEAT_A}${COST_LINE_HTML}${HEARTBEAT_B}${SESSION_SAVED_HTML}`, NOTES);
	ok('a heartbeat after the cost line is folded into the count', lateHeartbeatParts.closingLogHtml === `${COST_LINE_HTML}${SESSION_SAVED_HTML}` && lateHeartbeatParts.leadingLogHtml.includes('>2 heartbeats: Process ALIVE</span>'), shown(lateHeartbeatParts));
	const twoCostParts = activityPartsOf(`${COST_LINE_HTML}${TOOL_LINE_HTML}${CLOSING_HTML}`, NO_NOTES);
	ok('with two final cost lines, the last starts the closing part', twoCostParts.closingLogHtml === CLOSING_HTML, shown(twoCostParts));

	// ---- 6. refusals
	console.log('- 6. bad input is refused by name');
	ok('missing hasWorkingNotes refused', refusalOf(() => activityPartsOf(FULL_LOG_HTML)).includes('hasWorkingNotes'));
	ok('non-boolean hasWorkingNotes refused', refusalOf(() => activityPartsOf(FULL_LOG_HTML, { hasWorkingNotes: 1 })).includes('hasWorkingNotes'));
	ok('non-string log refused', refusalOf(() => activityPartsOf(undefined, NOTES)).includes('stderrHtml'));

	// ---- 7. the patterns match the writers
	console.log('- 7. the patterns match what the server writes');
	const wsGraphinatorText = fs.readFileSync(wsGraphinatorFilePath, 'utf8');
	ok('ws-graphinator still writes the heartbeat span this module matches', wsGraphinatorText.includes('`<span style="color:${color}">${sym} heartbeat: Process ALIVE ${ts}</span>\\n`'));
	const heartbeatColorList = [...wsGraphinatorText.matchAll(/\{ sym: '([^']+)', color: '([^']+)' \}/g)];
	const writtenHeartbeatsHtml = heartbeatColorList.map(([, symbolText, colorText]) => heartbeatHtmlOf(colorText, symbolText, '11:22:33 AM')).join('');
	ok('every heartbeat style ws-graphinator uses is counted', heartbeatColorList.length >= 6 && activityPartsOf(writtenHeartbeatsHtml, NOTES).heartbeatCount === heartbeatColorList.length, `${heartbeatColorList.length} styles`);
	const askMiloText = fs.readFileSync(askMiloFilePath, 'utf8');
	const costTemplateCount = (askMiloText.match(/xLog\.status\(`Cost: \$\$\{[^}]+\}  \(\$\{[^}]+\} input \/ \$\{[^}]+\} output\)/g) || []).length;
	ok('askMilo.js still writes both final cost lines in the matched shape', costTemplateCount === 2, `${costTemplateCount} found`);
	ok('askMilo.js writes "Session saved" after the cost summary', askMiloText.indexOf('Session saved: ') > askMiloText.lastIndexOf('xLog.status(`Cost: $'));

	// ---- 8. EdunatorPanel wiring
	console.log('- 8. EdunatorPanel: leading log, notes, closing log');
	const panelText = fs.readFileSync(edunatorPanelFilePath, 'utf8');
	ok('imports activityPartsOf', /import \{ activityPartsOf \} from '\.\.\/stores\/askMiloActivityParts\.js';/.test(panelText));
	ok('one computed feeds both parts, keyed on the working notes', /const activityParts = computed\(\(\) => activityPartsOf\(currentStderr\.value, \{ hasWorkingNotes: splitContent\.value\.workingList\.length > 0 \}\)\);/.test(panelText));
	ok('the raw log is no longer rendered whole', !/v-html="currentStderr"/.test(panelText));
	const leadingAt = panelText.indexOf('v-html="activityParts.leadingLogHtml"');
	const workingAt = panelText.indexOf('v-for="(workingText, workingIndex) in splitContent.workingList"');
	const closingAt = panelText.indexOf('v-html="activityParts.closingLogHtml"');
	ok('order: leading log, working notes, closing log', leadingAt > -1 && workingAt > leadingAt && closingAt > workingAt, `${leadingAt} ${workingAt} ${closingAt}`);
	const activityPanelText = panelText.slice(panelText.indexOf('ref="stderrPanel"'), panelText.indexOf('Process activity will appear here'));
	ok('the closing log sits inside the same Activity panel content', activityPanelText.includes('v-html="activityParts.closingLogHtml"'));
	ok('the count line has a style', /\.stderr-panel :deep\(\.activity-heartbeat-count\)/.test(panelText));

	finish();
}).catch((loadError) => {
	ok('askMiloActivityParts.js loads', false, loadError.message);
	finish();
});
