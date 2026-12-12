'use strict';
// questionSetFile.test.js — the askMilo question set's file reader (EDUcoreDmeOntology finish, phase S0, 2026-12-12).
// Hermetic: no graph, no model. Reads the real questionSet.json and in-memory copies with one fault each.
//   a  the real questionSet.json is accepted, and stage one is questions 1 to 10 in order
//   b  a check naming a figure the file does not declare is refused by name
//   c  a figure whose Cypher returns no column of its name is refused by name
//   d  a stage naming a question the file does not hold is refused by name; an unknown stage is refused by name
//   e  a file lacking runCount (or with runCount 0) is refused: nothing is defaulted
//   f  (data, S1) q04 'says no' holds on the three S0 before answers' openings and fails on an answer that says yes;
//      its twin is the question file's own earlier, loose pattern list (\\bnot\\b matched almost any prose), OBSERVED RED
// Every conjunct has a twin, a named mutation of questionSetFile.js, OBSERVED RED in memory.
//
// Run: node server/test/askMiloQuestionSet/questionSetFile.test.js

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { evaluateCheck } = require('./lib/answerChecks');

const QUESTION_SET_FILE_PATH = path.join(__dirname, 'lib', 'questionSetFile.js');
const SOURCE_TEXT = fs.readFileSync(QUESTION_SET_FILE_PATH, 'utf8');
const loadQuestionSetFile = (mutationList) => {
	const mutatedText = mutationList.reduce((soFar, oneMutation) => {
		const matchCount = soFar.split(oneMutation.find).length - 1;
		if (matchCount !== 1) {
			throw new Error(`twin mutation find-text matched ${matchCount} times (must be once): ${oneMutation.find}`);
		}
		return soFar.replace(oneMutation.find, oneMutation.replace);
	}, SOURCE_TEXT);
	const mutatedModule = new Module(QUESTION_SET_FILE_PATH, module);
	mutatedModule.filename = QUESTION_SET_FILE_PATH;
	mutatedModule.paths = Module._nodeModulePaths(path.dirname(QUESTION_SET_FILE_PATH));
	mutatedModule._compile(mutatedText, QUESTION_SET_FILE_PATH);
	return mutatedModule.exports;
};

const REAL_QUESTION_SET = JSON.parse(fs.readFileSync(path.join(__dirname, 'questionSet.json'), 'utf8'));
const copyWith = (mutateCopy) => {
	const questionSetCopy = JSON.parse(JSON.stringify(REAL_QUESTION_SET));
	mutateCopy(questionSetCopy);
	return questionSetCopy;
};

const conjunctByRefId = {
	a: (questionSetFile) => {
		const refusalList = questionSetFile.refusalListFor(REAL_QUESTION_SET);
		const { stageQuestionList } = questionSetFile.questionListForStage({ questionSet: REAL_QUESTION_SET, stageName: 'one' });
		const stageRefIdText = (stageQuestionList || []).map((oneQuestion) => oneQuestion.questionRefId).join(',');
		return { pass: refusalList.length === 0 && stageRefIdText === 'q01,q02,q03,q04,q05,q06,q07,q08,q09,q10', detail: `refusals ${JSON.stringify(refusalList)}; stage one ${stageRefIdText}` };
	},
	b: (questionSetFile) => {
		const refusalList = questionSetFile.refusalListFor(copyWith((questionSetCopy) => { questionSetCopy.questionList[0].checkList[0].figureName = 'judgmentCuont'; }));
		return { pass: refusalList.some((refusalText) => refusalText.includes("figure 'judgmentCuont' is not declared")), detail: JSON.stringify(refusalList) };
	},
	c: (questionSetFile) => {
		const refusalList = questionSetFile.refusalListFor(copyWith((questionSetCopy) => { questionSetCopy.figureList[0].figureCypher = questionSetCopy.figureList[0].figureCypher.replace('AS judgmentCount', 'AS judgments'); }));
		return { pass: refusalList.some((refusalText) => refusalText.includes("figure 'judgmentCount': its Cypher returns no column named judgmentCount")), detail: JSON.stringify(refusalList) };
	},
	d: (questionSetFile) => {
		const refusalList = questionSetFile.refusalListFor(copyWith((questionSetCopy) => { questionSetCopy.stageQuestionRefIdList.one.push('q99'); }));
		const unknownStage = questionSetFile.questionListForStage({ questionSet: REAL_QUESTION_SET, stageName: 'three' });
		return { pass: refusalList.some((refusalText) => refusalText.includes("names question 'q99'")) && /stage 'three' is not one of/.test(unknownStage.refusalText || ''), detail: `${JSON.stringify(refusalList)} / ${unknownStage.refusalText}` };
	},
	e: (questionSetFile) => {
		const absentList = questionSetFile.refusalListFor(copyWith((questionSetCopy) => { delete questionSetCopy.runCount; }));
		const zeroList = questionSetFile.refusalListFor(copyWith((questionSetCopy) => { questionSetCopy.runCount = 0; }));
		return { pass: absentList.includes('lacks runCount') && zeroList.some((refusalText) => refusalText.startsWith('runCount must be')), detail: `${JSON.stringify(absentList)} / ${JSON.stringify(zeroList)}` };
	},
	f: (unusedQuestionSetFile, questionSetUnderTest = REAL_QUESTION_SET) => {
		const saysNoCheck = questionSetUnderTest.questionList.find((oneQuestion) => oneQuestion.questionRefId === 'q04').checkList.find((oneCheck) => oneCheck.checkName === 'says no');
		const heldOn = (answerText) => evaluateCheck({ answerText, check: saysNoCheck, figureByName: {} }).held;
		const negativeHeldList = Q04_NEGATIVE_ANSWER_LIST.map(heldOn);
		const affirmativeHeld = heldOn(Q04_AFFIRMATIVE_ANSWER);
		return { pass: negativeHeldList.every(Boolean) && !affirmativeHeld, detail: `negatives held ${JSON.stringify(negativeHeldList)}; the yes answer ${affirmativeHeld ? 'HELD (wrong)' : 'failed, as it must'}` };
	},
};

