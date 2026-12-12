#!/usr/bin/env node
'use strict';

// embed-text-search-live.test.js — EDUcoreDmeOntology finish, phase S3, change 2: the embedText leg through the real CLI
// (dme_search), on the graph dataModelExplorerSearch.ini points at. Spends query embeddings only (Voyage), no model call.
//   (a) the default (hybrid) search runs keyword and vector only, and its rows and score units carry no embedText field
//   (b) searchMode hybridWithText runs all three legs; its rows carry embedTextRank and its score units say what it is
//   (c) searchMode embedText runs that leg alone
//   (d) an unknown searchMode is refused by name with the five modes as its valid list
//
//   node cli/lib.d/data-model-explorer/test/embed-text-search-live.test.js

const harness = require('./lib/liveGraphHarness')({ gateTitle: 'embedText leg through dme_search, live' });

const { assert } = harness;
const QUERY_TEXT = 'birth date';
const MODE_LIST = ['hybrid', 'keyword', 'vector', 'hybridWithText', 'embedText'];

const taskList = new harness.taskListPlus();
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
	next('', args);
});
harness.pipeRunner(taskList.getList(), {}, (pipeError) => harness.finish(pipeError));
