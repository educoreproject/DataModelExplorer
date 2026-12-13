'use strict';
// scoreTable.test.js — the askMilo question set's score table (EDUcoreDmeOntology finish, phase S0, 2026-12-12).
// Hermetic: no graph, no model. Three made-up answers to q01 scored against made-up figures.
//   a  a cell counts the runs that held the check: 2 of 3 answers give the judgment count, so the cell reads 2/3
//   b  an expected figure altered (the planted fault of S0's acceptance) turns its row to 0/3
//   c  two labels sit side by side, each counted from its own answers
//   d  the markdown uses the left-alignment separator on every column
// Every conjunct has a twin, a named mutation of scoreTable.js, OBSERVED RED in memory.
//
// Run: node server/test/askMiloQuestionSet/scoreTable.test.js

const fs = require('fs');
const path = require('path');
const Module = require('module');

const SCORE_TABLE_PATH = path.join(__dirname, 'lib', 'scoreTable.js');
const SOURCE_TEXT = fs.readFileSync(SCORE_TABLE_PATH, 'utf8');
const loadScoreTable = (mutationList) => {
	const mutatedText = mutationList.reduce((soFar, oneMutation) => {
		const matchCount = soFar.split(oneMutation.find).length - 1;
		if (matchCount !== 1) {
			throw new Error(`twin mutation find-text matched ${matchCount} times (must be once): ${oneMutation.find}`);
		}
		return soFar.replace(oneMutation.find, oneMutation.replace);
	}, SOURCE_TEXT);
	const mutatedModule = new Module(SCORE_TABLE_PATH, module);
	mutatedModule.filename = SCORE_TABLE_PATH;
	mutatedModule.paths = Module._nodeModulePaths(path.dirname(SCORE_TABLE_PATH));
	mutatedModule._compile(mutatedText, SCORE_TABLE_PATH);
	return mutatedModule.exports;
};

const QUESTION_SET = {
	questionList: [
		{ questionRefId: 'q01', checkList: [
			{ checkName: 'gives the judgment count', checkKind: 'containsNumber', figureName: 'judgmentCount' },
			{ checkName: 'gives the bridge edge count', checkKind: 'containsNumber', figureName: 'bridgeEdgeCount' },
		] },
		{ questionRefId: 'q02', checkList: [{ checkName: 'never asked', checkKind: 'containsNumber', figureName: 'judgmentCount' }] },
	],
};
const answerRecordFor = (runLabel, runNumber, answerText) => ({ questionRefId: 'q01', runNumber, answerText, runLabel });
const ANSWER_RECORD_LIST_BY_LABEL = {
	before: [
		answerRecordFor('before', 1, '22,312 edges and 11,128 judgments'),
		answerRecordFor('before', 2, '22312 edges'),
		answerRecordFor('before', 3, '11128 judgments over 22,312 edges'),
	],
	after: [
		answerRecordFor('after', 1, '11,128 judgments; 22,312 edges'),
		answerRecordFor('after', 2, '11,128 judgments; 22,312 edges'),
		answerRecordFor('after', 3, '11,128 judgments; 22,312 edges'),
	],
};
const FIGURE_BY_NAME = { judgmentCount: 11128, bridgeEdgeCount: 22312 };
const rowFor = (scoreTable, checkName) => scoreTable.rowList.find((oneRow) => oneRow.checkName === checkName);

