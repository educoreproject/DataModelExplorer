#!/usr/bin/env node
'use strict';

// search-mode-text-leg-contract.test.js — EDUcoreDmeOntology finish, phase S3, change 2, step three (the payload contract):
// the embedText leg is reachable by naming it in searchMode, and a search that does not name it answers as before. Hermetic.
//   (a) hybrid, keyword and vector name the legs they always did; hybridWithText names keyword, vector, embedText; embedText
//       names embedText alone
//   (b) every leg a mode names has a runner, an index check and a query-embedding row (the leg interface is complete)
//   (c) provider.json's searchMode enum, for dme_search and graphRetriever, is the registry's mode list, in order
//   (d) the score units a keyword+vector search carries are SEARCH_SCORE_UNIT_BY_FIELD itself; a search that ran embedText
//       carries embedTextRank and embedTextScore too, and foundByLegList names embedText
//   (e) the legs that need the query embedder: hybrid vector; keyword none; hybridWithText vector and embedText; embedText
//       embedText
// Each conjunct is proven able to fail by a twin (lib/toolPayloadContract.js compiled in memory with one mutation).
//
//   node cli/lib.d/data-model-explorer/test/search-mode-text-leg-contract.test.js

const fs = require('fs');
const path = require('path');
const { loadWithMutations } = require('./lib/moduleTwin');
const { LEG_RUNNER_BY_NAME, INDEX_CHECK_BY_LEG } = require('../lib/hybridRetrieval');

const modulePath = path.join(__dirname, '..', 'lib', 'toolPayloadContract.js');
const realModule = require(modulePath);
const providerToolList = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'provider.json'), 'utf8')).tools;
const searchModeEnumOf = (toolNamePattern) => {
	const tool = providerToolList.map((oneTool) => oneTool.definition).find((oneDefinition) => toolNamePattern.test(oneDefinition.name));
	const inputSchema = tool && (tool.input_schema || tool.inputSchema);
	return inputSchema ? JSON.stringify(inputSchema.properties.searchMode.enum) : 'no such tool';
};

const conjunctList = [
	['a_theModesNameTheirLegs', (contractModule) => {
		const legListJson = JSON.stringify(contractModule.SEARCH_MODE_LEG_LIST_BY_NAME);
		return { pass: legListJson === JSON.stringify({ hybrid: ['keyword', 'vector'], keyword: ['keyword'], vector: ['vector'], hybridWithText: ['keyword', 'vector', 'embedText'], embedText: ['embedText'] }), detail: legListJson };
	}],
	['b_everyNamedLegIsComplete', (contractModule) => {
		const legNameList = [...new Set(Object.values(contractModule.SEARCH_MODE_LEG_LIST_BY_NAME).flat())];
		const incompleteList = legNameList.filter((legName) => !LEG_RUNNER_BY_NAME[legName] || !INDEX_CHECK_BY_LEG[legName] || typeof (contractModule.SEARCH_LEG_NEEDS_QUERY_EMBEDDING_BY_NAME || {})[legName] !== 'boolean');
		return { pass: legNameList.length === 3 && incompleteList.length === 0, detail: `legs ${legNameList.join(', ')}; incomplete ${incompleteList.join(', ')}` };
	}],
	['c_theProviderEnumIsTheRegistry', (contractModule) => {
		const registryJson = JSON.stringify(Object.keys(contractModule.SEARCH_MODE_LEG_LIST_BY_NAME));
		const searchEnumJson = searchModeEnumOf(/^dme_search$/);
		const retrieverEnumJson = searchModeEnumOf(/graph_?retriever/i);
		return { pass: searchEnumJson === registryJson && retrieverEnumJson === registryJson, detail: `registry ${registryJson}; dme_search ${searchEnumJson}; graphRetriever ${retrieverEnumJson}` };
	}],
	['d_scoreUnitsGrowOnlyWhenTheLegRan', (contractModule) => {
		const twoLegUnits = contractModule.searchScoreUnitByFieldFor(['keyword', 'vector']);
		const threeLegUnits = contractModule.searchScoreUnitByFieldFor(['keyword', 'vector', 'embedText']);
		return { pass: twoLegUnits === contractModule.SEARCH_SCORE_UNIT_BY_FIELD && Boolean(threeLegUnits.embedTextRank) && Boolean(threeLegUnits.embedTextScore) && /embedText/.test(threeLegUnits.foundByLegList) && threeLegUnits.keywordRank === twoLegUnits.keywordRank, detail: `${Object.keys(twoLegUnits).join(',')} | ${Object.keys(threeLegUnits).join(',')}` };
	}],
	['e_theEmbeddingLegsAreNamed', (contractModule) => {
		const embeddingLegJson = JSON.stringify(Object.keys(contractModule.SEARCH_MODE_LEG_LIST_BY_NAME).map((modeName) => [modeName, contractModule.queryEmbeddingLegListFor(contractModule.SEARCH_MODE_LEG_LIST_BY_NAME[modeName])]));
		return { pass: embeddingLegJson === JSON.stringify([['hybrid', ['vector']], ['keyword', []], ['vector', ['vector']], ['hybridWithText', ['vector', 'embedText']], ['embedText', ['embedText']]]), detail: embeddingLegJson };
	}],
];

