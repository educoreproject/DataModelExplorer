#!/usr/bin/env node
'use strict';

// ontology-scope-callers-live.test.js — EDUcoreDmeOntology finish, phase S2 (c), 2026-12-12: the four places the ontology scope
// rule (lib/ontologyScope.js) is used, run through QUERY_HANDLER_BY_QUERY_TYPE on the LIVE graph the DME reads.
//
// The graph under test holds no ontology standard yet, so the test makes one by SUPPOSITION: every query passes through to the
// real graph unchanged, except the one that reads the StandardDefinition cards, whose answer says that PRETEND_SOURCE (Ed-Fi, a
// data standard with properties, option sets and unmapped fields) has standardKind = the rule's word. Each verb is run on the
// plain graph and under the supposition, and every expected number is read by the test's OWN Cypher or by the plain run:
//   (u) unmappedFields, no standard named: under the supposition no row is Ed-Fi's and the total drops by exactly Ed-Fi's own
//       unmapped total; with standard EdFi named, the answer is the plain one (a named ontology is listed)
//   (s) stats: coverage.totalProperties drops by exactly Ed-Fi's DmeProperty count; bySource is untouched (the node counts are
//       not a coverage figure)
//   (f) findMappings 'Birthdate': the matched nodes are the plain run's minus exactly its Ed-Fi nodes
//   (c) compareCodesets 'Sex': matchedOptionSetCount drops by exactly Ed-Fi's option sets whose name holds 'sex'
//   (r) search (keyword) 'BirthDate': no Ed-Fi row unless standard EdFi is named, and then the rows are the plain named rows;
//       graphRetriever (keyword) 'BirthDate': no Ed-Fi hit
// Each conjunct needs the plain run to HOLD an Ed-Fi row or node first (said by name when it does not), so a pass cannot come
// from an empty population. RED BEFORE: run on the branch before each caller was wired, its conjunct failed (report S2).
//
//   node cli/lib.d/data-model-explorer/test/ontology-scope-callers-live.test.js

const path = require('path');
const harness = require('./lib/liveGraphHarness')({ gateTitle: 'S2 (c): the ontology scope rule in unmappedFields, stats, findMappings, compareCodesets, search and graphRetriever' });
const { assert, runQuery, finish, taskListPlus, pipeRunner } = harness;
const { QUERY_HANDLER_BY_QUERY_TYPE } = require(path.join(harness.dmeDirPath, 'dataModelExplorerSearch'));
const { STANDARD_CARD_LIST_CYPHER, ONTOLOGY_STANDARD_KIND } = require(path.join(harness.dmeDirPath, 'lib', 'ontologyScope'));

const PRETEND_SOURCE = 'EdFi';

// a session over the live graph; with pretendSource, the card query answers that source's standardKind as the ontology word
const sessionFor = (pretendSource) => ({
	run: (cypherText, cypherParameters) => new Promise((resolve, reject) => runQuery(cypherText, cypherParameters || {}, (queryError, plainRowList, rawRecordList) => {
		if (queryError) { reject(new Error(queryError)); return; }
		if (!pretendSource || cypherText !== STANDARD_CARD_LIST_CYPHER) { resolve({ records: rawRecordList }); return; }
		resolve({ records: rawRecordList.map((oneRecord) => ({ keys: oneRecord.keys, get: (fieldName) => (fieldName === 'standardKind' && oneRecord.get('sourceKey') === pretendSource ? ONTOLOGY_STANDARD_KIND : oneRecord.get(fieldName)) })) });
	})),
});
const runVerbOn = (pretendSource, verbName, params, callback) => QUERY_HANDLER_BY_QUERY_TYPE[verbName](sessionFor(pretendSource), params, {}, callback);
const countOf = (cypherText, cypherParameters, callback) => runQuery(cypherText, cypherParameters, (queryError, rowList) => callback(queryError, queryError ? null : rowList[0].n));

const taskList = new taskListPlus();

