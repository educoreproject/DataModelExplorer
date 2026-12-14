'use strict';
// askmilo-answer-parts.test.js — BRIEF-workingTag-121426. No server, no model.
// askMilo may think between tool calls inside <working>...</working>. The DME page must keep that text out of the
// answer and show it in the Activity panel. html/stores/askMiloAnswerParts.js answerPartsOf does the split for every
// web page that renders askMilo answers. These gates hold:
//   1. an answer with no <working> splits exactly as before (control blocks out, the rest is the answer);
//   2. one block, and several blocks, leave the answer and land in workingList in order;
//   3. <working> inside <control> is not special; <control> inside <working> is working text, not a panel;
//   4. an unclosed <working> ends at the first **re: after it, and a stray </working> after that is not answer text;
//   5. an unclosed <working> with no answer: buffered while streaming, shown as the answer once complete (fail open);
//   6. streaming: no prefix of a streamed answer ever shows working text or a half-arrived tag in the answer;
//   7. a missing isResponseComplete is refused by name;
//   8. dmeSessionTurns.controlStringOf (Save All, saved sessions) skips a <control> written inside <working>;
//   9. the two pages that render askMilo answers (EdunatorPanel, forged use case) split through answerPartsOf.
// ASKMILO_ANSWER_PARTS_HTML_PATH=<another tree's html dir> runs the same gates there (the base, to watch them fail).

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const htmlPath = process.env.ASKMILO_ANSWER_PARTS_HTML_PATH || path.join(__dirname, '..', '..', 'html');
const answerPartsFilePath = path.join(htmlPath, 'stores', 'askMiloAnswerParts.js');
const sessionTurnsFilePath = path.join(htmlPath, 'stores', 'dmeSessionTurns.js');
const edunatorPanelFilePath = path.join(htmlPath, 'components', 'EdunatorPanel.vue');
const forgedCasePageFilePath = path.join(htmlPath, 'pages', 'explore', 'use-cases', 'forged', '[caseStableId].vue');

let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${String(detailText).slice(0, 600)}` : ''}`);
};
const finish = () => {
	console.log(`\naskmilo-answer-parts: ${passedCount} passed, ${failedCount} failed`);
	process.exit(failedCount === 0 ? 0 : 1);
};
const shown = (partsResult) => JSON.stringify(partsResult);

const COMPLETE = { isResponseComplete: true };
const STREAMING = { isResponseComplete: false };
const ANSWER_TEXT = '**re: where is birth date in Ed-Fi?**\n\nEd-Fi holds it as Student.birthDate.';
const TABLE_CONTROL_TEXT = '<control><table><tr><td>CEDS</td></tr></table></control>';

const moduleLoadList = [import(pathToFileURL(answerPartsFilePath).href), import(pathToFileURL(sessionTurnsFilePath).href)];

