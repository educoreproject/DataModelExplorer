#!/usr/bin/env node
'use strict';

// ontology-definition-phrase-live.test.js — EDUcoreDmeOntology finish, phase S3 acceptance (brief, "New"): a phrase from a term's
// definition wording, appearing in no term's name, searched with standard EDUcoreDmeOntology, returns the term in the top five;
// without the text leg it does not (the twin). Needs a graph holding the ontology standard (the working graph); on a graph
// without one it FAILS by name rather than pass with nothing checked. Spends query embeddings only (Voyage), no model call.
//   (a) none of the phrase's words is in the name of any ontology term (read from the graph, not assumed)
//   (b) the default search naming the ontology returns the term in its first five, and ran the embedText leg
//   (c) the twin: the same CLI with the ontology mode rule removed (a copy beside the real one with the rule's line changed,
//       and its module name pinned so it reads the real CLI's config section) runs keyword and vector only, and the term is
//       NOT in its first five
//
//   node cli/lib.d/data-model-explorer/test/ontology-definition-phrase-live.test.js

const fs = require('fs');
const path = require('path');
const harness = require('./lib/liveGraphHarness')({ gateTitle: 'ontology definition phrase: found by the text leg, and only by it' });

const { assert } = harness;
const ONTOLOGY_SOURCE = 'EDUcoreDmeOntology';
// edc:RegistrationStatusScheme's comment is "Borrowed from ISO/IEC 11179."
const PHRASE_TEXT = 'borrowed from ISO/IEC 11179';
const PHRASE_WORD_LIST = ['borrowed', 'iso', 'iec', '11179'];
const TARGET_STABLE_ID = 'edc:RegistrationStatusScheme';
const TOP_COUNT = 5;
const RULE_LINE_TEXT = 'const searchModeRun = ontologySearchModeFor({ searchMode: params.searchMode, namedSourceList: args.standardFilter.sourceList, ontologySourceList: args.ontologySourceList });';
const MODULE_NAME_LINE_TEXT = "const moduleName = path.basename(__filename).replace(/.js$/, '');";
const TWIN_FILE_PATH = path.join(harness.dmeDirPath, `.dataModelExplorerSearch.noOntologyModeRule-${process.pid}.js`);

const topStableIdListOf = (payload) => ((payload && payload.resultList) || []).slice(0, TOP_COUNT).map((oneRow) => oneRow.stableId);

const taskList = new harness.taskListPlus();
taskList.push((args, next) => harness.runQuery("MATCH (card:StandardDefinition {sourceKey: $source}) RETURN card.standardKind AS standardKind", { source: ONTOLOGY_SOURCE }, (err, rowList) => {
	if (err) {
		next(err, args);
		return;
	}
	if (rowList.length && rowList[0].standardKind !== 'ontology') {
		next(`${ONTOLOGY_SOURCE}'s card here is not an ontology card: ${JSON.stringify(rowList)}`, args);
		return;
	}
	if (rowList.length) {
		next('', args);
		return;
	}
	// a graph without the ontology (the demo copy): the phrase has nothing to find, and a search naming the ontology is refused
	// by name, which is all this graph can show
	harness.runVerb(['-search', PHRASE_TEXT, `--standard=${ONTOLOGY_SOURCE}`], (verbError, verbResult) => {
		const refusalPayload = (verbResult && verbResult.parsedStdout) || {};
		assert(`no ${ONTOLOGY_SOURCE} on this graph: a search naming it is refused by name (${refusalPayload.refusalName})`, !verbError && typeof refusalPayload.refusalName === 'string' && refusalPayload.refusalName.length > 0, JSON.stringify(refusalPayload).slice(0, 200));
		next('skipRestOfPipe', args);
	});
}));
taskList.push((args, next) => harness.runQuery('MATCH (n:ForgedNode {_source: $source}) WHERE any(word IN $wordList WHERE toLower(n.name) CONTAINS word) RETURN collect(n.name) AS nameList', { source: ONTOLOGY_SOURCE, wordList: PHRASE_WORD_LIST }, (err, rowList) => next(err, { ...args, namedTermList: rowList && rowList[0].nameList })));
taskList.push((args, next) => harness.runVerb(['-search', PHRASE_TEXT, `--standard=${ONTOLOGY_SOURCE}`], (err, verbResult) => next(err, { ...args, withTextPayload: verbResult.parsedStdout })));
taskList.push((args, next) => {
	const cliText = fs.readFileSync(path.join(harness.dmeDirPath, 'dataModelExplorerSearch.js'), 'utf8');
	const absentFindList = [RULE_LINE_TEXT, MODULE_NAME_LINE_TEXT].filter((findText) => cliText.split(findText).length !== 2);
	if (absentFindList.length) {
		next(`the twin's find-text is not in dataModelExplorerSearch.js exactly once: ${absentFindList.join(' | ')}`, args);
		return;
	}
	fs.writeFileSync(TWIN_FILE_PATH, cliText.replace(RULE_LINE_TEXT, 'const searchModeRun = params.searchMode;').replace(MODULE_NAME_LINE_TEXT, "const moduleName = 'dataModelExplorerSearch';"));
	harness.runVerb(['-search', PHRASE_TEXT, `--standard=${ONTOLOGY_SOURCE}`], (err, verbResult) => {
		fs.unlinkSync(TWIN_FILE_PATH);
		next(err, { ...args, twinPayload: verbResult.parsedStdout });
	}, TWIN_FILE_PATH);
});
taskList.push((args, next) => {
	const { namedTermList, withTextPayload, twinPayload } = args;
	const withTextTopList = topStableIdListOf(withTextPayload);
	const twinTopList = topStableIdListOf(twinPayload);
	console.log(`  phrase "${PHRASE_TEXT}": with the text leg ${JSON.stringify(withTextTopList)}; twin ${JSON.stringify(twinTopList)}`);
	assert('(a) none of the phrase\'s words is in an ontology term\'s name', Array.isArray(namedTermList) && namedTermList.length === 0, JSON.stringify(namedTermList));
	assert(`(b) the default search naming the ontology returns ${TARGET_STABLE_ID} in its first ${TOP_COUNT}, through the embedText leg`, withTextTopList.includes(TARGET_STABLE_ID) && withTextPayload.searchModeRun === 'hybridWithText' && (withTextPayload.legHitCountByName || {}).embedText > 0, JSON.stringify({ withTextTopList, searchModeRun: withTextPayload.searchModeRun }));
	assert('(c) twin: without the mode rule only keyword and vector run', JSON.stringify(Object.keys((twinPayload || {}).legHitCountByName || {})) === '["keyword","vector"]', JSON.stringify((twinPayload || {}).legHitCountByName));
	assert(`(c) twin: without the text leg ${TARGET_STABLE_ID} is NOT in the first ${TOP_COUNT}`, Array.isArray(twinPayload && twinPayload.resultList) && !twinTopList.includes(TARGET_STABLE_ID), JSON.stringify(twinTopList));
	next('', args);
});
harness.pipeRunner(taskList.getList(), {}, (pipeError) => harness.finish(pipeError === 'skipRestOfPipe' ? '' : pipeError));
