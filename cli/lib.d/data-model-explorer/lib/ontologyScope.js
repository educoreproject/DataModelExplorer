'use strict';

// ontologyScope.js — how the DME keeps an ONTOLOGY standard out of the populations that mean "education data" (EDUcoreDmeOntology
// finish, phase S2, 2026-12-12; work order decision F5). EDUcore's own DME ontology is loaded as a standard (_source
// EDUcoreDmeOntology) whose nodes carry ORDINARY roles (DmeClass, DmeProperty, DmeOptionSet...), so no role test can tell them
// from a data standard's (useCaseScope.js tells use-case nodes by role; this cannot). What tells them is the standard's card:
// StandardDefinition.standardKind. The kind word is data (ontologyScopeRule.json); this module is the ONE place the DME reads it.
//
// The rule: an ontology standard is left out of default search (dme_search, dme_graph_retriever), the unmapped-field list, the
// mapping coverage figure of dme_stats and the name scans of findMappings and compareCodesets, UNLESS the caller names that
// standard (a `standard` filter that names it). On a graph that holds no ontology standard every fragment below is EMPTY TEXT,
// so every query those verbs run is byte for byte the query they ran before this module existed.
//
// Source names are read from the graph and spliced into Cypher as literals (so each caller needs no new parameter); each one
// must match SOURCE_KEY_LITERAL_PATTERN or the read is refused by name, never quoted around.
//
//   ONTOLOGY_STANDARD_KIND
//   STANDARD_CARD_LIST_CYPHER                         -> rows { sourceKey, standardKind }, one per StandardDefinition
//   ontologySourceListOf(standardCardList)            -> { ontologySourceList } | { refusalText } (pure)
//   resolveOntologySourceList(session, callback(errorText, ontologySourceList))
//   andNotOntologyNodeTextFor(variableName, ontologySourceList) -> '' | ` AND NOT <v>._source IN ['...']` (pure)
//   whereNotOntologyNodeTextFor(variableName, ontologySourceList) -> '' | ` WHERE NOT <v>._source IN ['...']` (pure; for a MATCH with no WHERE)
//   searchExcludedSourceListFor({ namedSourceList, ontologySourceList }) -> the sources a search leaves out (pure)
//   ontologySearchModeFor({ searchMode, namedSourceList, ontologySourceList }) -> the mode the search runs (pure; S3): a search
//       naming ONLY ontology standards runs searchModeWhenOntologyNamedByMode[searchMode] when the rule file maps that mode
//       (hybrid -> hybridWithText: the embedText leg finds a term by a phrase of its definition); any other search runs its mode
//
// Async style: callback(errString, result); the driver's promises are met only in ./runCypherQuery.

const { runCypherQuery } = require('./runCypherQuery');
const ontologyScopeRule = require('./ontologyScopeRule.json');

if (!ontologyScopeRule || typeof ontologyScopeRule.standardKind !== 'string' || ontologyScopeRule.standardKind === '') {
	throw new Error('ontologyScope: lib/ontologyScopeRule.json declares no standardKind; the DME cannot tell an ontology standard from a data standard');
}
const ONTOLOGY_STANDARD_KIND = ontologyScopeRule.standardKind;
const SEARCH_MODE_WHEN_ONTOLOGY_NAMED_BY_MODE = ontologyScopeRule.searchModeWhenOntologyNamedByMode;
if (!SEARCH_MODE_WHEN_ONTOLOGY_NAMED_BY_MODE || typeof SEARCH_MODE_WHEN_ONTOLOGY_NAMED_BY_MODE !== 'object' || Object.values(SEARCH_MODE_WHEN_ONTOLOGY_NAMED_BY_MODE).some((modeName) => typeof modeName !== 'string')) {
	throw new Error('ontologyScope: lib/ontologyScopeRule.json declares no searchModeWhenOntologyNamedByMode { mode: mode }; the DME cannot say how a search naming an ontology runs');
}

const STANDARD_CARD_LIST_CYPHER = 'MATCH (card:StandardDefinition) RETURN card.sourceKey AS sourceKey, card.standardKind AS standardKind ORDER BY sourceKey';

// a _source spliced into Cypher as a quoted literal: letters, digits and . _ : - only (every _source on the demo graph is of this form)
const SOURCE_KEY_LITERAL_PATTERN = /^[A-Za-z0-9._:-]+$/;

const ontologySourceListOf = (standardCardList) => {
	const incompleteCard = standardCardList.find((oneCard) => typeof oneCard.sourceKey !== 'string' || oneCard.sourceKey === '' || typeof oneCard.standardKind !== 'string' || oneCard.standardKind === '');
	if (incompleteCard) {
		return { refusalText: `a StandardDefinition lacks sourceKey or standardKind (sourceKey ${JSON.stringify(incompleteCard.sourceKey)}, standardKind ${JSON.stringify(incompleteCard.standardKind)}); whether it is an ontology cannot be told` };
	}
	const ontologySourceList = standardCardList.filter((oneCard) => oneCard.standardKind === ONTOLOGY_STANDARD_KIND).map((oneCard) => oneCard.sourceKey);
	const unquotableSource = ontologySourceList.find((sourceKey) => !SOURCE_KEY_LITERAL_PATTERN.test(sourceKey));
	if (unquotableSource !== undefined) {
		return { refusalText: `the ontology standard's sourceKey ${JSON.stringify(unquotableSource)} holds a character outside ${SOURCE_KEY_LITERAL_PATTERN}; it cannot be written into a query as a literal` };
	}
	return { ontologySourceList };
};

