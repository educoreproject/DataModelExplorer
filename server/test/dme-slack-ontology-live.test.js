#!/usr/bin/env node
'use strict';

// dme-slack-ontology-live.test.js — EDUcoreDmeOntology finish S3, the fifth callers (ruling 303fc8d7). Slack's /dme lookup
// (mapper dme-slack, elementSearch and its count) never offers an ontology standard's term: /dme cannot name a standard, so the
// ontology is always left out. LIVE on the bench golden graph, READ session: the mapper's own statements run beside its
// plain twin's (the two ontology lines removed). The rows are judged by ontologyLeakLiveHarness.compareScopedRowList; the
// count must drop by exactly the ontology's matches (measured by this test's own Cypher). On a graph without an ontology card
// both are byte-identical to the plain ones.
//
//   node server/test/dme-slack-ontology-live.test.js [pathToMapperUnderTest]

const path = require('path');
const { pipeRunner, taskListPlus } = new (require('qtools-asynchronous-pipe-plus'))();
const { loadWithStubs } = require('./lib/moduleWithStubs');
const { SERVER_DIRECTORY_PATH, connectLiveGraph, compareScopedRowList } = require('./lib/ontologyLeakLiveHarness');
const { SLACK_CARDABLE_ROLE_LIST } = require('../../cli/lib.d/data-model-explorer/lib/toolPayloadContract');

const REAL_MODULE_PATH = path.join(SERVER_DIRECTORY_PATH, 'data-model/data-mapping/mappers/dme-slack.js');
const MODULE_UNDER_TEST_PATH = process.argv[2] ? path.resolve(process.argv[2]) : REAL_MODULE_PATH;
const ONTOLOGY_LINE_MUTATION_LIST = [
	{ find: "\n\t\t\t\t\t\tWITH n, needle WHERE ${notOntologyNodeInStatementTextFor('n')}", replace: '' },
	{ find: "\n\t\t\t\t\t\tWITH n WHERE ${notOntologyNodeInStatementTextFor('n')}", replace: '' },
];
const ONTOLOGY_MATCH_COUNT_CYPHER = "MATCH (card:StandardDefinition {standardKind: 'ontology'}) MATCH (n:ForgedNode {_source: card.sourceKey}) WHERE replace(toLower(n.name), ' ', '') CONTAINS replace(toLower($term), ' ', '') AND n.role IN $cardableRoleList RETURN count(n) AS ontologyMatchCount";
const TERM_LIST = ['meaning', 'assertion', 'judgment', 'relation'];

let passed = 0;
let failed = 0;
const assert = (testName, condition) => {
	if (condition) { passed++; console.log(`  PASS: ${testName}`); return; }
	failed++;
	console.log(`  FAIL: ${testName}`);
};
const mapperOf = (modulePath, mutationList) => loadWithStubs({ modulePath, mutationList })({ baseMappingProcess: () => {}, safeSql: (sqlText) => sqlText });

connectLiveGraph((connectError, liveGraph) => {
	if (connectError) { console.error(connectError); process.exit(1); }
	const { goldenContainerName, neo4jDb, ontologySourceList } = liveGraph;
	console.log(`\n=== S3 fifth callers: Slack /dme offers no ontology term (${goldenContainerName}; ontology cards: ${ontologySourceList.join(', ') || 'none'}) ===\n`);
	const plainMapper = mapperOf(REAL_MODULE_PATH, ONTOLOGY_LINE_MUTATION_LIST);
	const scopedMapper = mapperOf(MODULE_UNDER_TEST_PATH, []);
	const runStatement = (mapper, queryName, term, callback) => {
		const queryBundle = mapper.getCypher(queryName, { term });
		neo4jDb.runQuery(queryBundle.cypher, queryBundle.params, callback);
	};
	const taskList = new taskListPlus();
	TERM_LIST.forEach((term) => taskList.push((args, next) => runStatement(plainMapper, 'elementSearch', term, (plainError, plainRowList) => runStatement(scopedMapper, 'elementSearch', term, (scopedError, scopedRowList) =>
		runStatement(plainMapper, 'elementSearchCount', term, (plainCountError, plainCountRowList) => runStatement(scopedMapper, 'elementSearchCount', term, (scopedCountError, scopedCountRowList) =>
			neo4jDb.runQuery(ONTOLOGY_MATCH_COUNT_CYPHER, { term, cardableRoleList: SLACK_CARDABLE_ROLE_LIST }, (ontologyCountError, ontologyCountRowList) => {
				const firstError = plainError || scopedError || plainCountError || scopedCountError || ontologyCountError;
				if (firstError) { next(firstError, args); return; }
				const plainCount = Number(plainCountRowList[0].totalMatchCount);
				const scopedCount = Number(scopedCountRowList[0].totalMatchCount);
				const ontologyMatchCount = Number(ontologyCountRowList[0].ontologyMatchCount);
				if (ontologySourceList.length) {
					compareScopedRowList({ caseName: `/dme ${term}`, plainRowList, scopedRowList, ontologySourceList, assert });
				} else {
					assert(`/dme ${term}: no ontology card, so the page is byte-identical to the plain one (${plainRowList.length} rows)`, JSON.stringify(scopedRowList) === JSON.stringify(plainRowList));
				}
				assert(`/dme ${term}: the count drops by exactly the ontology's ${ontologyMatchCount} matches (${plainCount} -> ${scopedCount})`, scopedCount === plainCount - ontologyMatchCount);
				next('', args);
			})))))));
	pipeRunner(taskList.getList(), {}, (err) => {
		neo4jDb.close();
		if (err) { console.error(`ERROR: ${err}`); failed++; }
		console.log(`\n=== S3 dme-slack — Results: ${passed} passed, ${failed} failed ===\n`);
		process.exit(failed > 0 ? 1 : 0);
	});
});
