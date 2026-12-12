'use strict';
// runResume.test.js — when the askMilo question set's runner may continue a stopped run (EDUcoreDmeOntology finish, phase S1,
// 2026-12-12: the after run stopped at the spend cap before the two controls). Hermetic: no graph, no model, no files.
//   a  a run whose records equal the present reading may resume, though its spend cap differs
//   b  a changed figure, graph or stage refuses the resume by name
//   c  a changed question, check or model refuses the resume by name
//   d  a resumed run skips the answer files the label holds and asks for the rest; a fresh run skips nothing
// Every conjunct has a twin, a named mutation of runResume.js, OBSERVED RED in memory.
//
// Run: node server/test/askMiloQuestionSet/runResume.test.js

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUN_RESUME_PATH = path.join(__dirname, 'lib', 'runResume.js');
const SOURCE_TEXT = fs.readFileSync(RUN_RESUME_PATH, 'utf8');
const loadRunResume = (mutationList) => {
	const mutatedText = mutationList.reduce((soFar, oneMutation) => {
		const matchCount = soFar.split(oneMutation.find).length - 1;
		if (matchCount !== 1) {
			throw new Error(`twin mutation find-text matched ${matchCount} times (must be once): ${oneMutation.find}`);
		}
		return soFar.replace(oneMutation.find, oneMutation.replace);
	}, SOURCE_TEXT);
	const mutatedModule = new Module(RUN_RESUME_PATH, module);
	mutatedModule.filename = RUN_RESUME_PATH;
	mutatedModule.paths = Module._nodeModulePaths(path.dirname(RUN_RESUME_PATH));
	mutatedModule._compile(mutatedText, RUN_RESUME_PATH);
	return mutatedModule.exports;
};

const QUESTION_SET = JSON.parse(fs.readFileSync(path.join(__dirname, 'questionSet.json'), 'utf8'));
const FIGURE_BY_NAME = { judgmentCount: 11128, citesCount: 28 };
const RUN_FIGURES = { goldenContainerName: 'DEMO_currentAll_261206', stageName: 'one', figureByName: FIGURE_BY_NAME };
const copyOf = (anything) => JSON.parse(JSON.stringify(anything));
const reading = (overrideList = {}) => ({ runFigures: RUN_FIGURES, runQuestionSet: { ...copyOf(QUESTION_SET), spendCapUsd: 18 }, questionSet: QUESTION_SET, figureByName: FIGURE_BY_NAME, goldenContainerName: 'DEMO_currentAll_261206', stageName: 'one', ...overrideList });

const conjunctByRefId = {
	a: (runResume) => {
		const refusalText = runResume.resumeRefusalFor(reading());
		return { pass: refusalText === '', detail: `refusal '${refusalText}'` };
	},
	b: (runResume) => {
		const figureRefusal = runResume.resumeRefusalFor(reading({ figureByName: { ...FIGURE_BY_NAME, citesCount: 29 } }));
		const graphRefusal = runResume.resumeRefusalFor(reading({ goldenContainerName: 'DEMO_dmeOntology_261213' }));
		const stageRefusal = runResume.resumeRefusalFor(reading({ stageName: 'two' }));
		return { pass: figureRefusal.includes('citesCount') && graphRefusal.includes('DEMO_dmeOntology_261213') && stageRefusal.includes('stage two'), detail: `${figureRefusal} / ${graphRefusal} / ${stageRefusal}` };
	},
	c: (runResume) => {
		const changedQuestionSet = copyOf(QUESTION_SET);
		changedQuestionSet.questionList[0].checkList[0].figureName = 'bridgeEdgeCount';
		const questionRefusal = runResume.resumeRefusalFor(reading({ questionSet: changedQuestionSet }));
		const modelRefusal = runResume.resumeRefusalFor(reading({ questionSet: { ...copyOf(QUESTION_SET), modelName: 'claude-haiku-4-5-20251001' } }));
		return { pass: questionRefusal.includes('questionList') && modelRefusal.includes('modelName'), detail: `${questionRefusal} / ${modelRefusal}` };
	},
	d: (runResume) => {
		const presentFileNameList = ['figures.json', 'questionSet.snapshot.json', 'q08_run3.json'];
		const skipsPresent = runResume.answerIsAlreadyPresent({ resume: true, presentFileNameList, questionRefId: 'q08', runNumber: 3 });
		const asksMissing = !runResume.answerIsAlreadyPresent({ resume: true, presentFileNameList, questionRefId: 'q09', runNumber: 1 });
		const freshAsksAll = !runResume.answerIsAlreadyPresent({ resume: false, presentFileNameList, questionRefId: 'q08', runNumber: 3 });
		return { pass: skipsPresent && asksMissing && freshAsksAll, detail: `skips present ${skipsPresent}, asks missing ${asksMissing}, fresh asks all ${freshAsksAll}` };
	},
};

const TWIN_LIST = [
	{ conjunctRefId: 'a', twinName: 'the spend cap must match too', find: "const PROPERTY_THAT_MUST_MATCH_LIST = ['modelName',", replace: "const PROPERTY_THAT_MUST_MATCH_LIST = ['spendCapUsd', 'modelName'," },
	{ conjunctRefId: 'b', twinName: 'figures not compared', find: 'if (differingFigureNameList.length) return', replace: 'if (false) return' },
	{ conjunctRefId: 'c', twinName: 'questions and model not compared', find: "const PROPERTY_THAT_MUST_MATCH_LIST = ['modelName', 'firstPromptName', 'suppressedProviderList', 'runCount', 'figureList', 'questionList', 'stageQuestionRefIdList'];", replace: "const PROPERTY_THAT_MUST_MATCH_LIST = ['firstPromptName', 'suppressedProviderList', 'runCount', 'figureList', 'stageQuestionRefIdList'];" },
	{ conjunctRefId: 'd', twinName: 'a fresh run also skips present files', find: 'resume === true && presentFileNameList.includes(', replace: 'presentFileNameList.includes(' },
];

const resultList = [];
const record = (label, pass, detail) => resultList.push({ label, pass, detail });

const realRunResume = loadRunResume([]);
Object.keys(conjunctByRefId).forEach((conjunctRefId) => {
	const verdict = conjunctByRefId[conjunctRefId](realRunResume);
	record(`${conjunctRefId} holds on the real module`, verdict.pass, verdict.detail);
	console.log(`  ${verdict.pass ? 'PASS' : 'FAIL'} ${conjunctRefId}: ${String(verdict.detail).slice(0, 180)}`);
});
TWIN_LIST.forEach((oneTwin) => {
	const verdict = conjunctByRefId[oneTwin.conjunctRefId](loadRunResume([{ find: oneTwin.find, replace: oneTwin.replace }]));
	record(`${oneTwin.conjunctRefId} observed RED under '${oneTwin.twinName}'`, !verdict.pass, verdict.detail);
	console.log(`  --   RED-OBSERVED ${oneTwin.conjunctRefId} twin='${oneTwin.twinName}' → ${verdict.pass ? 'STILL PASSING' : 'FAIL'}: ${String(verdict.detail).slice(0, 140)}`);
});
const failedList = resultList.filter((oneResult) => !oneResult.pass);
console.log(`runResume: ${resultList.length - failedList.length}/${resultList.length} passed, ${failedList.length} failed.`);
failedList.forEach((oneResult) => console.log(`  - ${oneResult.label}: ${String(oneResult.detail).slice(0, 200)}`));
process.exitCode = failedList.length ? 1 : 0;
