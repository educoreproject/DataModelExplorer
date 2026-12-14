#!/usr/bin/env node
'use strict';

// ontology-scope.test.js — EDUcoreDmeOntology finish, phase S2 (c), 2026-12-12: lib/ontologyScope.js, the one place the DME tells
// an ontology standard from a data standard. HERMETIC: a fixture of StandardDefinition cards (one ontology card, one data card,
// and the use-case card the demo graph carries), and a stub session for the one query the module runs.
//   (a) the ontology standard is the card whose standardKind is the rule's word; the data and use-case cards are not
//   (b) a graph with no ontology card gives an empty list, and every fragment for it is EMPTY TEXT (the byte-identity promise)
//   (c) with an ontology card, the fragment keeps that _source out, written as a literal on the caller's variable (the AND form
//       and the WHERE form, for a MATCH that has no WHERE of its own)
//   (d) a card lacking sourceKey or standardKind, and an ontology sourceKey that cannot be a literal, are refused by name
//   (e) a search that names its standards excludes nothing (an ontology named is searched); one that names none excludes the ontology
//   (f) resolveOntologySourceList reads the cards through the session and answers the list (and refuses as (d) does)
// RED TWINS, in memory (moduleTwin), each observed: kindComparedToWrongWord (the data word) -> (a), (b), (c), (d), (f), since the
// data card is then taken for the ontology and the ontology card for data; fragmentAlwaysWritten -> (b); incompleteCardAccepted
// -> (d), (f); namedSearchStillExcludes -> (e).
//
//   node cli/lib.d/data-model-explorer/test/ontology-scope.test.js

const path = require('path');
const { loadWithMutations } = require('./lib/moduleTwin');

const modulePath = path.join(__dirname, '..', 'lib', 'ontologyScope.js');
const realModule = require(modulePath);
const ruleWord = require(path.join(__dirname, '..', 'lib', 'ontologyScopeRule.json')).standardKind;

const ONTOLOGY_CARD = { sourceKey: 'EDUcoreDmeOntology', standardKind: ruleWord };
const DATA_CARD = { sourceKey: 'EdFi', standardKind: 'dataStandard' };
const USE_CASE_CARD = { sourceKey: 'UseCase', standardKind: 'useCaseCorpus' };

const stubRecordOf = (fieldByName) => ({ get: (fieldName) => fieldByName[fieldName] });
const stubSessionOf = (cardList, queryLog) => ({
	run: (cypherText, cypherParameters) => {
		queryLog.push(cypherText);
		return Promise.resolve({ records: cardList.map(stubRecordOf) });
	},
});

// each conjunct: (scopeModule, done(pass, detail)); asynchronous ones answer through done
const conjunctList = [
	['a_theOntologyIsTheCardOfTheRuleKind', (scope, done) => {
		const verdict = scope.ontologySourceListOf([DATA_CARD, ONTOLOGY_CARD, USE_CASE_CARD]);
		done(JSON.stringify(verdict) === JSON.stringify({ ontologySourceList: ['EDUcoreDmeOntology'] }), JSON.stringify(verdict));
	}],
	['b_noOntologyCardMeansEmptyFragments', (scope, done) => {
		const verdict = scope.ontologySourceListOf([DATA_CARD, USE_CASE_CARD]);
		const fragmentText = scope.andNotOntologyNodeTextFor('f', verdict.ontologySourceList || ['notResolved']) + scope.whereNotOntologyNodeTextFor('f', verdict.ontologySourceList || ['notResolved']);
		const excluded = scope.searchExcludedSourceListFor({ namedSourceList: null, ontologySourceList: verdict.ontologySourceList || ['notResolved'] });
		done(JSON.stringify(verdict.ontologySourceList) === '[]' && fragmentText === '' && excluded.length === 0, JSON.stringify({ verdict, fragmentText, excluded }));
	}],
	['c_theFragmentKeepsTheOntologyOut', (scope, done) => {
		const verdict = scope.ontologySourceListOf([ONTOLOGY_CARD, DATA_CARD]);
		const fragmentText = scope.andNotOntologyNodeTextFor('os', verdict.ontologySourceList || []);
		const whereText = scope.whereNotOntologyNodeTextFor('f', verdict.ontologySourceList || []);
		done(fragmentText === " AND NOT os._source IN ['EDUcoreDmeOntology']" && whereText === " WHERE NOT f._source IN ['EDUcoreDmeOntology']", JSON.stringify([fragmentText, whereText]));
	}],
	['d_incompleteOrUnquotableCardsAreRefusedByName', (scope, done) => {
		const noKind = scope.ontologySourceListOf([DATA_CARD, { sourceKey: 'Mystery', standardKind: null }]);
		const noSource = scope.ontologySourceListOf([{ sourceKey: '', standardKind: ruleWord }]);
		const unquotable = scope.ontologySourceListOf([{ sourceKey: "Bad'Name", standardKind: ruleWord }]);
		let fragmentThrew = false;
		try { scope.andNotOntologyNodeTextFor('n', ["x' OR true OR '"]); } catch (fragmentError) { fragmentThrew = /cannot be written as a literal/.test(fragmentError.message); }
		const pass = /lacks sourceKey or standardKind/.test(noKind.refusalText || '') && /"Mystery"/.test(noKind.refusalText || '')
			&& /lacks sourceKey or standardKind/.test(noSource.refusalText || '')
			&& /cannot be written into a query as a literal/.test(unquotable.refusalText || '')
			&& fragmentThrew;
		done(pass, JSON.stringify({ noKind, noSource, unquotable, fragmentThrew }));
	}],
	['e_aNamedSearchExcludesNothing', (scope, done) => {
		const namedExcluded = scope.searchExcludedSourceListFor({ namedSourceList: ['EDUcoreDmeOntology'], ontologySourceList: ['EDUcoreDmeOntology'] });
		const defaultExcluded = scope.searchExcludedSourceListFor({ namedSourceList: null, ontologySourceList: ['EDUcoreDmeOntology'] });
		done(namedExcluded.length === 0 && JSON.stringify(defaultExcluded) === '["EDUcoreDmeOntology"]', JSON.stringify({ namedExcluded, defaultExcluded }));
	}],
	['f_resolveReadsTheCardsThroughTheSession', (scope, done) => {
		const queryLog = [];
		scope.resolveOntologySourceList(stubSessionOf([DATA_CARD, ONTOLOGY_CARD], queryLog), (resolveError, ontologySourceList) => {
			scope.resolveOntologySourceList(stubSessionOf([{ sourceKey: 'Mystery' }], []), (refusalError) => {
				const pass = resolveError === '' && JSON.stringify(ontologySourceList) === '["EDUcoreDmeOntology"]'
					&& queryLog.length === 1 && queryLog[0] === scope.STANDARD_CARD_LIST_CYPHER
					&& /^ontologyScope: a StandardDefinition lacks sourceKey or standardKind/.test(refusalError || '');
				done(pass, JSON.stringify({ resolveError, ontologySourceList, queryLog, refusalError }));
			});
		});
	}],
];