const resolveOntologySourceList = (session, callback) => {
	runCypherQuery(session, STANDARD_CARD_LIST_CYPHER, {}, (cardError, cardResult) => {
		if (cardError) {
			callback(`reading the StandardDefinition cards for the ontology scope failed: ${cardError}`);
			return;
		}
		const verdict = ontologySourceListOf(cardResult.records.map((oneRecord) => ({ sourceKey: oneRecord.get('sourceKey'), standardKind: oneRecord.get('standardKind') })));
		if (verdict.refusalText) {
			callback(`ontologyScope: ${verdict.refusalText}`);
			return;
		}
		callback('', verdict.ontologySourceList);
	});
};

const andNotOntologyNodeTextFor = (variableName, ontologySourceList) => {
	if (!Array.isArray(ontologySourceList)) {
		throw new Error(`ontologyScope.andNotOntologyNodeTextFor: ontologySourceList must be the list resolveOntologySourceList gives; got ${JSON.stringify(ontologySourceList)}`);
	}
	if (ontologySourceList.length === 0) {
		return '';
	}
	ontologySourceList.forEach((sourceKey) => {
		if (!SOURCE_KEY_LITERAL_PATTERN.test(sourceKey)) {
			throw new Error(`ontologyScope.andNotOntologyNodeTextFor: sourceKey ${JSON.stringify(sourceKey)} cannot be written as a literal`);
		}
	});
	return ` AND NOT ${variableName}._source IN [${ontologySourceList.map((sourceKey) => `'${sourceKey}'`).join(', ')}]`;
};
const whereNotOntologyNodeTextFor = (variableName, ontologySourceList) => andNotOntologyNodeTextFor(variableName, ontologySourceList).replace(/^ AND /, ' WHERE ');

// ⟪S3, the fifth callers⟫ for a statement that runs without first reading the cards (the Spec Viewer searches, Slack's /dme,
// the equivalents panel each build one statement): the node is no ontology standard's, judged INSIDE the statement by the cards.
// Put it where the rows are already few (after the name or role filters, behind a WITH): before a name filter over every node
// it took the Slack count from 0.36 s to 4.2 s on DEV_gb_materialize_41748_1 (measured); after one, 0.36 s. A card that lacks
// its standardKind is not refused here, unlike ontologySourceListOf: it simply is not an ontology card.
const NODE_VARIABLE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9]*$/;
const notOntologyNodeInStatementTextFor = (variableName) => {
	if (!NODE_VARIABLE_NAME_PATTERN.test(variableName)) {
		throw new Error(`ontologyScope.notOntologyNodeInStatementTextFor: ${JSON.stringify(variableName)} is not a node variable name`);
	}
	return `NOT EXISTS { MATCH (ontologyCard:StandardDefinition {standardKind: '${ONTOLOGY_STANDARD_KIND}'}) WHERE ontologyCard.sourceKey = ${variableName}._source }`;
};

// a search that names its standards searches exactly those (an ontology among them included); one that names none leaves the
// ontology standards out
const searchExcludedSourceListFor = ({ namedSourceList, ontologySourceList }) => {
	if (!Array.isArray(ontologySourceList)) {
		throw new Error(`ontologyScope.searchExcludedSourceListFor: ontologySourceList must be a list; got ${JSON.stringify(ontologySourceList)}`);
	}
	return namedSourceList ? [] : ontologySourceList.slice();
};

const ontologySearchModeFor = ({ searchMode, namedSourceList, ontologySourceList }) => {
	if (!Array.isArray(ontologySourceList)) {
		throw new Error(`ontologyScope.ontologySearchModeFor: ontologySourceList must be a list; got ${JSON.stringify(ontologySourceList)}`);
	}
	const namesOnlyOntology = Array.isArray(namedSourceList) && namedSourceList.length > 0 && namedSourceList.every((sourceName) => ontologySourceList.includes(sourceName));
	return namesOnlyOntology && Object.prototype.hasOwnProperty.call(SEARCH_MODE_WHEN_ONTOLOGY_NAMED_BY_MODE, searchMode) ? SEARCH_MODE_WHEN_ONTOLOGY_NAMED_BY_MODE[searchMode] : searchMode;
};

module.exports = Object.freeze({
	ONTOLOGY_STANDARD_KIND,
	STANDARD_CARD_LIST_CYPHER,
	SOURCE_KEY_LITERAL_PATTERN,
	ontologySourceListOf,
	resolveOntologySourceList,
	andNotOntologyNodeTextFor,
	whereNotOntologyNodeTextFor,
	notOntologyNodeInStatementTextFor,
	searchExcludedSourceListFor,
	ontologySearchModeFor,
});
