#!/usr/bin/env node
'use strict';

// embed-text-leg-live.test.js — EDUcoreDmeOntology finish, phase S3, change 2: the embedText leg on the graph
// dataModelExplorerSearch.ini points at. No embedding is bought: the "query" is one of the graph's own texts, handed to the leg
// by a stub embedder, so the text's described node must come back at the top with similarity 1.
//   (a) unfiltered (through the text index): the described node is returned with score 1 (to the index's quantization:
//       within SCORE_TOLERANCE), and the leg fills its node window
//   (b) with the node's standard as sourceList (the exact path): the node is returned with score 1, and every row is of
//       that standard
//   (c) the two paths score in one unit: every node both return has the same score in each, to SCORE_TOLERANCE (the text
//       index is quantized, vector.quantization.enabled true; the exact path reads the stored vectors: measured gap 7.7e-4)
//   (d) the node's standard as an excluded standard: no row of it comes back
//   (e) the text index the leg reads is the one vector index on :DmeEmbedText(textEmbedding), and the passport names it;
//       checkEmbedTextIndex (the leg's index check) hands the leg that same index
//
//   node cli/lib.d/data-model-explorer/test/embed-text-leg-live.test.js

const harness = require('./lib/liveGraphHarness')({ gateTitle: 'embedText leg, live' });
const { LEG_RUNNER_BY_NAME, checkEmbedTextIndex } = require('../lib/hybridRetrieval');

const { assert } = harness;
const LEG_WINDOW_SIZE = 100;
const SCORE_TOLERANCE = 2e-3;
const SESSION_DOUBLE_NOTE = 'the leg runs on a session whose run() goes through the harness, read-only';

const PROBE_TEXT_CYPHER = `
	MATCH (text:DmeEmbedText)-[:EMBEDS_TEXT_OF]->(node:ForgedNode)
	WHERE NOT node:StandardLayer
	WITH text, collect(node) AS nodeList WHERE size(nodeList) = 1
	WITH text, nodeList[0] AS node ORDER BY text.stableId SKIP 2000 LIMIT 1
	RETURN text.textEmbedding AS probeVector, node.stableId AS stableId, node._source AS standard`;
const TEXT_INDEX_CYPHER = "SHOW INDEXES YIELD name, type, labelsOrTypes, properties WHERE type = 'VECTOR' AND 'DmeEmbedText' IN labelsOrTypes AND 'textEmbedding' IN properties RETURN name";
const PASSPORT_INDEX_CYPHER = 'MATCH (p:GraphProvenance) RETURN p.vectorIndexNameList AS vectorIndexNameList';

// the leg wants a driver-like session; this one answers through the harness (rows come back as plain objects)
const harnessSession = {
	run: (cypherText, params) =>
		new Promise((resolve, reject) =>
			harness.runQuery(cypherText, params, (queryError, plainRowList) => (queryError ? reject(new Error(queryError)) : resolve({ records: plainRowList.map((oneRow) => ({ keys: Object.keys(oneRow), get: (fieldName) => oneRow[fieldName] })) })))),
};

