'use strict';
// answerChecks.test.js — the check kinds of the askMilo question set (EDUcoreDmeOntology finish, phase S0, 2026-12-12).
// Hermetic: no graph, no model, no config.
//   a  a number written 11,128 or 11128 or with a thin space is read as 11128; "58 edges and 28" stays two numbers
//   b  containsNumber holds when the figure is in the answer and fails when it is not
//   c  lacksNumber fails when the forbidden figure is in the answer
//   d  containsAnyNumber holds on any one of its figures
//   e  containsEveryPattern needs every pattern; containsAnyPattern needs one (case ignored)
//   f  containsEveryFigureText names the missing texts
//   g  a figure that was not read, or is not a number, fails the check BY NAME (never a silent pass)
//   h  a check of an unknown kind, or lacking a property its kind requires, is refused by name
// Every conjunct has a twin, a named mutation of answerChecks.js, OBSERVED RED in memory.
//
// Run: node server/test/askMiloQuestionSet/answerChecks.test.js

const fs = require('fs');
const path = require('path');
const Module = require('module');

const ANSWER_CHECKS_PATH = path.join(__dirname, 'lib', 'answerChecks.js');
const SOURCE_TEXT = fs.readFileSync(ANSWER_CHECKS_PATH, 'utf8');
const loadAnswerChecks = (mutationList) => {
	const mutatedText = mutationList.reduce((soFar, oneMutation) => {
		const matchCount = soFar.split(oneMutation.find).length - 1;
		if (matchCount !== 1) {
			throw new Error(`twin mutation find-text matched ${matchCount} times (must be once): ${oneMutation.find}`);
		}
		return soFar.replace(oneMutation.find, oneMutation.replace);
	}, SOURCE_TEXT);
	const mutatedModule = new Module(ANSWER_CHECKS_PATH, module);
	mutatedModule.filename = ANSWER_CHECKS_PATH;
	mutatedModule.paths = Module._nodeModulePaths(path.dirname(ANSWER_CHECKS_PATH));
	mutatedModule._compile(mutatedText, ANSWER_CHECKS_PATH);
	return mutatedModule.exports;
};

const FIGURE_BY_NAME = { judgmentCount: 11128, bridgeEdgeCount: 22312, edgePairCount: 133474, confidence: 0.9, clueNameList: ['whereDoIStart', 'howWasThisBuilt'], notANumber: 'eleven' };
const ANSWER_TEXT = 'The graph holds 11,128 judgments over 22312 bridge edges; 58 edges and 28 citations. Confidence 0.9. Read whereDoIStart first.';
const held = (answerChecks, check, answerText) => answerChecks.evaluateCheck({ answerText: answerText || ANSWER_TEXT, check: { checkName: 't', ...check }, figureByName: FIGURE_BY_NAME });

const conjunctByRefId = {
	a: (answerChecks) => {
		const numberList = answerChecks.numberListFrom('11,128 and 11128 and 11\u202f128; 58 edges and 28');
		const pass = JSON.stringify(numberList) === JSON.stringify([11128, 11128, 11128, 58, 28]);
		return { pass, detail: JSON.stringify(numberList) };
	},
	b: (answerChecks) => {
		const present = held(answerChecks, { checkKind: 'containsNumber', figureName: 'judgmentCount' });
		const absent = held(answerChecks, { checkKind: 'containsNumber', figureName: 'edgePairCount' });
		return { pass: present.held && !absent.held, detail: `${present.detailText} / ${absent.detailText}` };
	},
	c: (answerChecks) => {
		const forbiddenPresent = held(answerChecks, { checkKind: 'lacksNumber', figureName: 'bridgeEdgeCount' });
		const forbiddenAbsent = held(answerChecks, { checkKind: 'lacksNumber', figureName: 'edgePairCount' });
		return { pass: !forbiddenPresent.held && forbiddenAbsent.held, detail: `${forbiddenPresent.detailText} / ${forbiddenAbsent.detailText}` };
	},
	d: (answerChecks) => {
		const anyHeld = held(answerChecks, { checkKind: 'containsAnyNumber', figureNameList: ['edgePairCount', 'confidence'] });
		const noneHeld = held(answerChecks, { checkKind: 'containsAnyNumber', figureNameList: ['edgePairCount'] });
		return { pass: anyHeld.held && !noneHeld.held, detail: `${anyHeld.detailText} / ${noneHeld.detailText}` };
	},
	e: (answerChecks) => {
		const everyHeld = held(answerChecks, { checkKind: 'containsEveryPattern', patternTextList: ['JUDGMENTS', 'bridge edge'] });
		const everyFailed = held(answerChecks, { checkKind: 'containsEveryPattern', patternTextList: ['judgments', 'derived'] });
		const anyHeld = held(answerChecks, { checkKind: 'containsAnyPattern', patternTextList: ['derived', 'CITATIONS'] });
		const anyFailed = held(answerChecks, { checkKind: 'containsAnyPattern', patternTextList: ['derived'] });
		return { pass: everyHeld.held && !everyFailed.held && anyHeld.held && !anyFailed.held, detail: [everyHeld, everyFailed, anyHeld, anyFailed].map((oneVerdict) => oneVerdict.detailText).join(' / ') };
	},
	f: (answerChecks) => {
		const verdict = held(answerChecks, { checkKind: 'containsEveryFigureText', figureName: 'clueNameList' });
		const caseBlindVerdict = held(answerChecks, { checkKind: 'containsEveryFigureText', figureName: 'clueNameList' }, 'WHEREDOISTART, then howwasthisbuilt');
		return { pass: !verdict.held && verdict.detailText.includes('missing 1 of 2: howWasThisBuilt') && caseBlindVerdict.held, detail: `${verdict.detailText} / ${caseBlindVerdict.detailText}` };
	},
	g: (answerChecks) => {
		const unread = held(answerChecks, { checkKind: 'containsNumber', figureName: 'neverRead' });
		const notNumber = held(answerChecks, { checkKind: 'lacksNumber', figureName: 'notANumber' });
		return { pass: !unread.held && unread.detailText.includes("'neverRead' was not read") && !notNumber.held && notNumber.detailText.includes('is not a number'), detail: `${unread.detailText} / ${notNumber.detailText}` };
	},
	h: (answerChecks) => {
		const unknownKind = answerChecks.checkRefusalFor({ checkName: 'u', checkKind: 'containsVibes' });
		const missingProperty = answerChecks.checkRefusalFor({ checkName: 'm', checkKind: 'containsNumber' });
		const wellFormed = answerChecks.checkRefusalFor({ checkName: 'w', checkKind: 'containsNumber', figureName: 'judgmentCount' });
		return { pass: unknownKind.includes("'containsVibes' is not one of") && missingProperty.includes('lacks figureName') && wellFormed === '', detail: `${unknownKind} / ${missingProperty} / '${wellFormed}'` };
	},
};