const conjunctByRefId = {
	a: (scoreTableModule) => {
		const scoreTable = scoreTableModule.scoreRowListFor({ questionSet: QUESTION_SET, answerRecordListByLabel: { before: ANSWER_RECORD_LIST_BY_LABEL.before }, figureByName: FIGURE_BY_NAME });
		const cell = rowFor(scoreTable, 'gives the judgment count').cellByLabel.before;
		const neverAskedRow = rowFor(scoreTable, 'never asked');
		return { pass: cell.heldCount === 2 && cell.runCount === 3 && !neverAskedRow, detail: `${cell.heldCount}/${cell.runCount}; unasked question ${neverAskedRow ? 'shown' : 'left out'}` };
	},
	b: (scoreTableModule) => {
		const scoreTable = scoreTableModule.scoreRowListFor({ questionSet: QUESTION_SET, answerRecordListByLabel: { before: ANSWER_RECORD_LIST_BY_LABEL.before }, figureByName: { ...FIGURE_BY_NAME, judgmentCount: 11129 } });
		const cell = rowFor(scoreTable, 'gives the judgment count').cellByLabel.before;
		const untouchedCell = rowFor(scoreTable, 'gives the bridge edge count').cellByLabel.before;
		return { pass: cell.heldCount === 0 && untouchedCell.heldCount === 3, detail: `altered ${cell.heldCount}/${cell.runCount}, untouched ${untouchedCell.heldCount}/${untouchedCell.runCount}` };
	},
	c: (scoreTableModule) => {
		const scoreTable = scoreTableModule.scoreRowListFor({ questionSet: QUESTION_SET, answerRecordListByLabel: ANSWER_RECORD_LIST_BY_LABEL, figureByName: FIGURE_BY_NAME });
		const row = rowFor(scoreTable, 'gives the judgment count');
		return { pass: scoreTable.labelList.join(',') === 'before,after' && row.cellByLabel.before.heldCount === 2 && row.cellByLabel.after.heldCount === 3, detail: `${scoreTable.labelList.join(',')}: ${row.cellByLabel.before.heldCount} / ${row.cellByLabel.after.heldCount}` };
	},
	d: (scoreTableModule) => {
		const markdownText = scoreTableModule.scoreMarkdownFor(scoreTableModule.scoreRowListFor({ questionSet: QUESTION_SET, answerRecordListByLabel: ANSWER_RECORD_LIST_BY_LABEL, figureByName: FIGURE_BY_NAME }));
		const lineList = markdownText.split('\n');
		return { pass: lineList[1] === '|:---|:---|:---|:---|' && lineList[2] === '| q01 | gives the judgment count | 2/3 | 3/3 |', detail: lineList.slice(0, 3).join(' // ') };
	},
};

const TWIN_LIST = [
	{ conjunctRefId: 'a', twinName: 'every run counted as held', find: 'heldCount: verdictList.filter((oneVerdict) => oneVerdict.held).length', replace: 'heldCount: verdictList.length' },
	{ conjunctRefId: 'b', twinName: 'figures ignored (the run reads the checks against nothing)', find: 'evaluateCheck({ answerText: oneRecord.answerText, check, figureByName })', replace: 'evaluateCheck({ answerText: oneRecord.answerText, check, figureByName: { judgmentCount: 11128, bridgeEdgeCount: 22312 } })' },
	{ conjunctRefId: 'c', twinName: 'every label read from the first label', find: 'const answerRecordList = answerRecordListByLabel[runLabel].filter(', replace: 'const answerRecordList = answerRecordListByLabel[labelList[0]].filter(' },
	{ conjunctRefId: 'd', twinName: 'centre alignment', find: "labelList.map(() => ':---').join('|')", replace: "labelList.map(() => ':---:').join('|')" },
];

const resultList = [];
const record = (label, pass, detail) => resultList.push({ label, pass, detail });

const realScoreTable = loadScoreTable([]);
Object.keys(conjunctByRefId).forEach((conjunctRefId) => {
	const verdict = conjunctByRefId[conjunctRefId](realScoreTable);
	record(`${conjunctRefId} holds on the real module`, verdict.pass, verdict.detail);
	console.log(`  ${verdict.pass ? 'PASS' : 'FAIL'} ${conjunctRefId}: ${String(verdict.detail).slice(0, 160)}`);
});
TWIN_LIST.forEach((oneTwin) => {
	const verdict = conjunctByRefId[oneTwin.conjunctRefId](loadScoreTable([{ find: oneTwin.find, replace: oneTwin.replace }]));
	record(`${oneTwin.conjunctRefId} observed RED under '${oneTwin.twinName}'`, !verdict.pass, verdict.detail);
	console.log(`  --   RED-OBSERVED ${oneTwin.conjunctRefId} twin='${oneTwin.twinName}' → ${verdict.pass ? 'STILL PASSING' : 'FAIL'}: ${String(verdict.detail).slice(0, 140)}`);
});
const failedList = resultList.filter((oneResult) => !oneResult.pass);
console.log(`scoreTable: ${resultList.length - failedList.length}/${resultList.length} passed, ${failedList.length} failed.`);
failedList.forEach((oneResult) => console.log(`  - ${oneResult.label}: ${String(oneResult.detail).slice(0, 200)}`));
process.exitCode = failedList.length ? 1 : 0;
