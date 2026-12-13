#!/usr/bin/env node
'use strict';

// describe-graph-meaning-wording-live.test.js — EDUcoreDmeOntology finish, phase S2, 2026-12-12 (directed by JOCULAR_EASEL
// after the forge lead read passport-writer.js): the describe_graph card's Meaning lines say WHAT the passport's figures count.
// The passport counts DECLARED_CORRESPONDENCE edges into a hub only (a citation, whose objectSource names no HubDefinition, is
// left out on purpose), and its meaning-bearing figure is every edge with a mappingKind plus every other edge with a
// non-structural provenanceTier, wider than the match edges. The card only renders those figures; it never recomputes them.
//   (a) the Meaning line names the passport's definition of meaning-bearing, and that it is wider than the match edges
//   (b) the breakdown line says its DECLARED_CORRESPONDENCE rows are declarations into a hub, citations not counted
//   (c) the figures are the passport's own: the card's meaning-bearing count is GraphProvenance.meaningBearingEdgeCount, read
//       here by the test's own Cypher, and the breakdown's DECLARED_CORRESPONDENCE rows sum to the graph's own count of
//       declarations whose objectSource names a hub
// RED BEFORE: run on the card before the wording change, (a) and (b) failed (report S2).
//
//   node cli/lib.d/data-model-explorer/test/describe-graph-meaning-wording-live.test.js

const harness = require('./lib/liveGraphHarness')({ gateTitle: 'S2: the describe_graph card says what its meaning figures count' });
const { assert, runQuery, runVerb, finish, taskListPlus, pipeRunner } = harness;

const taskList = new taskListPlus();
taskList.push((args, next) => runVerb(['-describeGraph'], (err, verbResult) => next(err, { ...args, cardText: verbResult.parsedStdout ? verbResult.parsedStdout.card : '' })));
taskList.push((args, next) => runQuery('MATCH (p:GraphProvenance) RETURN p.meaningBearingEdgeCount AS meaningBearingEdgeCount', {}, (err, rowList) => next(err, { ...args, meaningBearingEdgeCount: err ? null : rowList[0].meaningBearingEdgeCount })));
taskList.push((args, next) => runQuery('MATCH ()-[r:DECLARED_CORRESPONDENCE]->() WHERE EXISTS { MATCH (h:HubDefinition) WHERE h.hubName = r.objectSource } RETURN count(r) AS n', {}, (err, rowList) => next(err, { ...args, intoHubCount: err ? null : rowList[0].n })));
taskList.push((args, next) => {
	const cardLineList = `${args.cardText}`.split('\n');
	const meaningLine = cardLineList.find((oneLine) => oneLine.startsWith('Meaning: ')) || '';
	const breakdownLine = cardLineList.find((oneLine) => oneLine.trim().startsWith('breakdown')) || '';
	assert('(a) the Meaning line names the passport\'s definition and that it is wider than the match edges', meaningLine.includes('as the passport defines them') && meaningLine.includes('every edge with a mappingKind') && meaningLine.includes('non-structural provenanceTier') && meaningLine.includes('wider than the match edges'), meaningLine.slice(0, 260));
	assert('(b) the breakdown says its DECLARED_CORRESPONDENCE rows are declarations into a hub, citations not counted', breakdownLine.includes('DECLARED_CORRESPONDENCE rows are declarations into a hub') && breakdownLine.includes('citations') && breakdownLine.includes('not counted'), breakdownLine.slice(0, 260));
	const declaredRowSum = (breakdownLine.match(/DECLARED_CORRESPONDENCE authored \S+ \d+/g) || []).reduce((soFar, rowText) => soFar + Number(rowText.split(' ').pop()), 0);
	assert(`(c) the figures are the passport's own: ${args.meaningBearingEdgeCount} meaning-bearing; declared rows sum to the ${args.intoHubCount} declarations into a hub`, meaningLine.startsWith(`Meaning: ${args.meaningBearingEdgeCount} meaning-bearing edges`) && declaredRowSum === args.intoHubCount, `${meaningLine.slice(0, 60)} / sum ${declaredRowSum}`);
	next('', args);
});

pipeRunner(taskList.getList(), {}, (pipeError) => finish(pipeError));
