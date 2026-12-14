#!/usr/bin/env node
'use strict';

// ontology-search-mode-rule.test.js — EDUcoreDmeOntology finish, phase S3, change 2, step four (the default-for-ontology rule):
// the embedText leg joins a search by default only when the search names ontology standards and nothing else. Hermetic.
//   (a) hybrid naming only the ontology runs hybridWithText
//   (b) hybrid naming nothing, a data standard, or the ontology together with a data standard runs hybrid (unchanged)
//   (c) a mode the caller named otherwise runs as named, ontology or not (keyword, vector, hybridWithText, embedText)
//   (d) on a graph with no ontology standard every search runs its own mode
//   (e) the mapping is data: ontologyScopeRule.json maps hybrid to hybridWithText, and every mode it names is a real mode
// Each conjunct is proven able to fail by a twin (lib/ontologyScope.js compiled in memory with one mutation).
//
//   node cli/lib.d/data-model-explorer/test/ontology-search-mode-rule.test.js

const path = require('path');
const { loadWithMutations } = require('./lib/moduleTwin');
const { SEARCH_MODE_LEG_LIST_BY_NAME } = require('../lib/toolPayloadContract');
const ontologyScopeRule = require('../lib/ontologyScopeRule.json');

const modulePath = path.join(__dirname, '..', 'lib', 'ontologyScope.js');
const realModule = require(modulePath);
const ONTOLOGY_LIST = ['EDUcoreDmeOntology'];

const modeOf = (scopeModule, searchMode, namedSourceList, ontologySourceList = ONTOLOGY_LIST) => scopeModule.ontologySearchModeFor({ searchMode, namedSourceList, ontologySourceList });
const conjunctList = [
	['a_hybridNamingOnlyTheOntologyAddsTheTextLeg', (scopeModule) => {
		const runMode = modeOf(scopeModule, 'hybrid', ['EDUcoreDmeOntology']);
		return { pass: runMode === 'hybridWithText', detail: runMode };
	}],
	['b_everyOtherHybridIsUnchanged', (scopeModule) => {
		const runModeList = [modeOf(scopeModule, 'hybrid', null), modeOf(scopeModule, 'hybrid', ['CEDS']), modeOf(scopeModule, 'hybrid', ['EDUcoreDmeOntology', 'CEDS']), modeOf(scopeModule, 'hybrid', [])];
		return { pass: runModeList.every((runMode) => runMode === 'hybrid'), detail: runModeList.join(',') };
	}],
	['c_aNamedModeRunsAsNamed', (scopeModule) => {
		const runModeList = ['keyword', 'vector', 'hybridWithText', 'embedText'].map((searchMode) => modeOf(scopeModule, searchMode, ['EDUcoreDmeOntology']));
		return { pass: JSON.stringify(runModeList) === JSON.stringify(['keyword', 'vector', 'hybridWithText', 'embedText']), detail: runModeList.join(',') };
	}],
	['d_noOntologyNoChange', (scopeModule) => {
		const runModeList = [modeOf(scopeModule, 'hybrid', ['CEDS'], []), modeOf(scopeModule, 'hybrid', null, [])];
		return { pass: runModeList.every((runMode) => runMode === 'hybrid'), detail: runModeList.join(',') };
	}],
	['e_theMappingIsDataAndNamesRealModes', () => {
		const mappingByMode = ontologyScopeRule.searchModeWhenOntologyNamedByMode || {};
		const modeNameList = [...Object.keys(mappingByMode), ...Object.values(mappingByMode)];
		return { pass: JSON.stringify(mappingByMode) === '{"hybrid":"hybridWithText"}' && modeNameList.every((modeName) => Boolean(SEARCH_MODE_LEG_LIST_BY_NAME[modeName])), detail: JSON.stringify(mappingByMode) };
	}],
];

const TWIN_LIST = [
	{ twinName: 'ruleNeverFires', mutationList: [{ find: 'return namesOnlyOntology && Object.prototype', replace: 'return false && Object.prototype' }], expectedRedList: ['a_hybridNamingOnlyTheOntologyAddsTheTextLeg'] },
	{ twinName: 'anyOntologyNamedIsEnough', mutationList: [{ find: 'namedSourceList.every((sourceName) => ontologySourceList.includes(sourceName))', replace: 'namedSourceList.some((sourceName) => ontologySourceList.includes(sourceName))' }], expectedRedList: ['b_everyOtherHybridIsUnchanged'] },
	{ twinName: 'everyModeUpgraded', mutationList: [{ find: "&& Object.prototype.hasOwnProperty.call(SEARCH_MODE_WHEN_ONTOLOGY_NAMED_BY_MODE, searchMode) ? SEARCH_MODE_WHEN_ONTOLOGY_NAMED_BY_MODE[searchMode] : searchMode;", replace: "? 'hybridWithText' : searchMode;" }], expectedRedList: ['c_aNamedModeRunsAsNamed'] },
	{ twinName: 'unfilteredUpgraded', mutationList: [{ find: 'const namesOnlyOntology = Array.isArray(namedSourceList) && namedSourceList.length > 0 && namedSourceList.every(', replace: 'const namesOnlyOntology = !Array.isArray(namedSourceList) || namedSourceList.every(' }], expectedRedList: ['b_everyOtherHybridIsUnchanged', 'd_noOntologyNoChange'] },
];

let passedCount = 0;
let failedCount = 0;
const report = (testName, pass, detailText) => {
	if (pass) { passedCount++; console.log(`  PASS: ${testName}`); return; }
	failedCount++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};
const outcomeByNameOf = (scopeModule) => conjunctList.reduce((soFar, [conjunctName, conjunct]) => ({ ...soFar, [conjunctName]: conjunct(scopeModule) }), {});

console.log('=== ontology-search-mode-rule: the embedText leg joins by default only a search naming only ontology standards ===');
const realOutcomeByName = outcomeByNameOf(realModule);
Object.keys(realOutcomeByName).forEach((conjunctName) => report(conjunctName, realOutcomeByName[conjunctName].pass, realOutcomeByName[conjunctName].detail));
TWIN_LIST.forEach(({ twinName, mutationList, expectedRedList }) => {
	const twinOutcomeByName = outcomeByNameOf(loadWithMutations({ modulePath, mutationList }));
	const redList = Object.keys(twinOutcomeByName).filter((conjunctName) => !twinOutcomeByName[conjunctName].pass);
	report(`twin ${twinName} turns exactly ${expectedRedList.join(', ')} RED`, JSON.stringify(redList) === JSON.stringify(expectedRedList), `red: ${JSON.stringify(redList)}`);
});
console.log(`=== ontology-search-mode-rule — Results: ${passedCount} passed, ${failedCount} failed ===`);
process.exit(failedCount === 0 ? 0 : 1);