// q04: the openings of the three S0 before answers (questionSetRuns/before/q04_run*.json), and one answer that says yes
const Q04_NEGATIVE_ANSWER_LIST = [
	'The short answer is: not in the match-edge (EXACT/CLOSE/BROAD/NARROW) sense - those are entirely machine-generated. ### 1. Inferred Mappings - Machine-Generated, No Human Review Recorded',
	'The short answer is: not in the sense of an individual human reviewing and approving each mapping.',
	'The short answer is: not in the sense of an individual human reviewing and approving each mapping decision.',
];
const Q04_AFFIRMATIVE_ANSWER = 'Yes: a curator reviewed every EXACT_MATCH bridge by hand, and the remainder is not shown here.';
const Q04_LOOSE_PATTERN_LIST = ['\\bno\\b', '\\bnone\\b', 'not been', '\\bnot\\b'];

const TWIN_LIST = [
	{ conjunctRefId: 'a', twinName: 'stage read from the wrong list', find: 'const stageRefIdList = questionSet.stageQuestionRefIdList[stageName];\n\tif (!stageRefIdList) return', replace: 'const stageRefIdList = questionSet.stageQuestionRefIdList.two;\n\tif (!stageRefIdList) return' },
	{ conjunctRefId: 'b', twinName: 'figure names not checked', find: '.filter((figureName) => figureName !== undefined && !figureNameList.includes(figureName))', replace: '.filter(() => false)' },
	{ conjunctRefId: 'c', twinName: 'figure column not checked', find: "else if (!oneFigure.figureCypher.includes(` AS ${oneFigure.figureName}`))", replace: 'else if (false)' },
	{ conjunctRefId: 'd', twinName: 'stage members not checked', find: 'stageRefIdList.filter((questionRefId) => !questionRefIdList.includes(questionRefId))', replace: 'stageRefIdList.filter(() => false)' },
	{ conjunctRefId: 'e', twinName: 'runCount defaulted', find: "const REQUIRED_TOP_PROPERTY_LIST = ['questionSetName', 'modelName', 'firstPromptName', 'suppressedProviderList', 'runCount',", replace: "const REQUIRED_TOP_PROPERTY_LIST = ['questionSetName', 'modelName', 'firstPromptName', 'suppressedProviderList'," },
];

const resultList = [];
const record = (label, pass, detail) => resultList.push({ label, pass, detail });

const realQuestionSetFile = loadQuestionSetFile([]);
const DATA_TWIN_LIST = [
	{ conjunctRefId: 'f', twinName: 'q04 says-no with the loose pattern list of question set v1', questionSet: copyWith((questionSetCopy) => { questionSetCopy.questionList.find((oneQuestion) => oneQuestion.questionRefId === 'q04').checkList.find((oneCheck) => oneCheck.checkName === 'says no').patternTextList = Q04_LOOSE_PATTERN_LIST; }) },
];
Object.keys(conjunctByRefId).forEach((conjunctRefId) => {
	const verdict = conjunctByRefId[conjunctRefId](realQuestionSetFile);
	record(`${conjunctRefId} holds on the real module`, verdict.pass, verdict.detail);
	console.log(`  ${verdict.pass ? 'PASS' : 'FAIL'} ${conjunctRefId}: ${String(verdict.detail).slice(0, 160)}`);
});
TWIN_LIST.forEach((oneTwin) => {
	const verdict = conjunctByRefId[oneTwin.conjunctRefId](loadQuestionSetFile([{ find: oneTwin.find, replace: oneTwin.replace }]));
	record(`${oneTwin.conjunctRefId} observed RED under '${oneTwin.twinName}'`, !verdict.pass, verdict.detail);
	console.log(`  --   RED-OBSERVED ${oneTwin.conjunctRefId} twin='${oneTwin.twinName}' → ${verdict.pass ? 'STILL PASSING' : 'FAIL'}: ${String(verdict.detail).slice(0, 140)}`);
});
DATA_TWIN_LIST.forEach((oneTwin) => {
	const verdict = conjunctByRefId[oneTwin.conjunctRefId](realQuestionSetFile, oneTwin.questionSet);
	record(`${oneTwin.conjunctRefId} observed RED under '${oneTwin.twinName}'`, !verdict.pass, verdict.detail);
	console.log(`  --   RED-OBSERVED ${oneTwin.conjunctRefId} twin='${oneTwin.twinName}' → ${verdict.pass ? 'STILL PASSING' : 'FAIL'}: ${String(verdict.detail).slice(0, 140)}`);
});
const failedList = resultList.filter((oneResult) => !oneResult.pass);
console.log(`questionSetFile: ${resultList.length - failedList.length}/${resultList.length} passed, ${failedList.length} failed.`);
failedList.forEach((oneResult) => console.log(`  - ${oneResult.label}: ${String(oneResult.detail).slice(0, 200)}`));
process.exitCode = failedList.length ? 1 : 0;
