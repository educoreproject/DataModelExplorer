#!/usr/bin/env node
'use strict';

// prompt-structure-claims.test.js — W-D-16 live half (campaign P1, 2026-10-06; V2-C32, V2-P07). The prompts' structure
// paragraph used to claim edges universally that the graph does not have (DmeProperty -[:HAS_SUPPORT]->, HAS_PROPERTY and
// HAS_OPTION_SET in SIF). Each structural claim the paragraph now makes is checked against the live graph, so a forge
// change that falsifies one reddens here first (campaign P3 restated the SIF, instance and rationale claims for its graph;
// the prompt edits are evidence/P3/applyPromptEditsAtMerge.py in educoreForge, applied at the merge).
// ⟪EDUcoreDmeOntology finish S1, 2026-12-12⟫ the <graph_model> block: one row per sentence that states a fact about the graph. The
// counting recipe is run as the block words it and must equal the question set's judgmentCount figure (server/test/askMiloQuestionSet/
// questionSet.json, its own Cypher); a guard row runs it without the standard in the key, which must equal it too: the day they differ,
// the standard in the key is doing work and we want to know.
//
// ⟪EDUcoreDmeOntology finish S3, 2026-12-12⟫ the <ontology_standard> block: a row per claim it makes about the ontology. Those rows
// hold their expectation only on a graph whose cards name an ontology standard; on a graph with none (the demo copy) each must
// count zero, since the block says the graph MAY hold one. A row may count what a verb returns (verbArgumentList: the
// entries of dme_explore's answer) instead of a Cypher count. The HAS_SUPPORT sentence now admits a support node that owns
// support nodes (plan item 2: the ontology's DmeSupport nodes do).
//
//   node cli/lib.d/data-model-explorer/test/prompt-structure-claims.test.js

const path = require('path');
const fs = require('fs');
const harness = require('./lib/liveGraphHarness')({ gateTitle: 'W-D-16 every structural claim in the prompt holds on the live graph' });
const { assert, runQuery, finish, taskListPlus, pipeRunner } = harness;
const QUESTION_SET = JSON.parse(fs.readFileSync(path.join(harness.codeRootPath, 'server', 'test', 'askMiloQuestionSet', 'questionSet.json'), 'utf8'));
const figureCypherFor = (figureName) => QUESTION_SET.figureList.find((oneFigure) => oneFigure.figureName === figureName).figureCypher;
const promptText = fs.readFileSync(path.join(harness.codeRootPath, '..', 'configs', 'instanceSpecific', '_globalPrompts', 'DataModelExplorer.ini'), 'utf8');