const TWIN_LIST = [
	{ twinName: 'hybridWithTextAbsent', mutationList: [{ find: "	hybridWithText: Object.freeze(['keyword', 'vector', 'embedText']),\n", replace: '' }], expectedRedList: ['a_theModesNameTheirLegs', 'c_theProviderEnumIsTheRegistry', 'e_theEmbeddingLegsAreNamed'] },
	{ twinName: 'embedTextNeedsNoEmbedder', mutationList: [{ find: '{ keyword: false, vector: true, embedText: true }', replace: '{ keyword: false, vector: true, embedText: false }' }], expectedRedList: ['e_theEmbeddingLegsAreNamed'] },
	{ twinName: 'embedTextUnitsAlwaysCarried', mutationList: [{ find: "(legNameList.includes('embedText') ? Object.freeze(", replace: "(true ? Object.freeze(" }], expectedRedList: ['d_scoreUnitsGrowOnlyWhenTheLegRan'] },
	{ twinName: 'embedTextNeedsRowAbsent', mutationList: [{ find: '{ keyword: false, vector: true, embedText: true }', replace: '{ keyword: false, vector: true }' }], expectedRedList: ['b_everyNamedLegIsComplete', 'e_theEmbeddingLegsAreNamed'] },
];

let passedCount = 0;
let failedCount = 0;
const report = (testName, pass, detailText) => {
	if (pass) { passedCount++; console.log(`  PASS: ${testName}`); return; }
	failedCount++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};
const outcomeByNameOf = (contractModule) => conjunctList.reduce((soFar, [conjunctName, conjunct]) => ({ ...soFar, [conjunctName]: conjunct(contractModule) }), {});

console.log('=== search-mode-text-leg-contract: the embedText leg is named by searchMode, and only then changes a payload ===');
const realOutcomeByName = outcomeByNameOf(realModule);
Object.keys(realOutcomeByName).forEach((conjunctName) => report(conjunctName, realOutcomeByName[conjunctName].pass, realOutcomeByName[conjunctName].detail));
TWIN_LIST.forEach(({ twinName, mutationList, expectedRedList }) => {
	const twinOutcomeByName = outcomeByNameOf(loadWithMutations({ modulePath, mutationList }));
	const redList = Object.keys(twinOutcomeByName).filter((conjunctName) => !twinOutcomeByName[conjunctName].pass);
	report(`twin ${twinName} turns exactly ${expectedRedList.join(', ')} RED`, JSON.stringify(redList) === JSON.stringify(expectedRedList), `red: ${JSON.stringify(redList)}`);
});
console.log(`=== search-mode-text-leg-contract — Results: ${passedCount} passed, ${failedCount} failed ===`);
process.exit(failedCount === 0 ? 0 : 1);
