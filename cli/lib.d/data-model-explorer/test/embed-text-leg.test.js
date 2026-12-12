#!/usr/bin/env node
'use strict';

// embed-text-leg.test.js — EDUcoreDmeOntology finish, phase S3, change 2, step one (the leg query): the embedText leg ranks
// :DmeEmbedText texts and returns the ForgedNode each describes. Hermetic: a stub session records the text it is asked to run
// and answers with canned rows.
//   (a) unfiltered (sourceList null) it reads the text index, asking for EMBED_TEXT_WINDOW_FACTOR x the node window
//   (b) with a sourceList it runs the exact in-standard text, which reads no index
//   (c) the layer test, the sourceList test and the excluded standards all apply to the described node (node), in both texts
//   (d) a search running only keyword and vector fuses to EXACTLY the rows it fused to before this leg existed (same fields,
//       same order), so a default search's answer is byte-identical
//   (e) a search running the embedText leg carries embedTextRank and embedTextScore, and its rank counts in the tie-break
//   (f) the leg without an embedTextIndexName is refused by name, before anything is embedded or run
// Each conjunct is proven able to fail by a twin (lib/hybridRetrieval.js compiled in memory with one mutation).
//
//   node cli/lib.d/data-model-explorer/test/embed-text-leg.test.js

const path = require('path');
const { loadWithMutations } = require('./lib/moduleTwin');
const { EMBED_TEXT_WINDOW_FACTOR, SEARCH_RRF_CONSTANT } = require('../lib/toolPayloadContract');

const modulePath = path.join(__dirname, '..', 'lib', 'hybridRetrieval.js');
const realModule = require(modulePath);

const CANNED_ROW_LIST = [{ standard: 'EDUcoreDmeOntology', id: 'm1', stableId: 'edc:Meaning', role: 'DmeClass', labels: ['ForgedNode'], name: 'Meaning', description: 'd', legScore: 0.9 }];
const embedCountHolder = { count: 0 };
const stubEmbedder = { embed: (textList, callback) => { embedCountHolder.count++; callback('', [[0.1, 0.2]]); } };
const recordingSessionOf = (queryLog) => ({
	run: (cypherText, params) => {
		queryLog.push({ cypherText, params });
		return Promise.resolve({ records: [{ keys: ['rowList'], get: () => CANNED_ROW_LIST }] });
	},
});
const specificationOf = (queryLog, overrideByName) => ({ session: recordingSessionOf(queryLog), queryText: 'embed text leg test text', embedder: stubEmbedder, legWindowSize: 100, sourceList: null, excludedSourceList: [], embedTextIndexName: 'stub_embedText_vector', ...overrideByName });
const plainNumber = (candidate) => (candidate && typeof candidate.toNumber === 'function' ? candidate.toNumber() : candidate);
const DESCRIBED_NODE_FILTER_TEXT = "WHERE NOT node:`StandardLayer` AND ($sourceList IS NULL OR node._source IN $sourceList) AND NOT node._source IN ['EDUcoreDmeOntology']";

// (d) the rows a keyword + vector search fused to before the leg existed, written out by hand
const TWO_LEG_INPUT = {
	keyword: [{ stableId: 'b', name: 'B', legScore: 7 }, { stableId: 'a', name: 'A', legScore: 5 }],
	vector: [{ stableId: 'a', name: 'A', legScore: 0.8 }, { stableId: 'c', name: 'C', legScore: 0.7 }],
};
const TWO_LEG_EXPECTED_JSON = JSON.stringify([
	{ stableId: 'a', name: 'A', fusedScore: 1 / 62 + 1 / 61, foundByLegList: ['keyword', 'vector'], keywordRank: 2, keywordScore: 5, vectorRank: 1, vectorScore: 0.8 },
	{ stableId: 'b', name: 'B', fusedScore: 1 / 61, foundByLegList: ['keyword'], keywordRank: 1, keywordScore: 7, vectorRank: null, vectorScore: null },
	{ stableId: 'c', name: 'C', fusedScore: 1 / 62, foundByLegList: ['vector'], keywordRank: null, keywordScore: null, vectorRank: 2, vectorScore: 0.7 },
]);