const TWIN_LIST = [
	{ conjunctRefId: 'a', twinName: 'separators kept', find: ".replace(/[,\\u202f\\u00a0]/g, '')", replace: '' },
	{ conjunctRefId: 'b', twinName: 'containsNumber always holds', find: "const held = numberListFrom(answerText).includes(figureNumber);\n\t\t\treturn { held, detailText: `${check.figureName}=${figureNumber} ${held ? 'present' : 'absent'}` };", replace: "const held = true;\n\t\t\treturn { held, detailText: `${check.figureName}=${figureNumber} ${held ? 'present' : 'absent'}` };" },
	{ conjunctRefId: 'c', twinName: 'lacksNumber reads as containsNumber', find: 'const held = !numberListFrom(answerText).includes(figureNumber);', replace: 'const held = numberListFrom(answerText).includes(figureNumber);' },
	{ conjunctRefId: 'd', twinName: 'containsAnyNumber reads only the first figure', find: 'const foundReading = readingList.find(', replace: 'const foundReading = readingList.slice(0, 1).find(' },
	{ conjunctRefId: 'e', twinName: 'case not ignored', find: "new RegExp(patternText, 'i')", replace: 'new RegExp(patternText)' },
	{ conjunctRefId: 'f', twinName: 'figure text compared without lowering the answer', find: 'const lowerAnswerText = answerText.toLowerCase();', replace: 'const lowerAnswerText = answerText;' },
	{ conjunctRefId: 'g', twinName: 'an unread figure passes silently', find: "if (refusalText) return { held: false, detailText: refusalText };\n\t\t\tconst held = numberListFrom(answerText).includes(figureNumber);", replace: "if (refusalText) return { held: true, detailText: refusalText };\n\t\t\tconst held = numberListFrom(answerText).includes(figureNumber);" },
	{ conjunctRefId: 'h', twinName: 'missing properties not checked', find: 'if (missingPropertyList.length) return', replace: 'if (false) return' },
];

const resultList = [];
const record = (label, pass, detail) => resultList.push({ label, pass, detail });

const realAnswerChecks = loadAnswerChecks([]);
Object.keys(conjunctByRefId).forEach((conjunctRefId) => {
	const verdict = conjunctByRefId[conjunctRefId](realAnswerChecks);
	record(`${conjunctRefId} holds on the real module`, verdict.pass, verdict.detail);
	console.log(`  ${verdict.pass ? 'PASS' : 'FAIL'} ${conjunctRefId}: ${String(verdict.detail).slice(0, 140)}`);
});
TWIN_LIST.forEach((oneTwin) => {
	const verdict = conjunctByRefId[oneTwin.conjunctRefId](loadAnswerChecks([{ find: oneTwin.find, replace: oneTwin.replace }]));
	record(`${oneTwin.conjunctRefId} observed RED under '${oneTwin.twinName}'`, !verdict.pass, verdict.detail);
	console.log(`  --   RED-OBSERVED ${oneTwin.conjunctRefId} twin='${oneTwin.twinName}' → ${verdict.pass ? 'STILL PASSING' : 'FAIL'}: ${String(verdict.detail).slice(0, 140)}`);
});
const failedList = resultList.filter((oneResult) => !oneResult.pass);
console.log(`answerChecks: ${resultList.length - failedList.length}/${resultList.length} passed, ${failedList.length} failed.`);
failedList.forEach((oneResult) => console.log(`  - ${oneResult.label}: ${String(oneResult.detail).slice(0, 200)}`));
process.exitCode = failedList.length ? 1 : 0;