const TWIN_LIST = [
	{ twinName: 'kindComparedToWrongWord', mutationList: [{ find: 'oneCard.standardKind === ONTOLOGY_STANDARD_KIND', replace: "oneCard.standardKind === 'dataStandard'" }], expectedRedList: ['a_theOntologyIsTheCardOfTheRuleKind', 'b_noOntologyCardMeansEmptyFragments', 'c_theFragmentKeepsTheOntologyOut', 'd_incompleteOrUnquotableCardsAreRefusedByName', 'f_resolveReadsTheCardsThroughTheSession'] },
	{ twinName: 'fragmentAlwaysWritten', mutationList: [{ find: "if (ontologySourceList.length === 0) {\n\t\treturn '';\n\t}", replace: '' }], expectedRedList: ['b_noOntologyCardMeansEmptyFragments'] },
	{ twinName: 'incompleteCardAccepted', mutationList: [{ find: 'if (incompleteCard) {', replace: 'if (false) {' }], expectedRedList: ['d_incompleteOrUnquotableCardsAreRefusedByName', 'f_resolveReadsTheCardsThroughTheSession'] },
	{ twinName: 'namedSearchStillExcludes', mutationList: [{ find: 'return namedSourceList ? [] : ontologySourceList.slice();', replace: 'return ontologySourceList.slice();' }], expectedRedList: ['e_aNamedSearchExcludesNothing'] },
];

let passedCount = 0;
let failedCount = 0;
const report = (testName, pass, detailText) => {
	if (pass) { passedCount++; console.log(`  PASS: ${testName}`); return; }
	failedCount++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

// run every conjunct against one module; callback({ conjunctName: { pass, detail } })
const runConjuncts = (scopeModule, callback) => {
	const outcomeByName = {};
	const runFrom = (conjunctIndex) => {
		if (conjunctIndex === conjunctList.length) {
			callback(outcomeByName);
			return;
		}
		const [conjunctName, conjunct] = conjunctList[conjunctIndex];
		conjunct(scopeModule, (pass, detail) => {
			outcomeByName[conjunctName] = { pass, detail };
			runFrom(conjunctIndex + 1);
		});
	};
	runFrom(0);
};

console.log('=== ontology-scope: an ontology standard is told by its card and kept out by one fragment ===');
runConjuncts(realModule, (realOutcomeByName) => {
	Object.keys(realOutcomeByName).forEach((conjunctName) => report(conjunctName, realOutcomeByName[conjunctName].pass, realOutcomeByName[conjunctName].detail));
	const runTwinFrom = (twinIndex) => {
		if (twinIndex === TWIN_LIST.length) {
			console.log(`=== ontology-scope — Results: ${passedCount} passed, ${failedCount} failed ===`);
			process.exit(failedCount === 0 ? 0 : 1);
			return;
		}
		const { twinName, mutationList, expectedRedList } = TWIN_LIST[twinIndex];
		runConjuncts(loadWithMutations({ modulePath, mutationList }), (twinOutcomeByName) => {
			const redList = Object.keys(twinOutcomeByName).filter((conjunctName) => !twinOutcomeByName[conjunctName].pass);
			report(`twin ${twinName} turns exactly ${expectedRedList.join(', ')} RED`, JSON.stringify(redList) === JSON.stringify(expectedRedList), `red: ${JSON.stringify(redList)}`);
			runTwinFrom(twinIndex + 1);
		});
	};
	runTwinFrom(0);
});