const conjunctList = [
	['a_unfilteredReadsTheTextIndexWithTheWiderWindow', (retrievalModule, done) => {
		const queryLog = [];
		retrievalModule.LEG_RUNNER_BY_NAME.embedText(specificationOf(queryLog, {}), (legError, rowList) => {
			const ran = queryLog[0] || { cypherText: '', params: {} };
			done(!legError && ran.cypherText.includes('db.index.vector.queryNodes($embedTextIndexName, $textWindowSize, $embedding)') && plainNumber(ran.params.textWindowSize) === 100 * EMBED_TEXT_WINDOW_FACTOR && plainNumber(ran.params.legWindowSize) === 100 && EMBED_TEXT_WINDOW_FACTOR >= 2 && rowList === CANNED_ROW_LIST, legError || JSON.stringify({ text: ran.cypherText.slice(0, 160), textWindowSize: plainNumber(ran.params.textWindowSize) }));
		});
	}],
	['b_aSourceListRunsTheExactInStandardText', (retrievalModule, done) => {
		const queryLog = [];
		retrievalModule.LEG_RUNNER_BY_NAME.embedText(specificationOf(queryLog, { sourceList: ['EDUcoreDmeOntology'] }), (legError) => {
			const ran = queryLog[0] || { cypherText: '' };
			done(!legError && !ran.cypherText.includes('queryNodes') && ran.cypherText.includes('MATCH (text:DmeEmbedText)-[:EMBEDS_TEXT_OF]->(node)') && ran.cypherText.includes('vector.similarity.cosine(text.textEmbedding, $embedding)'), legError || ran.cypherText.slice(0, 200));
		});
	}],
	['c_everyFilterAppliesToTheDescribedNode', (retrievalModule, done) => {
		const indexLog = [];
		const exactLog = [];
		retrievalModule.LEG_RUNNER_BY_NAME.embedText(specificationOf(indexLog, { excludedSourceList: ['EDUcoreDmeOntology'] }), (indexError) =>
			retrievalModule.LEG_RUNNER_BY_NAME.embedText(specificationOf(exactLog, { sourceList: ['CEDS'], excludedSourceList: ['EDUcoreDmeOntology'] }), (exactError) => {
				const indexText = (indexLog[0] || {}).cypherText || '';
				const exactText = (exactLog[0] || {}).cypherText || '';
				done(!indexError && !exactError && indexText.includes(DESCRIBED_NODE_FILTER_TEXT) && exactText.includes(DESCRIBED_NODE_FILTER_TEXT), `${indexText.slice(0, 260)} || ${exactText.slice(0, 200)}`);
			}));
	}],
	['d_twoLegsFuseExactlyAsBefore', (retrievalModule, done) => {
		const fusedJson = JSON.stringify(retrievalModule.fuseRankedLegs({ legRowListByName: TWO_LEG_INPUT, rrfConstant: SEARCH_RRF_CONSTANT }));
		done(fusedJson === TWO_LEG_EXPECTED_JSON, fusedJson.slice(0, 400));
	}],
	['e_theEmbedTextLegIsCarriedAndCountsInTheTieBreak', (retrievalModule, done) => {
		// x and y tie on fusedScore (each found once at rank 2); y's rank 2 is in embedText, x's in keyword. With embedText
		// counted both best ranks are 2 and stableId decides (x first); with it ignored y has no rank and sorts by Infinity.
		const fusedRowList = retrievalModule.fuseRankedLegs({ legRowListByName: { keyword: [{ stableId: 'z', legScore: 9 }, { stableId: 'y2', legScore: 8 }], embedText: [{ stableId: 'w', legScore: 0.9 }, { stableId: 'x', legScore: 0.8 }] }, rrfConstant: SEARCH_RRF_CONSTANT });
		const xRow = fusedRowList.find((oneRow) => oneRow.stableId === 'x') || {};
		const orderText = fusedRowList.map((oneRow) => oneRow.stableId).join(',');
		done(xRow.embedTextRank === 2 && xRow.embedTextScore === 0.8 && xRow.keywordRank === null && xRow.vectorRank === null && orderText === 'w,z,x,y2', `${orderText} ${JSON.stringify(xRow)}`);
	}],
	['f_noIndexNameIsRefusedByName', (retrievalModule, done) => {
		const queryLog = [];
		const embedCountBefore = embedCountHolder.count;
		retrievalModule.LEG_RUNNER_BY_NAME.embedText(specificationOf(queryLog, { embedTextIndexName: undefined, queryText: 'a text no other conjunct embeds' }), (legError) => {
			done(typeof legError === 'string' && legError.includes('needs embedTextIndexName') && queryLog.length === 0 && embedCountHolder.count === embedCountBefore, `${legError} / ${queryLog.length} queries / ${embedCountHolder.count - embedCountBefore} embeds`);
		});
	}],
];

