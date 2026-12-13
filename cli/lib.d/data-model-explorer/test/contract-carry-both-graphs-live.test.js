#!/usr/bin/env node
'use strict';

// contract-carry-both-graphs-live.test.js — EDUcoreDmeOntology finish, phase S3, change 1: with the forge's g2 contract
// carried, the DME starts on the graph dataModelExplorerSearch.ini points at, whichever of the two S3 serves:
//   the working graph (passport contract = the carried contract): read with no admission
//   the demo copy (passport contract 10dbd3e1…, the one admitted predecessor): read, and describeGraph's payload carries
//     admittedPredecessorContract and its card's Contract line says so
// On either: describeGraph, stats and a keyword search answer (none refused). Any other passport contract is a FAIL: this
// test serves only the two graphs it names. Run it once per graph (the S3 evidence runs it on both, repointing the bench's
// own pointer with dataStores/benchSetup/pointBenchGolden.sh).
//
//   node cli/lib.d/data-model-explorer/test/contract-carry-both-graphs-live.test.js

const harness = require('./lib/liveGraphHarness')({ gateTitle: 'contract carry: the DME starts on both S3 graphs' });
const { readerSha256 } = require('../lib/graphContract');

const ADMITTED_SHA = '10dbd3e1bf93c5ad2606b18dc8a2b5174eae78f450f7aa62c788815649156d4e';
const { assert } = harness;

const notRefused = (parsedStdout) => Boolean(parsedStdout) && !parsedStdout.refusedByName;

const taskList = new harness.taskListPlus();
taskList.push((args, next) => harness.runQuery('MATCH (p:GraphProvenance) RETURN p.graphName AS graphName, p.graphContractSha256 AS graphContractSha256', {}, (err, rowList) => next(err, { ...args, passportRow: rowList && rowList[0] })));
taskList.push((args, next) => harness.runVerb(['-describeGraph'], (err, verbResult) => next(err, { ...args, describeResult: verbResult })));
taskList.push((args, next) => harness.runVerb(['-stats'], (err, verbResult) => next(err, { ...args, statsResult: verbResult })));
taskList.push((args, next) => harness.runVerb(['-search', 'BirthDate', '--searchMode=keyword'], (err, verbResult) => next(err, { ...args, searchResult: verbResult })));
taskList.push((args, next) => {
	const { passportRow, describeResult, statsResult, searchResult } = args;
	const graphSha = passportRow.graphContractSha256;
	const graphKindText = graphSha === readerSha256 ? 'current' : graphSha === ADMITTED_SHA ? 'admittedPredecessor' : 'other';
	console.log(`  graph ${passportRow.graphName}: passport contract ${graphSha.slice(0, 12)} (${graphKindText}); reader ${readerSha256.slice(0, 12)}`);
	assert('the graph is one of the two S3 serves (passport contract current or the admitted predecessor)', graphKindText !== 'other', graphSha);
	const describePayload = describeResult.parsedStdout;
	assert('describeGraph answers (not refused)', notRefused(describePayload), JSON.stringify(describePayload).slice(0, 300));
	assert('stats answers (not refused)', notRefused(statsResult.parsedStdout), JSON.stringify(statsResult.parsedStdout).slice(0, 300));
	assert('search "BirthDate" keyword answers (not refused)', notRefused(searchResult.parsedStdout), JSON.stringify(searchResult.parsedStdout).slice(0, 300));
	if (notRefused(describePayload)) {
		const contractLine = (describePayload.card || '').split('\n').find((oneLine) => oneLine.startsWith('Contract: ')) || '';
		const admission = describePayload.admittedPredecessorContract;
		if (graphKindText === 'current') {
			assert('current contract: no admission in the payload or on the Contract line', !admission && !/ADMITTED PREDECESSOR/.test(contractLine), contractLine);
		}
		if (graphKindText === 'admittedPredecessor') {
			assert('admitted predecessor: the payload carries admittedPredecessorContract 10dbd3e1…', Boolean(admission) && admission.graphContractSha256 === ADMITTED_SHA, JSON.stringify(admission));
			assert('admitted predecessor: the Contract line says so, with the reason', /ADMITTED PREDECESSOR/.test(contractLine) && /Educoredmeontology/.test(contractLine), contractLine);
		}
	}
	next('', args);
});
taskList.push((args, next) => next('', args));
harness.pipeRunner(taskList.getList(), {}, (pipeError) => harness.finish(pipeError));
