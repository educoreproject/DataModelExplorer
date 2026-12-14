#!/usr/bin/env node
'use strict';

// schema-equivalents-ontology-live.test.js — EDUcoreDmeOntology finish S3, the fifth callers (ruling 303fc8d7). The
// Specification Viewer's equivalents panel (mapper schema-equivalents, equivalentsByWordList) never offers an ontology
// standard's term as an equivalent: the panel cannot name a standard, so the ontology is always left out. LIVE on the bench
// golden graph, READ session: the mapper's statement and row mapping run beside its plain twin's (the ontology line removed),
// judged by ontologyLeakLiveHarness.compareScopedRowList (on a graph without an ontology card: byte-identical).
//
//   node server/test/schema-equivalents-ontology-live.test.js [pathToMapperUnderTest]

const path = require('path');
const { pipeRunner, taskListPlus } = new (require('qtools-asynchronous-pipe-plus'))();
const { loadWithStubs } = require('./lib/moduleWithStubs');
const { SERVER_DIRECTORY_PATH, connectLiveGraph, compareScopedRowList } = require('./lib/ontologyLeakLiveHarness');
const { readNativeIdentifierDeclarations } = require('../lib/native-identifier-declarations');

const REAL_MODULE_PATH = path.join(SERVER_DIRECTORY_PATH, 'data-model/data-mapping/mappers/schema-equivalents.js');
const MODULE_UNDER_TEST_PATH = process.argv[2] ? path.resolve(process.argv[2]) : REAL_MODULE_PATH;
const ONTOLOGY_LINE_TEXT = "\n\t\t\t\t\tWHERE ${notOntologyNodeInStatementTextFor('candidate')}";
const WORD_LIST_CASE_LIST = [{ wordList: ['meaning'], minimumHitCount: 1 }, { wordList: ['assertion'], minimumHitCount: 1 }, { wordList: ['judgment'], minimumHitCount: 1 }, { wordList: ['standard', 'version'], minimumHitCount: 2 }];

let passed = 0;
let failed = 0;
const assert = (testName, condition) => {
	if (condition) { passed++; console.log(`  PASS: ${testName}`); return; }
	failed++;
	console.log(`  FAIL: ${testName}`);
};
const mapperOf = (modulePath, mutationList) => loadWithStubs({ modulePath, mutationList })({ baseMappingProcess: () => {} });

connectLiveGraph((connectError, liveGraph) => {
	if (connectError) { console.error(connectError); process.exit(1); }
	const { goldenContainerName, neo4jDb, ontologySourceList } = liveGraph;
	console.log(`\n=== S3 fifth callers: the equivalents panel offers no ontology term (${goldenContainerName}; ontology cards: ${ontologySourceList.join(', ') || 'none'}) ===\n`);
	const plainMapper = mapperOf(REAL_MODULE_PATH, [{ find: ONTOLOGY_LINE_TEXT, replace: '' }]);
	const scopedMapper = mapperOf(MODULE_UNDER_TEST_PATH, []);
	const taskList = new taskListPlus();
	taskList.push((args, next) => readNativeIdentifierDeclarations({ neo4jDb }, (err, nativeIdentifierDeclarationList) => next(err, { ...args, nativeIdentifierDeclarationList })));
	const runMapper = (mapper, wordCase, nativeIdentifierDeclarationList, callback) => {
		const queryBundle = mapper.getCypher('equivalentsByWordList', { ...wordCase, nativeIdentifierDeclarationList });
		neo4jDb.runQuery(queryBundle.cypher, queryBundle.params, (err, recordList) => callback(err, err ? null : mapper.mapEquivalentRows(recordList)));
	};
	WORD_LIST_CASE_LIST.forEach((wordCase) => taskList.push((args, next) => runMapper(plainMapper, wordCase, args.nativeIdentifierDeclarationList, (plainError, plainRowList) => runMapper(scopedMapper, wordCase, args.nativeIdentifierDeclarationList, (scopedError, scopedRowList) => {
		if (plainError || scopedError) { next(plainError || scopedError, args); return; }
		const caseName = `equivalents of [${wordCase.wordList.join(', ')}]`;
		const plainHoldsOntology = plainRowList.some((oneRow) => ontologySourceList.includes(oneRow.source));
		if (ontologySourceList.length && !plainHoldsOntology) {
			// a control: a word list the ontology does not answer is unchanged
			assert(`${caseName}: the ontology holds no candidate, so the answer is byte-identical to the plain one (${plainRowList.length} rows)`, JSON.stringify(scopedRowList) === JSON.stringify(plainRowList));
		} else {
			compareScopedRowList({ caseName, plainRowList, scopedRowList, ontologySourceList, assert, rankFieldName: 'relevanceScore' });
		}
		next('', args);
	}))));
	pipeRunner(taskList.getList(), {}, (err) => {
		neo4jDb.close();
		if (err) { console.error(`ERROR: ${err}`); failed++; }
		console.log(`\n=== S3 schema-equivalents — Results: ${passed} passed, ${failed} failed ===\n`);
		process.exit(failed > 0 ? 1 : 0);
	});
});