Promise.all(moduleLoadList).then(([{ answerPartsOf }, { controlStringOf }]) => {
	// ---- 1. no <working>: as before
	console.log('- 1. an answer with no <working> splits as before');
	const plainParts = answerPartsOf(ANSWER_TEXT, COMPLETE);
	ok('plain answer is the whole answer', plainParts.response === ANSWER_TEXT && plainParts.control === '' && plainParts.workingList.length === 0, shown(plainParts));
	const controlParts = answerPartsOf(`${ANSWER_TEXT}\n${TABLE_CONTROL_TEXT}\nAfter.`, COMPLETE);
	ok('control block goes to control, prefixed \\x00', controlParts.control === '\x00<table><tr><td>CEDS</td></tr></table>', shown(controlParts));
	ok('text around the control block stays the answer', controlParts.response === `${ANSWER_TEXT}\n\nAfter.`, shown(controlParts));
	const unclosedControlParts = answerPartsOf(`${ANSWER_TEXT}<control><table>`, STREAMING);
	ok('unclosed control is held back while streaming', unclosedControlParts.response === ANSWER_TEXT && unclosedControlParts.control === '', shown(unclosedControlParts));
	ok('empty stdout gives empty parts', shown(answerPartsOf('', COMPLETE)) === shown({ response: '', control: '', workingList: [] }));

	// ---- 2. one and several blocks
	console.log('- 2. <working> blocks leave the answer, in order');
	const oneParts = answerPartsOf(`<working>I will search CEDS first.</working>${ANSWER_TEXT}`, COMPLETE);
	ok('one block: answer has no working text', oneParts.response === ANSWER_TEXT, shown(oneParts));
	ok('one block: workingList holds it', shown(oneParts.workingList) === shown(['I will search CEDS first.']), shown(oneParts));
	const severalText = `<working>first: search</working><working>second: the mappings</working>\n${ANSWER_TEXT}\n<working>third: a check</working>`;
	const severalParts = answerPartsOf(severalText, COMPLETE);
	ok('several blocks: all three in order', shown(severalParts.workingList) === shown(['first: search', 'second: the mappings', 'third: a check']), shown(severalParts));
	ok('several blocks: answer keeps no working text', severalParts.response.trim() === ANSWER_TEXT && !/working|first|third/.test(severalParts.response), shown(severalParts));

	// ---- 3. interleaved with <control>
	console.log('- 3. <working> and <control> together');
	const interleavedParts = answerPartsOf(`<working>planning</working>${ANSWER_TEXT}${TABLE_CONTROL_TEXT}<working>after the table</working>`, COMPLETE);
	ok('interleaved: control, working and answer each where they belong',
		interleavedParts.response === ANSWER_TEXT && interleavedParts.control === '\x00<table><tr><td>CEDS</td></tr></table>' && shown(interleavedParts.workingList) === shown(['planning', 'after the table']), shown(interleavedParts));
	const workingInControlParts = answerPartsOf(`${ANSWER_TEXT}<control><p><working>not special</working></p></control>`, COMPLETE);
	ok('<working> inside <control> stays in the control block', workingInControlParts.control === '\x00<p><working>not special</working></p>' && workingInControlParts.workingList.length === 0, shown(workingInControlParts));
	const controlInWorkingParts = answerPartsOf(`<working>draft: <control><b>x</b></control> no</working>${ANSWER_TEXT}`, COMPLETE);
	ok('<control> inside <working> is working text, not a panel', controlInWorkingParts.control === '' && shown(controlInWorkingParts.workingList) === shown(['draft: <control><b>x</b></control> no']) && controlInWorkingParts.response === ANSWER_TEXT, shown(controlInWorkingParts));

	// ---- 4. unclosed, ended by **re:
	console.log('- 4. an unclosed <working> ends at **re:');
	const unclosedParts = answerPartsOf(`<working>looking up birth date\n${ANSWER_TEXT}`, COMPLETE);
	ok('unclosed: working text up to **re:', shown(unclosedParts.workingList) === shown(['looking up birth date\n']), shown(unclosedParts));
	ok('unclosed: answer starts at **re:', unclosedParts.response === ANSWER_TEXT, shown(unclosedParts));
	const lateCloseParts = answerPartsOf(`<working>thinking ${ANSWER_TEXT} more</working> end`, COMPLETE);
	ok('a </working> after **re: does not swallow the answer, and is not shown', lateCloseParts.response === `${ANSWER_TEXT} more end` && shown(lateCloseParts.workingList) === shown(['thinking ']), shown(lateCloseParts));

	// ---- 5. unclosed, no answer: fail open
	console.log('- 5. an unclosed <working> with no answer');
	const noAnswerStreamingParts = answerPartsOf('<working>still searching the graph', STREAMING);
	ok('streaming: buffered as working, answer empty', noAnswerStreamingParts.response === '' && shown(noAnswerStreamingParts.workingList) === shown(['still searching the graph']), shown(noAnswerStreamingParts));
	const noAnswerCompleteParts = answerPartsOf('<working>the graph had no birth date element', COMPLETE);
	ok('complete: working text shown as the answer, never blank', noAnswerCompleteParts.response === 'the graph had no birth date element', shown(noAnswerCompleteParts));
	const onlyClosedCompleteParts = answerPartsOf('<working>one</working>\n<working>two</working>\n', COMPLETE);
	ok('complete with only closed blocks: fail open too', onlyClosedCompleteParts.response === 'one\n\ntwo', shown(onlyClosedCompleteParts));
	ok('complete with an answer: no fail-open copy', answerPartsOf(`<working>one</working>${ANSWER_TEXT}`, COMPLETE).response === ANSWER_TEXT);

	// ---- 6. streaming: every prefix
	console.log('- 6. streamed prefixes never leak working text or half tags');
	const streamedText = `<working>WORKTEXT one</working>${ANSWER_TEXT}\n<working>WORKTEXT two ${'<control>'}x</control></working>${TABLE_CONTROL_TEXT} Done.`;
	const leakList = [];
	for (let prefixLength = 0; prefixLength <= streamedText.length; prefixLength++) {
		const prefixParts = answerPartsOf(streamedText.slice(0, prefixLength), STREAMING);
		if (/WORKTEXT|<\/?w|<\/?c|<$/.test(prefixParts.response)) leakList.push(`${prefixLength}: ${JSON.stringify(prefixParts.response.slice(-30))}`);
		if (prefixParts.workingList.some((workingText) => /<\/w|<\/$|\*\*r?e?$|\*$/.test(workingText))) leakList.push(`${prefixLength} working: ${JSON.stringify(prefixParts.workingList)}`);
	}
	ok('no prefix leaks into the answer or shows a half tag', leakList.length === 0, leakList.slice(0, 5).join(' | '));
	const finalStreamedParts = answerPartsOf(streamedText, COMPLETE);
	ok('the whole streamed text splits as expected', finalStreamedParts.response === `${ANSWER_TEXT}\n Done.` && finalStreamedParts.workingList.length === 2 && finalStreamedParts.control === '\x00<table><tr><td>CEDS</td></tr></table>', shown(finalStreamedParts));
	ok('a half-arrived <wor is held back while streaming', answerPartsOf(`${ANSWER_TEXT}\n<wor`, STREAMING).response === `${ANSWER_TEXT}\n`);
	ok('the same text, complete, is shown whole', answerPartsOf(`${ANSWER_TEXT}\n<wor`, COMPLETE).response === `${ANSWER_TEXT}\n<wor`);

	// ---- 7. refusal
	console.log('- 7. isResponseComplete is required');
	let refusalText = '';
	try { answerPartsOf(ANSWER_TEXT); } catch (refusal) { refusalText = refusal.message; }
	ok('missing isResponseComplete is refused by name', /REFUSED: isResponseComplete/.test(refusalText), refusalText || 'no refusal');

	// ---- 8. saved sessions and Save All
	console.log('- 8. controlStringOf skips <control> inside <working>');
	ok('controlStringOf: only the real control block', controlStringOf(`<working>maybe <control>draft</control></working>${ANSWER_TEXT}${TABLE_CONTROL_TEXT}`) === '\x00<table><tr><td>CEDS</td></tr></table>');

	// ---- 9. wiring
	console.log('- 9. both askMilo pages split through answerPartsOf');
	const edunatorPanelText = fs.readFileSync(edunatorPanelFilePath, 'utf8');
	const forgedCasePageText = fs.readFileSync(forgedCasePageFilePath, 'utf8');
	ok('EdunatorPanel imports answerPartsOf', /import \{[^}]*answerPartsOf[^}]*\} from '..\/stores\/askMiloAnswerParts\.js'/.test(edunatorPanelText));
	ok('EdunatorPanel has no control regex of its own left (splitContent, Save All)', !/<control\[\^>\]\*>/.test(edunatorPanelText));
	ok('EdunatorPanel shows workingList in the Activity panel', /data-testid="activity-working-block"/.test(edunatorPanelText) && /\{\{\s*workingText\s*\}\}/.test(edunatorPanelText));
	ok('forged use-case page imports answerPartsOf', /answerPartsOf/.test(forgedCasePageText) && /askMiloAnswerParts\.js/.test(forgedCasePageText));
	ok('forged use-case page has no control regex of its own left', !/<control\[\^>\]\*>/.test(forgedCasePageText));
	finish();
}).catch((loadError) => {
	ok('modules load', false, loadError.message);
	finish();
});