const TWIN_LIST = [
	{ twinName: 'windowNotWidened', mutationList: [{ find: 'textWindowSize: neo4j.int(legWindowSize * EMBED_TEXT_WINDOW_FACTOR)', replace: 'textWindowSize: neo4j.int(legWindowSize)' }], expectedRedList: ['a_unfilteredReadsTheTextIndexWithTheWiderWindow'] },
	{ twinName: 'alwaysThroughTheIndex', mutationList: [{ find: 'const legCypherText = Array.isArray(sourceList) ? EMBED_TEXT_LEG_EXACT_CYPHER : EMBED_TEXT_LEG_INDEX_CYPHER;', replace: 'const legCypherText = EMBED_TEXT_LEG_INDEX_CYPHER;' }], expectedRedList: ['b_aSourceListRunsTheExactInStandardText'] },
	{ twinName: 'scopeNotWrittenIntoTheLeg', mutationList: [{ find: 'runCypherQuery(session, legCypherFor(legCypherText, excludedSourceList), { embedTextIndexName', replace: 'runCypherQuery(session, legCypherText, { embedTextIndexName' }], expectedRedList: ['c_everyFilterAppliesToTheDescribedNode'] },
	{ twinName: 'everyLegAlwaysReported', mutationList: [{ find: "const reportedLegNameList = [...ALWAYS_REPORTED_LEG_NAME_LIST, ...Object.keys(legRowListByName).filter((legName) => !ALWAYS_REPORTED_LEG_NAME_LIST.includes(legName))];", replace: "const reportedLegNameList = ['embedText', ...ALWAYS_REPORTED_LEG_NAME_LIST];" }], expectedRedList: ['d_twoLegsFuseExactlyAsBefore'] },
	{ twinName: 'tieBreakIgnoresEmbedText', mutationList: [{ find: 'const bestLegRankOf = (fusedRow) => Math.min(...reportedLegNameList.map(', replace: 'const bestLegRankOf = (fusedRow) => Math.min(...ALWAYS_REPORTED_LEG_NAME_LIST.map(' }], expectedRedList: ['e_theEmbedTextLegIsCarriedAndCountsInTheTieBreak'] },
	{ twinName: 'missingIndexNameAccepted', mutationList: [{ find: '		if (!embedTextIndexName) {', replace: '		if (false) {' }], expectedRedList: ['f_noIndexNameIsRefusedByName'] },
];

let passedCount = 0;
let failedCount = 0;
const report = (testName, pass, detailText) => {
	if (pass) { passedCount++; console.log(`  PASS: ${testName}`); return; }
	failedCount++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

const runConjuncts = (retrievalModule, callback) => {
	const outcomeByName = {};
	const runFrom = (conjunctIndex) => {
		if (conjunctIndex === conjunctList.length) {
			callback(outcomeByName);
			return;
		}
		const [conjunctName, conjunct] = conjunctList[conjunctIndex];
		conjunct(retrievalModule, (pass, detail) => {
			outcomeByName[conjunctName] = { pass, detail };
			runFrom(conjunctIndex + 1);
		});
	};
	runFrom(0);
};

console.log('=== embed-text-leg: the third search leg ranks texts and returns the node each describes ===');
runConjuncts(realModule, (realOutcomeByName) => {
	Object.keys(realOutcomeByName).forEach((conjunctName) => report(conjunctName, realOutcomeByName[conjunctName].pass, realOutcomeByName[conjunctName].detail));
	const runTwinFrom = (twinIndex) => {
		if (twinIndex === TWIN_LIST.length) {
			console.log(`=== embed-text-leg — Results: ${passedCount} passed, ${failedCount} failed ===`);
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
