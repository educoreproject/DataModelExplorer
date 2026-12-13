#!/usr/bin/env node
'use strict';

// embed-text-search-live.test.js — EDUcoreDmeOntology finish, phase S3, change 2: the embedText leg through the real CLI
// (dme_search), on the graph dataModelExplorerSearch.ini points at. Spends query embeddings only (Voyage), no model call.
//   (a) the default (hybrid) search runs keyword and vector only, and its rows and score units carry no embedText field
//   (b) searchMode hybridWithText runs all three legs; its rows carry embedTextRank and its score units say what it is
//   (c) searchMode embedText runs that leg alone
//   (d) an unknown searchMode is refused by name with the five modes as its valid list
//   (e) the default-for-ontology rule (step four): the default search naming a data standard runs as asked (no searchModeRun);
//       on a graph holding an ontology standard, the default search naming it runs hybridWithText and says so
//       (searchModeRun, ontologyTextLegNote), and the default search naming nothing returns no ontology row
//
//   node cli/lib.d/data-model-explorer/test/embed-text-search-live.test.js

const harness = require('./lib/liveGraphHarness')({ gateTitle: 'embedText leg through dme_search, live' });

const { assert } = harness;
const QUERY_TEXT = 'birth date';
const MODE_LIST = ['hybrid', 'keyword', 'vector', 'hybridWithText', 'embedText'];

const ONTOLOGY_CARD_CYPHER = "MATCH (card:StandardDefinition) WHERE card.standardKind = 'ontology' RETURN card.sourceKey AS sourceKey ORDER BY sourceKey";

const taskList = new harness.taskListPlus();
taskList.push((args, next) => harness.runQuery(ONTOLOGY_CARD_CYPHER, {}, (err, rowList) => next(err, { ...args, ontologySourceList: (rowList || []).map((oneRow) => oneRow.sourceKey) })));
taskList.push((args, next) => harness.runVerb(['-search', 'meaning', '--standard=CEDS'], (err, verbResult) => next(err, { ...args, dataStandardPayload: verbResult.parsedStdout })));
taskList.push((args, next) => harness.runVerb(['-search', 'meaning'], (err, verbResult) => next(err, { ...args, unnamedMeaningPayload: verbResult.parsedStdout })));
taskList.push((args, next) => {
	if (!args.ontologySourceList.length) {
		next('', args);
		return;
	}
	harness.runVerb(['-search', 'meaning', `--standard=${args.ontologySourceList[0]}`], (err, verbResult) => next(err, { ...args, ontologyPayload: verbResult.parsedStdout }));
});
taskList.push((args, next) => harness.runVerb(['-search', QUERY_TEXT], (err, verbResult) => next(err, { ...args, defaultPayload: verbResult.parsedStdout })));
taskList.push((args, next) => harness.runVerb(['-search', QUERY_TEXT, '--searchMode=hybridWithText'], (err, verbResult) => next(err, { ...args, withTextPayload: verbResult.parsedStdout })));
taskList.push((args, next) => harness.runVerb(['-search', QUERY_TEXT, '--searchMode=embedText'], (err, verbResult) => next(err, { ...args, textOnlyPayload: verbResult.parsedStdout })));
taskList.push((args, next) => harness.runVerb(['-search', QUERY_TEXT, '--searchMode=definitions'], (err, verbResult) => next(err, { ...args, unknownModePayload: verbResult.parsedStdout })));
taskList.push((args, next) => {
	const { defaultPayload, withTextPayload, textOnlyPayload, unknownModePayload } = args;
	const fieldNameListOf = (payload) => [...new Set((payload.resultList || []).flatMap((oneRow) => Object.keys(oneRow)))];
	assert('(a) default: legs keyword and vector only', JSON.stringify(Object.keys(defaultPayload.legHitCountByName || {})) === '["keyword","vector"]', JSON.stringify(defaultPayload.legHitCountByName));
	assert('(a) default: no row and no score unit names embedText', !fieldNameListOf(defaultPayload).some((fieldName) => fieldName.startsWith('embedText')) && !Object.keys(defaultPayload.scoreUnitByField || {}).some((fieldName) => fieldName.startsWith('embedText')), JSON.stringify(fieldNameListOf(defaultPayload)));
	assert('(b) hybridWithText: three legs, embedText found nodes', JSON.stringify(Object.keys(withTextPayload.legHitCountByName || {})) === '["keyword","vector","embedText"]' && withTextPayload.legHitCountByName.embedText > 0, JSON.stringify(withTextPayload.legHitCountByName));
	assert('(b) hybridWithText: rows carry embedTextRank and the units say what it is', fieldNameListOf(withTextPayload).includes('embedTextRank') && typeof (withTextPayload.scoreUnitByField || {}).embedTextRank === 'string' && (withTextPayload.resultList || []).some((oneRow) => oneRow.foundByLegList.includes('embedText')), JSON.stringify((withTextPayload.resultList || []).slice(0, 2)).slice(0, 300));
	assert('(c) embedText: that leg alone', JSON.stringify(Object.keys(textOnlyPayload.legHitCountByName || {})) === '["embedText"]' && (textOnlyPayload.resultList || []).length > 0, JSON.stringify(textOnlyPayload.legHitCountByName));
	assert('(d) an unknown mode is refused by name with the five modes', unknownModePayload.refusalName === 'invalidSearchMode' && JSON.stringify(unknownModePayload.validValueList) === JSON.stringify(MODE_LIST), JSON.stringify(unknownModePayload).slice(0, 300));
	const { dataStandardPayload, unnamedMeaningPayload, ontologyPayload, ontologySourceList } = args;
	console.log(`  ontology standards on this graph: ${JSON.stringify(ontologySourceList)}`);
	assert('(e) the default search naming a data standard runs as asked', !('searchModeRun' in dataStandardPayload) && JSON.stringify(Object.keys(dataStandardPayload.legHitCountByName || {})) === '["keyword","vector"]', JSON.stringify(dataStandardPayload.legHitCountByName));
	assert('(e) the default search naming nothing returns no ontology row and runs as asked', !('searchModeRun' in unnamedMeaningPayload) && !(unnamedMeaningPayload.resultList || []).some((oneRow) => ontologySourceList.includes(oneRow.standard)), JSON.stringify((unnamedMeaningPayload.resultList || []).map((oneRow) => oneRow.standard)));
	if (ontologyPayload) {
		assert('(e) the default search naming the ontology runs hybridWithText and says so', ontologyPayload.searchMode === 'hybrid' && ontologyPayload.searchModeRun === 'hybridWithText' && typeof ontologyPayload.ontologyTextLegNote === 'string' && (ontologyPayload.legHitCountByName || {}).embedText > 0, JSON.stringify({ searchModeRun: ontologyPayload.searchModeRun, legHitCountByName: ontologyPayload.legHitCountByName, note: ontologyPayload.ontologyTextLegNote }).slice(0, 400));
	}
	next('', args);
});
harness.pipeRunner(taskList.getList(), {}, (pipeError) => harness.finish(pipeError));
