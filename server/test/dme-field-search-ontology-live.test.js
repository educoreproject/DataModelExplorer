#!/usr/bin/env node
'use strict';

// dme-field-search-ontology-live.test.js — EDUcoreDmeOntology finish S3, the fifth callers (ruling 303fc8d7). The Spec
// Viewer's free-text field search (GET /api/dme-field-search) leaves an ontology standard's terms out unless its target names
// one. LIVE on the bench golden graph, READ session, the endpoint run in process; the plain twin is the same module without
// its ontology line, and ontologyLeakLiveHarness.compareScopedRowList is the judgment (on a graph without an ontology card:
// byte-identical to the plain answer). The lexical path runs with no embedding key; the semantic path with the query vector
// stubbed to a node's own embedding (edc:Assertion's when the graph holds it), so no vendor call is made.
//
//   node server/test/dme-field-search-ontology-live.test.js [pathToEndpointModuleUnderTest]

const path = require('path');
const { pipeRunner, taskListPlus } = new (require('qtools-asynchronous-pipe-plus'))();
const { SERVER_DIRECTORY_PATH, connectLiveGraph, runEndpointOnce, compareScopedRowList } = require('./lib/ontologyLeakLiveHarness');

const REAL_MODULE_PATH = path.join(SERVER_DIRECTORY_PATH, 'endpoints-dot-d/qtDotLib.d/dme-field-search.js');
const MODULE_UNDER_TEST_PATH = process.argv[2] ? path.resolve(process.argv[2]) : REAL_MODULE_PATH;
const VOYAGE_REQUEST_PATH = '../../data-model/lib/voyage-query-embed';
const ONTOLOGY_LINE_TEXT = "\n\t\t  AND ($target <> '' OR ${notOntologyNodeInStatementTextFor('n')})";
const QUERY_VECTOR_CYPHER = "OPTIONAL MATCH (ontologyTerm:ForgedNode {stableId: 'edc:Assertion'}) OPTIONAL MATCH (cedsClass:ForgedNode {_source: 'CEDS', role: 'DmeClass'}) WHERE cedsClass.embedding IS NOT NULL WITH ontologyTerm, cedsClass ORDER BY cedsClass.stableId LIMIT 1 RETURN coalesce(ontologyTerm.embedding, cedsClass.embedding) AS queryVector";

let passed = 0;
let failed = 0;
const assert = (testName, condition) => {
	if (condition) { passed++; console.log(`  PASS: ${testName}`); return; }
	failed++;
	console.log(`  FAIL: ${testName}`);
};
const voyageStubFor = (queryVector) => ({ resolveVoyageApiKey: () => (queryVector ? 'stubbedKeyNoVendorCall' : ''), embedQueryText: (queryText, embedOptions, callback) => callback('', queryVector) });

const CASE_LIST = [
	{ caseName: 'lexical "assertion", no target', queryObject: { q: 'assertion', limit: '60' }, semantic: false },
	{ caseName: 'lexical "meaning", no target, values too', queryObject: { q: 'meaning', limit: '60', kinds: 'property,class,value' }, semantic: false },
	{ caseName: 'semantic "assertion", no target', queryObject: { q: 'assertion', limit: '25' }, semantic: true },
];

connectLiveGraph((connectError, liveGraph) => {
	if (connectError) { console.error(connectError); process.exit(1); }
	const { goldenContainerName, neo4jDb, ontologySourceList } = liveGraph;
	console.log(`\n=== S3 fifth callers: dme-field-search leaves the ontology out (${goldenContainerName}; ontology cards: ${ontologySourceList.join(', ') || 'none'}) ===\n`);
	const taskList = new taskListPlus();
	taskList.push((args, next) => neo4jDb.runQuery(QUERY_VECTOR_CYPHER, {}, (err, rowList) => next(err, { ...args, queryVector: rowList && rowList[0].queryVector })));
	const runPair = (queryObject, queryVector, callback) => {
		const stubByRequestPath = { [VOYAGE_REQUEST_PATH]: voyageStubFor(queryVector) };
		runEndpointOnce({ modulePath: REAL_MODULE_PATH, mutationList: [{ find: ONTOLOGY_LINE_TEXT, replace: '' }], stubByRequestPath, neo4jDb, queryObject }, (plainError, plainRowList) => {
			if (plainError) { callback(plainError); return; }
			runEndpointOnce({ modulePath: MODULE_UNDER_TEST_PATH, stubByRequestPath, neo4jDb, queryObject }, (scopedError, scopedRowList) => callback(scopedError, { plainRowList, scopedRowList }));
		});
	};
	CASE_LIST.forEach(({ caseName, queryObject, semantic }) => taskList.push((args, next) => runPair(queryObject, semantic ? args.queryVector : null, (err, answerPair) => {
		if (err) { next(err, args); return; }
		compareScopedRowList({ caseName, plainRowList: answerPair.plainRowList, scopedRowList: answerPair.scopedRowList, ontologySourceList, assert, rankFieldName: 'score' });
		next('', args);
	})));
	// a search whose target names the ontology searches it as before
	taskList.push((args, next) => runPair({ q: 'assertion', limit: '60', target: 'EDUcoreDmeOntology' }, null, (err, answerPair) => {
		if (err) { next(err, args); return; }
		assert(`target EDUcoreDmeOntology: the answer is the plain one (${answerPair.plainRowList.length} rows)`, JSON.stringify(answerPair.scopedRowList) === JSON.stringify(answerPair.plainRowList));
		next('', args);
	}));
	pipeRunner(taskList.getList(), {}, (err) => {
		neo4jDb.close();
		if (err) { console.error(`ERROR: ${err}`); failed++; }
		console.log(`\n=== S3 dme-field-search — Results: ${passed} passed, ${failed} failed ===\n`);
		process.exit(failed > 0 ? 1 : 0);
	});
});