// (u) unmappedFields
taskList.push((args, next) => runVerbOn(null, 'unmappedFields', { limit: '5000' }, (err, plainAll) => runVerbOn(PRETEND_SOURCE, 'unmappedFields', { limit: '5000' }, (err2, pretendAll) =>
	runVerbOn(null, 'unmappedFields', { standard: PRETEND_SOURCE, limit: '20' }, (err3, plainNamed) => runVerbOn(PRETEND_SOURCE, 'unmappedFields', { standard: PRETEND_SOURCE, limit: '20' }, (err4, pretendNamed) => {
		if (err || err2 || err3 || err4) { next(err || err2 || err3 || err4, args); return; }
		assert(`(u) precondition: the plain unmapped list holds ${PRETEND_SOURCE} rows`, plainNamed.totalRowCount > 0, JSON.stringify(plainNamed.totalRowCount));
		assert(`(u) no standard named: no ${PRETEND_SOURCE} row`, pretendAll.unmappedRowList.every((oneRow) => oneRow.standard !== PRETEND_SOURCE), JSON.stringify(pretendAll.unmappedRowList.filter((oneRow) => oneRow.standard === PRETEND_SOURCE).slice(0, 2)));
		assert(`(u) no standard named: the total drops by exactly ${PRETEND_SOURCE}'s own (${plainAll.totalRowCount} - ${plainNamed.totalRowCount})`, pretendAll.totalRowCount === plainAll.totalRowCount - plainNamed.totalRowCount, `${pretendAll.totalRowCount}`);
		assert(`(u) ${PRETEND_SOURCE} named: the answer is the plain one`, JSON.stringify(pretendNamed) === JSON.stringify(plainNamed), `${pretendNamed.totalRowCount} vs ${plainNamed.totalRowCount}`);
		next('', args);
	})))));

// (s) stats coverage
taskList.push((args, next) => runVerbOn(null, 'stats', {}, (err, plainStats) => runVerbOn(PRETEND_SOURCE, 'stats', {}, (err2, pretendStats) =>
	countOf("MATCH (f:ForgedNode {role: 'DmeProperty', _source: $source}) RETURN count(f) AS n", { source: PRETEND_SOURCE }, (err3, propertyCount) => {
		if (err || err2 || err3) { next(err || err2 || err3, args); return; }
		assert(`(s) precondition: ${PRETEND_SOURCE} has DmeProperty nodes`, propertyCount > 0, `${propertyCount}`);
		assert(`(s) coverage.totalProperties drops by exactly ${PRETEND_SOURCE}'s ${propertyCount} properties`, pretendStats.coverage.totalProperties === plainStats.coverage.totalProperties - propertyCount, `${plainStats.coverage.totalProperties} -> ${pretendStats.coverage.totalProperties}`);
		assert('(s) bySource is untouched', JSON.stringify(pretendStats.bySource) === JSON.stringify(plainStats.bySource), '');
		next('', args);
	}))));

// (f) findMappings name scan
taskList.push((args, next) => {
	let plainMatchedList = null;
	let pretendMatchedList = null;
	runVerbOn(null, 'findMappings', { name: 'Birthdate', reportMatchedStableIdList: (stableIdList) => { plainMatchedList = stableIdList; } }, (err) => runVerbOn(PRETEND_SOURCE, 'findMappings', { name: 'Birthdate', reportMatchedStableIdList: (stableIdList) => { pretendMatchedList = stableIdList; } }, (err2) => {
		if (err || err2) { next(err || err2, args); return; }
		runQuery('MATCH (n:ForgedNode) WHERE n.stableId IN $stableIdList RETURN n.stableId AS stableId, n._source AS source', { stableIdList: plainMatchedList }, (err3, rowList) => {
			if (err3) { next(err3, args); return; }
			const pretendSourceStableIdList = rowList.filter((oneRow) => oneRow.source === PRETEND_SOURCE).map((oneRow) => oneRow.stableId);
			const expectedList = plainMatchedList.filter((stableId) => !pretendSourceStableIdList.includes(stableId));
			assert(`(f) precondition: the plain scan for 'Birthdate' matches ${PRETEND_SOURCE} nodes`, pretendSourceStableIdList.length > 0, `${pretendSourceStableIdList.length}`);
			assert(`(f) the matched nodes are the plain ${plainMatchedList.length} minus exactly the ${pretendSourceStableIdList.length} of ${PRETEND_SOURCE}`, JSON.stringify([...pretendMatchedList].sort()) === JSON.stringify([...expectedList].sort()), `${pretendMatchedList.length}`);
			next('', args);
		});
	}));
});