// claim text in the prompt -> the Cypher count that must be zero (or positive) for the claim to hold
const PROMPT_CLAIM_LIST = [
	{ claimText: 'No DmeProperty has HAS_SUPPORT.', countCypher: "MATCH (:ForgedNode {role: 'DmeProperty'})-[r:HAS_SUPPORT]->() RETURN count(r) AS claimCount", expectation: 'zero' },
	{ claimText: 'HAS_SUPPORT edges start at a DmeStandardRoot, or at a support node that owns other support nodes.', countCypher: "MATCH (n:ForgedNode)-[r:HAS_SUPPORT]->() WHERE NOT n.role IN ['DmeStandardRoot', 'DmeSupport'] RETURN count(r) AS claimCount", expectation: 'zero' },
	// ⟪campaign P3⟫ W-C-1 gives the SIF root HAS_PROPERTY to its Questions; S3 makes HAS_OPTION_SET the one option-set edge;
	// W-B-12 (a) moves the instances to DmeInstance; W-B-4 (a) puts the judge's reason on the edge
	{ claimText: 'SIF objects own Fields by HAS_FIELD', countCypher: "MATCH (:ForgedNode {_source: 'SIF260928', role: 'DmeClass'})-[r:HAS_FIELD]->() RETURN count(r) AS claimCount", expectation: 'positive' },
	{ claimText: 'a SIF Question hangs on the standard root, which owns it by HAS_PROPERTY', countCypher: "MATCH (:ForgedNode {_source: 'SIF260928', role: 'DmeStandardRoot'})-[r:HAS_PROPERTY]->(:ForgedNode {role: 'DmeProperty'}) RETURN count(r) AS claimCount", expectation: 'positive' },
	{ claimText: 'the edge to an option set is HAS_OPTION_SET in every standard', countCypher: "MATCH ()-[r:CONSTRAINED_BY]->() RETURN count(r) AS claimCount", expectation: 'zero' },
	{ claimText: 'for SIF it is read through the Question\'s Fields', countCypher: "MATCH (:ForgedNode {_source: 'SIF260928', role: 'DmeProperty'})-[:HAS_INSTANCE]->()-[r:HAS_OPTION_SET]->(:ForgedNode {role: 'DmeOptionSet'}) RETURN count(r) AS claimCount", expectation: 'positive' },
	{ claimText: 'every SIF code set is named from the elements that use it', countCypher: "MATCH (c:ForgedNode {_source: 'SIF260928', role: 'DmeOptionSet'}) WHERE c.name IS NULL OR c.name = '' RETURN count(c) AS claimCount", expectation: 'zero' },
	{ claimText: 'They never carry mappings: the INSTANCE nodes that carry SIF\'s and PESC\'s mappings are DmeInstance', countCypher: "MATCH (:ForgedNode {role: 'DmeSupport'})-[r:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->() RETURN count(r) AS claimCount", expectation: 'zero' },
	{ claimText: 'the INSTANCE nodes that carry SIF\'s and PESC\'s mappings are DmeInstance', countCypher: "MATCH (:ForgedNode {role: 'DmeInstance'})-[r:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->() RETURN count(r) AS claimCount", expectation: 'positive' },
	{ claimText: 'mappingRationale — on judged edges, the judge\'s own stated reason', countCypher: "MATCH ()-[r:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->() WHERE r.mappingKind = 'inferred' AND r.mappingRationale IS NOT NULL RETURN count(r) AS claimCount", expectation: 'positive' },
	// ⟪S1⟫ <graph_model>
	{ claimText: "Count distinct (the element's _source, coalesce(edge.judgedSubjectStableId, element.stableId), the meaning node's stableId (never its canonicalKey, which many nodes share))", countCypher: 'MATCH (e)-[r:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->(h) WITH DISTINCT e._source AS standard, coalesce(r.judgedSubjectStableId, e.stableId) AS judged, h.stableId AS hubConceptStableId RETURN count(*) AS claimCount', expectation: 'equalsFigure', figureName: 'judgmentCount' },
	{ claimText: "Count distinct (the element's _source, coalesce(edge.judgedSubjectStableId, element.stableId), the meaning node's stableId (never its canonicalKey, which many nodes share))", countCypher: 'MATCH (e)-[r:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->(h) WITH DISTINCT coalesce(r.judgedSubjectStableId, e.stableId) AS judged, h.stableId AS hubConceptStableId RETURN count(*) AS claimCount', expectation: 'equalsFigure', figureName: 'judgmentCount' },
	{ claimText: 'never its canonicalKey, which many nodes share', countCypher: 'MATCH (h:HubReference) WITH h.canonicalKey AS sharedCanonicalKey, count(h) AS nodeCount WHERE nodeCount > 1 RETURN count(sharedCanonicalKey) AS claimCount', expectation: 'positive' },
	{ claimText: 'each copied edge names the declaration that was judged in judgedSubjectStableId', countCypher: 'MATCH ()-[r:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->() WHERE r.judgedSubjectStableId IS NOT NULL RETURN count(r) AS claimCount', expectation: 'positive' },
	{ claimText: 'Each :UsagePattern node holds a question a newcomer asks, the Cypher that answers it (cypher) and a caveat', countCypher: 'MATCH (c:UsagePattern) WHERE c.question IS NOT NULL AND c.cypher IS NOT NULL AND c.caveat IS NOT NULL RETURN count(c) AS claimCount', expectation: 'positive' },
	{ claimText: 'It is one of three kinds, held in referenceTier: term', countCypher: "MATCH (h:HubReference) WHERE h.referenceTier IS NULL OR NOT h.referenceTier IN ['term', 'property', 'value'] RETURN count(h) AS claimCount", expectation: 'zero' },
	{ claimText: 'edc:cites is a use case pointing at an element and claims no shared meaning.', countCypher: "MATCH ()-[r:DECLARED_CORRESPONDENCE {sourcePredicate: 'edc:cites'}]->() RETURN count(r) AS claimCount", expectation: 'positive' },
	{ claimText: 'edc:revisedAs links an element of one edition of a standard to the element it became in a later edition', countCypher: "MATCH ()-[r:DECLARED_CORRESPONDENCE {sourcePredicate: 'edc:revisedAs'}]->() RETURN count(r) AS claimCount", expectation: 'positive' },
	// ⟪S3⟫ <ontology_standard>
	{ claimText: 'never count them as mapped or unmapped, and expect no match edges on them', countCypher: `MATCH (card:StandardDefinition {standardKind: 'ontology'}) MATCH (n:ForgedNode {_source: card.sourceKey})-[r:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]-() RETURN count(r) AS claimCount`, expectation: 'zero' },
	{ claimText: "dme_explore with name 'edc:Judgment' returns the class", verbArgumentList: ['-explore', '--name=edc:Judgment'], expectation: 'exactlyOne', onlyWithOntology: true },
	{ claimText: 'The shape nodes are those whose labels end in NodeShape and PropertyShape', countCypher: "MATCH (card:StandardDefinition {standardKind: 'ontology'}) MATCH (n:ForgedNode {_source: card.sourceKey}) WHERE any(labelName IN labels(n) WHERE labelName ENDS WITH 'NodeShape') RETURN count(n) AS claimCount", expectation: 'positive', onlyWithOntology: true },
	{ claimText: 'The shape nodes are those whose labels end in NodeShape and PropertyShape', countCypher: "MATCH (card:StandardDefinition {standardKind: 'ontology'}) MATCH (n:ForgedNode {_source: card.sourceKey}) WHERE any(labelName IN labels(n) WHERE labelName ENDS WITH 'PropertyShape') RETURN count(n) AS claimCount", expectation: 'positive', onlyWithOntology: true },
];
const ONTOLOGY_CARD_COUNT_CYPHER = "MATCH (card:StandardDefinition {standardKind: 'ontology'}) RETURN count(card) AS ontologyCardCount";
const EXPECTATION_HOLDS_BY_NAME = {
	zero: (claimCount) => claimCount === 0,
	exactlyOne: (claimCount) => claimCount === 1,
	positive: (claimCount) => claimCount > 0,
	equalsFigure: (claimCount, figureCount) => typeof figureCount === 'number' && claimCount === figureCount,
};
// a row counts by its Cypher, or by the entries a verb returns
const claimCountFor = ({ countCypher, verbArgumentList }, callback) => {
	if (verbArgumentList) {
		harness.runVerb(verbArgumentList, (err, verbResult) => (err ? callback(err) : callback('', ((verbResult.parsedStdout || {}).entryList || []).length)));
		return;
	}
	runQuery(countCypher, {}, (err, rowList) => (err ? callback(err) : callback('', rowList[0].claimCount)));
};
const taskList = new taskListPlus();
taskList.push((args, next) => runQuery(ONTOLOGY_CARD_COUNT_CYPHER, {}, (err, rowList) => next(err, { ...args, ontologyCardCount: rowList && rowList[0].ontologyCardCount })));
PROMPT_CLAIM_LIST.forEach(({ claimText, countCypher, verbArgumentList, expectation: declaredExpectation, figureName, onlyWithOntology }) => taskList.push((args, next) => claimCountFor({ countCypher, verbArgumentList }, (err, claimCount) => {
	if (err) { next(err, args); return; }
	const expectation = onlyWithOntology && args.ontologyCardCount === 0 ? 'zero' : declaredExpectation;
	const assertClaim = (figureCount) => {
		const figureText = figureName ? `, ${figureName} ${figureCount}` : '';
		assert(`the prompt says "${claimText.slice(0, 70)}" and the graph agrees (${expectation}: ${claimCount}${figureText})`, promptText.includes(claimText) && EXPECTATION_HOLDS_BY_NAME[expectation](claimCount, figureCount));
		next('', args);
	};
	if (expectation !== 'equalsFigure') { assertClaim(); return; }
	runQuery(figureCypherFor(figureName), {}, (figureError, figureRowList) => {
		if (figureError) { next(figureError, args); return; }
		assertClaim(figureRowList[0][figureName]);
	});
})));
pipeRunner(taskList.getList(), {}, (err) => finish(err));