const taskList = new harness.taskListPlus();
taskList.push((args, next) => harness.runQuery(TEXT_INDEX_CYPHER, {}, (err, rowList) => next(err, { ...args, textIndexNameList: (rowList || []).map((oneRow) => oneRow.name) })));
taskList.push((args, next) => harness.runQuery(PASSPORT_INDEX_CYPHER, {}, (err, rowList) => next(err, { ...args, passportIndexNameList: rowList[0].vectorIndexNameList })));
taskList.push((args, next) => checkEmbedTextIndex({ session: harnessSession, verbName: 'search' }, (err, checkVerdict) => next(err, { ...args, checkVerdict })));
taskList.push((args, next) => harness.runQuery(PROBE_TEXT_CYPHER, {}, (err, rowList) => next(err, { ...args, probe: rowList[0] })));
const legSpecificationOf = (args, overrideByName) => ({
	session: harnessSession,
	queryText: `live probe ${args.probe.stableId}`,
	embedder: { embed: (textList, callback) => callback('', [args.probe.probeVector]) },
	legWindowSize: LEG_WINDOW_SIZE,
	sourceList: null,
	excludedSourceList: [],
	embedTextIndexName: args.textIndexNameList[0],
	...overrideByName,
});
taskList.push((args, next) => LEG_RUNNER_BY_NAME.embedText(legSpecificationOf(args, {}), (legError, rowList) => next(legError, { ...args, indexRowList: rowList })));
taskList.push((args, next) => LEG_RUNNER_BY_NAME.embedText(legSpecificationOf(args, { sourceList: [args.probe.standard] }), (legError, rowList) => next(legError, { ...args, exactRowList: rowList })));
taskList.push((args, next) => LEG_RUNNER_BY_NAME.embedText(legSpecificationOf(args, { excludedSourceList: [args.probe.standard] }), (legError, rowList) => next(legError, { ...args, excludedRowList: rowList })));
taskList.push((args, next) => {
	const { probe, indexRowList, exactRowList, excludedRowList, textIndexNameList, passportIndexNameList } = args;
	console.log(`  probe: a text describing only ${probe.stableId} (${probe.standard}); ${SESSION_DOUBLE_NOTE}`);
	const indexProbeRow = indexRowList.find((oneRow) => oneRow.stableId === probe.stableId);
	const exactProbeRow = exactRowList.find((oneRow) => oneRow.stableId === probe.stableId);
	assert('(a) unfiltered: the described node comes back with score 1', Boolean(indexProbeRow) && Math.abs(indexProbeRow.legScore - 1) < SCORE_TOLERANCE, JSON.stringify(indexProbeRow));
	assert(`(a) unfiltered: the leg fills its node window of ${LEG_WINDOW_SIZE}`, indexRowList.length === LEG_WINDOW_SIZE, `${indexRowList.length} rows`);
	assert('(b) exact: the described node comes back with score 1', Boolean(exactProbeRow) && Math.abs(exactProbeRow.legScore - 1) < SCORE_TOLERANCE, JSON.stringify(exactProbeRow));
	assert('(b) exact: every row is of the named standard', exactRowList.length > 0 && exactRowList.every((oneRow) => oneRow.standard === probe.standard), `${exactRowList.length} rows; standards ${[...new Set(exactRowList.map((oneRow) => oneRow.standard))].join(', ')}`);
	const exactScoreByStableId = exactRowList.reduce((soFar, oneRow) => ({ ...soFar, [oneRow.stableId]: oneRow.legScore }), {});
	const sharedRowList = indexRowList.filter((oneRow) => exactScoreByStableId[oneRow.stableId] !== undefined);
	const disagreeingList = sharedRowList.filter((oneRow) => Math.abs(oneRow.legScore - exactScoreByStableId[oneRow.stableId]) > SCORE_TOLERANCE);
	const largestGap = sharedRowList.reduce((soFar, oneRow) => Math.max(soFar, Math.abs(oneRow.legScore - exactScoreByStableId[oneRow.stableId])), 0);
	console.log(`  measured: largest index-vs-exact score gap over ${sharedRowList.length} shared nodes = ${largestGap}`);
	assert('(c) the two paths score in one unit (every shared node, to SCORE_TOLERANCE)', sharedRowList.length > 0 && disagreeingList.length === 0, `${sharedRowList.length} shared; disagreeing ${JSON.stringify(disagreeingList.slice(0, 3))}`);
	assert('(d) an excluded standard returns no row', excludedRowList.length > 0 && excludedRowList.every((oneRow) => oneRow.standard !== probe.standard), `${excludedRowList.length} rows`);
	assert('(e) exactly one text index, and the passport names it', textIndexNameList.length === 1 && passportIndexNameList.includes(textIndexNameList[0]), `${JSON.stringify(textIndexNameList)} / ${JSON.stringify(passportIndexNameList)}`);
	assert('(e) checkEmbedTextIndex hands the leg that index', args.checkVerdict.embedTextIndexName === textIndexNameList[0], JSON.stringify(args.checkVerdict).slice(0, 300));
	next('', args);
});
harness.pipeRunner(taskList.getList(), {}, (pipeError) => harness.finish(pipeError));