// (c) compareCodesets name scan
taskList.push((args, next) => runVerbOn(null, 'compareCodesets', { name: 'Sex' }, (err, plainCodesets) => runVerbOn(PRETEND_SOURCE, 'compareCodesets', { name: 'Sex' }, (err2, pretendCodesets) =>
	countOf("MATCH (os:ForgedNode {role: 'DmeOptionSet', _source: $source}) WHERE toLower(os.name) CONTAINS 'sex' RETURN count(os) AS n", { source: PRETEND_SOURCE }, (err3, optionSetCount) => {
		if (err || err2 || err3) { next(err || err2 || err3, args); return; }
		assert(`(c) precondition: ${PRETEND_SOURCE} has option sets whose name holds 'sex'`, optionSetCount > 0, `${optionSetCount}`);
		assert(`(c) matchedOptionSetCount drops by exactly ${optionSetCount}`, pretendCodesets.matchedOptionSetCount === plainCodesets.matchedOptionSetCount - optionSetCount, `${plainCodesets.matchedOptionSetCount} -> ${pretendCodesets.matchedOptionSetCount}`);
		next('', args);
	}))));

// (r) search and graphRetriever (keyword leg: no embedder needed)
taskList.push((args, next) => {
	const searchParams = { query: 'BirthDate', searchMode: 'keyword' };
	runVerbOn(null, 'search', searchParams, (err, plainSearch) => runVerbOn(PRETEND_SOURCE, 'search', searchParams, (err2, pretendSearch) =>
		runVerbOn(null, 'search', { ...searchParams, standard: PRETEND_SOURCE }, (err3, plainNamed) => runVerbOn(PRETEND_SOURCE, 'search', { ...searchParams, standard: PRETEND_SOURCE }, (err4, pretendNamed) => {
			if (err || err2 || err3 || err4) { next(err || err2 || err3 || err4, args); return; }
			const rowListOf = (searchPayload) => searchPayload.resultList || searchPayload.results || [];
			assert(`(r) precondition: plain search 'BirthDate' returns ${PRETEND_SOURCE} rows`, rowListOf(plainSearch).some((oneRow) => oneRow.standard === PRETEND_SOURCE), JSON.stringify(Object.keys(plainSearch)));
			assert(`(r) search, no standard named: no ${PRETEND_SOURCE} row`, rowListOf(pretendSearch).length > 0 && rowListOf(pretendSearch).every((oneRow) => oneRow.standard !== PRETEND_SOURCE), JSON.stringify(rowListOf(pretendSearch).map((oneRow) => oneRow.standard)));
			assert(`(r) search, ${PRETEND_SOURCE} named: the answer is the plain one`, JSON.stringify(pretendNamed) === JSON.stringify(plainNamed), '');
			next('', args);
		}))));
});
taskList.push((args, next) => {
	const retrieverParams = { query: 'BirthDate', searchMode: 'keyword', limit: '25' };
	runVerbOn(null, 'graphRetriever', retrieverParams, (err, plainRetrieved) => runVerbOn(PRETEND_SOURCE, 'graphRetriever', retrieverParams, (err2, pretendRetrieved) => {
		if (err || err2) { next(err || err2, args); return; }
		assert(`(r) precondition: plain graphRetriever 'BirthDate' returns ${PRETEND_SOURCE} hits`, (plainRetrieved.hitList || []).some((oneHit) => oneHit.source === PRETEND_SOURCE), JSON.stringify(Object.keys(plainRetrieved)));
		assert(`(r) graphRetriever: no ${PRETEND_SOURCE} hit`, (pretendRetrieved.hitList || []).length > 0 && pretendRetrieved.hitList.every((oneHit) => oneHit.source !== PRETEND_SOURCE), JSON.stringify((pretendRetrieved.hitList || []).map((oneHit) => oneHit.source)));
		next('', args);
	}));
});

pipeRunner(taskList.getList(), {}, (pipeError) => finish(pipeError));
