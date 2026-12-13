#!/usr/bin/env node
'use strict';

// dme-semantic-search-ontology-live.test.js — EDUcoreDmeOntology finish S3, the fifth callers (ruling 303fc8d7). The Spec
// Viewer's "similar elements" search (GET /api/dme-semantic-search), anchored on one element, offers no ontology term as a
// candidate unless its target names an ontology standard. LIVE on the bench golden graph, READ session, the endpoint run in
// process beside its plain twin (the ontology line removed); ontologyLeakLiveHarness.compareScopedRowList is the judgment (on
// a graph without an ontology card: byte-identical to the plain answer). The anchors are data elements both graphs hold:
// MedBiquitous JudgementType (the data class nearest edc:Judgment, measured), and the first embedded CEDS class.
//
//   node server/test/dme-semantic-search-ontology-live.test.js [pathToEndpointModuleUnderTest]

const path = require('path');
const { pipeRunner, taskListPlus } = new (require('qtools-asynchronous-pipe-plus'))();
const { SERVER_DIRECTORY_PATH, connectLiveGraph, runEndpointOnce, compareScopedRowList } = require('./lib/ontologyLeakLiveHarness');

const REAL_MODULE_PATH = path.join(SERVER_DIRECTORY_PATH, 'endpoints-dot-d/qtDotLib.d/dme-semantic-search.js');
const MODULE_UNDER_TEST_PATH = process.argv[2] ? path.resolve(process.argv[2]) : REAL_MODULE_PATH;
const ONTOLOGY_LINE_TEXT = "\n\t\t  AND ($target <> '' OR ${notOntologyNodeInStatementTextFor('n')})";
const ANCHOR_CYPHER = `
	OPTIONAL MATCH (medbiqAnchor:ForgedNode {_source: 'MedBiquitous', path: 'JudgementType'}) WHERE medbiqAnchor.embedding IS NOT NULL
	WITH medbiqAnchor LIMIT 1
	OPTIONAL MATCH (cedsAnchor:ForgedNode {_source: 'CEDS', role: 'DmeClass'}) WHERE cedsAnchor.embedding IS NOT NULL AND cedsAnchor.path IS NOT NULL
	WITH medbiqAnchor, cedsAnchor ORDER BY cedsAnchor.stableId LIMIT 1
	RETURN medbiqAnchor.path AS medbiqAnchorPath, cedsAnchor.path AS cedsAnchorPath`;

let passed = 0;
let failed = 0;
const assert = (testName, condition) => {
	if (condition) { passed++; console.log(`  PASS: ${testName}`); return; }
	failed++;
	console.log(`  FAIL: ${testName}`);
};

connectLiveGraph((connectError, liveGraph) => {
	if (connectError) { console.error(connectError); process.exit(1); }
	const { goldenContainerName, neo4jDb, ontologySourceList } = liveGraph;
	console.log(`\n=== S3 fifth callers: dme-semantic-search offers no ontology candidate (${goldenContainerName}; ontology cards: ${ontologySourceList.join(', ') || 'none'}) ===\n`);
	const runPair = (queryObject, callback) => runEndpointOnce({ modulePath: REAL_MODULE_PATH, mutationList: [{ find: ONTOLOGY_LINE_TEXT, replace: '' }], neo4jDb, queryObject }, (plainError, plainRowList) => {
		if (plainError) { callback(plainError); return; }
		runEndpointOnce({ modulePath: MODULE_UNDER_TEST_PATH, neo4jDb, queryObject }, (scopedError, scopedRowList) => callback(scopedError, { plainRowList, scopedRowList }));
	});
	const taskList = new taskListPlus();
	taskList.push((args, next) => neo4jDb.runQuery(ANCHOR_CYPHER, {}, (err, rowList) => {
		if (err || !rowList[0].medbiqAnchorPath || !rowList[0].cedsAnchorPath) { next(err || `an anchor is missing on this graph: ${JSON.stringify(rowList)}`, args); return; }
		next('', { ...args, anchorRow: rowList[0] });
	}));
	const caseListFor = (anchorRow) => [
		{ caseName: 'MedBiquitous JudgementType anchor, nearest 25, no target', queryObject: { source: 'MedBiquitous', path: anchorRow.medbiqAnchorPath, limit: '25' } },
		{ caseName: 'CEDS class anchor, names holding "assertion", no target', queryObject: { source: 'CEDS', path: anchorRow.cedsAnchorPath, q: 'assertion', limit: '60' } },
		{ caseName: 'CEDS class anchor, names holding "meaning", values too', queryObject: { source: 'CEDS', path: anchorRow.cedsAnchorPath, q: 'meaning', limit: '60', kinds: 'property,class,value' } },
	];
	taskList.push((args, next) => {
		const caseTaskList = new taskListPlus();
		caseListFor(args.anchorRow).forEach(({ caseName, queryObject }) => caseTaskList.push((caseArgs, caseNext) => runPair(queryObject, (err, answerPair) => {
			if (err) { caseNext(err, caseArgs); return; }
			compareScopedRowList({ caseName, plainRowList: answerPair.plainRowList, scopedRowList: answerPair.scopedRowList, ontologySourceList, assert, rankFieldName: 'score' });
			caseNext('', caseArgs);
		})));
		caseTaskList.push((caseArgs, caseNext) => runPair({ source: 'CEDS', path: args.anchorRow.cedsAnchorPath, q: 'assertion', limit: '60', target: 'EDUcoreDmeOntology' }, (err, answerPair) => {
			if (err) { caseNext(err, caseArgs); return; }
			assert(`target EDUcoreDmeOntology: the answer is the plain one (${answerPair.plainRowList.length} rows)`, JSON.stringify(answerPair.scopedRowList) === JSON.stringify(answerPair.plainRowList));
			caseNext('', caseArgs);
		}));
		pipeRunner(caseTaskList.getList(), {}, (err) => next(err, args));
	});
	pipeRunner(taskList.getList(), {}, (err) => {
		neo4jDb.close();
		if (err) { console.error(`ERROR: ${err}`); failed++; }
		console.log(`\n=== S3 dme-semantic-search — Results: ${passed} passed, ${failed} failed ===\n`);
		process.exit(failed > 0 ? 1 : 0);
	});
});
