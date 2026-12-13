#!/usr/bin/env node
'use strict';

// hybrid-retrieval-ontology-scope.test.js — EDUcoreDmeOntology finish, phase S2 (c), 2026-12-12: the search legs take the
// caller's ontology scope as excludedSourceList. Hermetic: a stub session records the leg text it is asked to run.
//   (a) excludedSourceList [] runs the EXACT KEYWORD_LEG_CYPHER and VECTOR_LEG_CYPHER text (a graph with no ontology is untouched)
//   (b) excludedSourceList ['EDUcoreDmeOntology'] writes NOT node._source IN ['EDUcoreDmeOntology'] into both legs, right after
//       their sourceList test
//   (c) a specification without excludedSourceList is refused by name, before any leg runs
// Each conjunct is proven able to fail by a twin (lib/hybridRetrieval.js compiled in memory with one mutation).
//
//   node cli/lib.d/data-model-explorer/test/hybrid-retrieval-ontology-scope.test.js

const path = require('path');
const { loadWithMutations } = require('./lib/moduleTwin');

const modulePath = path.join(__dirname, '..', 'lib', 'hybridRetrieval.js');
const realModule = require(modulePath);

const stubEmbedder = { embed: (textList, callback) => callback('', [[0.1, 0.2]]) };
const recordingSessionOf = (queryLog) => ({
	run: (cypherText) => {
		queryLog.push(cypherText);
		return Promise.resolve({ records: [{ keys: ['rowList'], get: () => [] }] });
	},
});
// a query text unique to this test, so the module's query-embedding cache cannot answer from another run
const specificationOf = (queryLog, overrideByName) => ({ session: recordingSessionOf(queryLog), queryText: 'ontology scope test text', embedder: stubEmbedder, searchMode: 'hybrid', legWindowSize: 10, sourceList: null, vectorIndexName: 'stubVectorIndex', fulltextIndexName: 'stubFulltextIndex', ...overrideByName });
const legTextPairOf = (scopeModule, queryLog) => ({ keywordText: queryLog.find((cypherText) => cypherText.includes('fulltext.queryNodes')), vectorText: queryLog.find((cypherText) => cypherText.includes('vector.queryNodes')) });
const EXCLUDED_TEXT = "($sourceList IS NULL OR node._source IN $sourceList) AND NOT node._source IN ['EDUcoreDmeOntology']";

const conjunctList = [
	['a_anEmptyScopeRunsTheExactLegText', (scopeModule, done) => {
		const queryLog = [];
		scopeModule.runSearchLegs(specificationOf(queryLog, { excludedSourceList: [] }), (legError) => {
			const { keywordText, vectorText } = legTextPairOf(scopeModule, queryLog);
			done(!legError && keywordText === realModule.KEYWORD_LEG_CYPHER && vectorText === realModule.VECTOR_LEG_CYPHER, legError || JSON.stringify(queryLog).slice(0, 300));
		});
	}],
	['b_anOntologyIsWrittenOutOfBothLegs', (scopeModule, done) => {
		const queryLog = [];
		scopeModule.runSearchLegs(specificationOf(queryLog, { excludedSourceList: ['EDUcoreDmeOntology'] }), (legError) => {
			const { keywordText, vectorText } = legTextPairOf(scopeModule, queryLog);
			done(!legError && Boolean(keywordText) && Boolean(vectorText) && keywordText.includes(EXCLUDED_TEXT) && vectorText.includes(EXCLUDED_TEXT), legError || JSON.stringify(queryLog).slice(0, 300));
		});
	}],
	['c_aMissingScopeIsRefusedByName', (scopeModule, done) => {
		const queryLog = [];
		scopeModule.runSearchLegs(specificationOf(queryLog, {}), (legError) => {
			done(typeof legError === 'string' && legError.includes('excludedSourceList must be an array') && queryLog.length === 0, `${legError} / ${queryLog.length} queries run`);
		});
	}],
];

const TWIN_LIST = [
	{ twinName: 'scopeNotWritten', mutationList: [{ find: "${SOURCE_LIST_ANCHOR_TEXT}${andNotOntologyNodeTextFor('node', excludedSourceList)}", replace: '${SOURCE_LIST_ANCHOR_TEXT}' }], expectedRedList: ['b_anOntologyIsWrittenOutOfBothLegs'] },
	{ twinName: 'keywordLegUnscoped', mutationList: [{ find: 'runCypherQuery(session, legCypherFor(KEYWORD_LEG_CYPHER, excludedSourceList), {', replace: 'runCypherQuery(session, KEYWORD_LEG_CYPHER, {' }], expectedRedList: ['b_anOntologyIsWrittenOutOfBothLegs'] },
	{ twinName: 'missingScopeAccepted', mutationList: [{ find: 'if (!Array.isArray(searchSpecification.excludedSourceList)) {', replace: 'if (false) {' }], expectedRedList: ['c_aMissingScopeIsRefusedByName'] },
];

let passedCount = 0;
let failedCount = 0;
const report = (testName, pass, detailText) => {
	if (pass) { passedCount++; console.log(`  PASS: ${testName}`); return; }
	failedCount++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

const runConjuncts = (scopeModule, callback) => {
	const outcomeByName = {};
	const runFrom = (conjunctIndex) => {
		if (conjunctIndex === conjunctList.length) {
			callback(outcomeByName);
			return;
		}
		const [conjunctName, conjunct] = conjunctList[conjunctIndex];
		// a twin may crash where the real module refuses (ontologyScope throws on a missing list): a crash is that conjunct's red
		let thrownError = null;
		try {
			conjunct(scopeModule, (pass, detail) => {
				outcomeByName[conjunctName] = { pass, detail };
				runFrom(conjunctIndex + 1);
			});
		} catch (conjunctError) {
			thrownError = conjunctError;
		}
		if (thrownError) {
			outcomeByName[conjunctName] = { pass: false, detail: `threw: ${thrownError.message}` };
			runFrom(conjunctIndex + 1);
		}
	};
	runFrom(0);
};

console.log('=== hybrid-retrieval-ontology-scope: the search legs leave the caller\'s ontology scope out, and only then ===');
runConjuncts(realModule, (realOutcomeByName) => {
	Object.keys(realOutcomeByName).forEach((conjunctName) => report(conjunctName, realOutcomeByName[conjunctName].pass, realOutcomeByName[conjunctName].detail));
	const runTwinFrom = (twinIndex) => {
		if (twinIndex === TWIN_LIST.length) {
			console.log(`=== hybrid-retrieval-ontology-scope — Results: ${passedCount} passed, ${failedCount} failed ===`);
			process.exit(failedCount === 0 ? 0 : 1);
			return;
		}
		const { twinName, mutationList, expectedRedList } = TWIN_LIST[twinIndex];
		runConjuncts(loadWithMutations({ modulePath, mutationList }), (twinOutcomeByName) => {
			const redList = Object.keys(twinOutcomeByName).filter((conjunctName) => !twinOutcomeByName[conjunctName].pass);
			report(`twin ${twinName} turns exactly ${expectedRedList.join(', ')} RED`, JSON.stringify(redList) === JSON.stringify(expectedRedList), `red: ${JSON.stringify(redList)}`);
			runTwinFrom(twinIndex + 1);
		});
	};
	runTwinFrom(0);
});
