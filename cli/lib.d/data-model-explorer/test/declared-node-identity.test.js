#!/usr/bin/env node
'use strict';

// declared-node-identity.test.js — hubGeneration phase 0b (educoreForge WORKORDER-phase0b-120426; rulings WORLDLY_CARAFE
// 2026-12-04). Since educoreForge phase 0, a PESC_LD or SEDM identity with a CEDS or CTDL term is a DECLARED_CORRESPONDENCE
// (matchBasis declaredNodeIdentity, owl:sameAs) to the hub standard's FORGED node, no longer an EXACT_MATCH to a hub card.
// HERMETIC: every verb runs through QUERY_HANDLER_BY_QUERY_TYPE on a STUB session that answers each query by its text, so
// this file proves the queries ASK for the declared channel and the payload SHAPES it by the rulings; what the Cypher
// returns on a real graph is the gate's job (phase0b gate report, both graphs). Asserted:
//   1. compareCodesets on a graph holding declared value identities: a declared row's matchType is DECLARED_CORRESPONDENCE
//      (ruling 1), never EXACT_MATCH, with no confidence; the value query reads the declared edge only for an unjudged value
//      and hands the forged node's stableId to the identity row with a null assertion (ruling 3);
//   2. declaredValueCorrespondenceCount (scoped) and graphWideDeclaredValueCorrespondenceCount travel apart from the
//      judgment counts; the verdict comes from judgments alone and its text names the declared rows (ruling 2);
//   3. unmappedFields does not list a property with a declared node identity and counts it on its own line; stats counts it
//      as mapped, on its own line, and per hub (ruling 4);
//   4. a graph with NO declared node identity answers exactly as before: no new field, the old verdict text;
//   5. ⟪rulings (b), (c), WORLDLY_CARAFE 2026-12-04⟫ findMappings: when a declared-correspondence row is a declared node
//      identity, declaredNodeIdentityCount counts it and the row unit and count unit no longer say "never mapped" (none:
//      the old words, byte for byte); stats: the mappings tally gains a DECLARED_CORRESPONDENCE line, with its note, only
//      when the graph holds declared node identities;
//   6. RED TWINS (moduleTwin) of this branch's module: each break turns its assertion red.
//
//   node cli/lib.d/data-model-explorer/test/declared-node-identity.test.js [pathToDataModelExplorerSearch.js]
//   (the optional path runs the assertions against another tree's module, e.g. origin/dev's, to watch them fail there)

const path = require('path');
const dmeDirPath = path.join(__dirname, '..');
const { loadWithMutations } = require('./lib/moduleTwin');
const { pipeRunner, taskListPlus } = new (require(path.join(dmeDirPath, '..', '..', 'node_modules', 'qtools-asynchronous-pipe-plus')))();

const searchModulePath = process.argv[2] ? path.resolve(process.argv[2]) : path.join(dmeDirPath, 'dataModelExplorerSearch.js');
const contractModulePath = path.join(path.dirname(searchModulePath), 'lib', 'toolPayloadContract.js');

let passed = 0;
let failed = 0;
const assert = (testName, condition, detailText) => {
	if (condition) { passed++; console.log(`  PASS: ${testName}`); return; }
	failed++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

// ---- the stub graph: each query answered by the FIRST responder whose pattern its text matches; every query is kept
const stubRecordOf = (fieldByName) => ({ keys: Object.keys(fieldByName), get: (fieldName) => fieldByName[fieldName] });
const NATIVE_IDENTIFIER_RESPONDER = { pattern: /MATCH \(d:StandardDefinition\) RETURN d\.sourceKey AS sourceKey, d\.nativeIdentifierPropertyName/, rowList: [] };
// ⟪EDUcoreDmeOntology finish, S2 (c)⟫ the scoped verbs read the StandardDefinition cards for the ontology scope (lib/ontologyScope.js);
// this stub graph answers that it holds no ontology standard (no card at all), so every scoped query is the one it was before
const ONTOLOGY_SCOPE_CARD_RESPONDER = { pattern: /MATCH \(card:StandardDefinition\) RETURN card\.sourceKey AS sourceKey, card\.standardKind AS standardKind/, rowList: [] };
const stubSessionOf = (responderList, queryLog) => ({
	run: (cypherText, cypherParameters) => {
		queryLog.push({ cypherText, cypherParameters });
		const responder = responderList.concat([NATIVE_IDENTIFIER_RESPONDER, ONTOLOGY_SCOPE_CARD_RESPONDER]).find((oneResponder) => oneResponder.pattern.test(cypherText));
		if (!responder) {
			return Promise.reject(new Error(`stub graph: no responder for query ${cypherText.replace(/\s+/g, ' ').slice(0, 140)}`));
		}
		return Promise.resolve({ records: responder.rowList.map(stubRecordOf) });
	},
});
const runVerbOn = (searchModule, verbName, params, responderList, callback) => {
	const queryLog = [];
	searchModule.QUERY_HANDLER_BY_QUERY_TYPE[verbName](stubSessionOf(responderList, queryLog), params, {}, (verbError, verbResult) => callback(verbError, verbResult, queryLog));
};
const queryOf = (queryLog, pattern) => queryLog.find((oneQuery) => pattern.test(oneQuery.cypherText)) || { cypherText: '', cypherParameters: {} };

const HUB_LIST_RESPONDER = { pattern: /MATCH \(h:HubDefinition\) RETURN h\.hubName AS hubName/, rowList: [
	{ hubName: 'CEDS', hubSource: 'CEDS', hubVersion: '14.0.0.0', canonicalKeyName: 'CEDS Global ID' },
	{ hubName: 'CTDL', hubSource: 'CTDL', hubVersion: 'Release 20260327', canonicalKeyName: 'CTDL term CURIE' },
] };
const AWARD_TERM_IRI = 'https://w3id.org/CEDStandards/terms/NI001668151657';
// what the value query returns on a post-phase-0 graph for one PESC_LD picklist value (shape of the Cypher's row map)
const DECLARED_VALUE_ROW = { sourceStandard: 'PESCLD', optionSetName: 'Academic Award Level Type', sourceValue: 'Certificate', matchType: 'DECLARED_CORRESPONDENCE',
	confidence: null, mappingConfidence: null, mappingKind: 'authored', mappingSource: 'bridge-declared-pescld', hubName: 'CEDS', hubValue: 'Certificate', hubValueKey: AWARD_TERM_IRI, crossStandardEquivalents: ['EdFi: Certificate'] };
const compareResponderListFor = ({ judgedCount, graphWideJudgedCount, declaredCount, graphWideDeclaredCount, valueRowList }) => [
	HUB_LIST_RESPONDER,
	{ pattern: /RETURN count\(os\) AS matchedOptionSetCount/, rowList: [{ matchedOptionSetCount: 1 }] },
	{ pattern: /AS graphWideValueTierJudgmentCount/, rowList: [{ graphWideValueTierJudgmentCount: graphWideJudgedCount }] },
	{ pattern: /AS valueTierJudgmentCount/, rowList: [{ valueTierJudgmentCount: judgedCount }] },
	{ pattern: /AS graphWideDeclaredValueCorrespondenceCount/, rowList: [{ graphWideDeclaredValueCorrespondenceCount: graphWideDeclaredCount }] },
	{ pattern: /AS declaredValueCorrespondenceCount/, rowList: [{ declaredValueCorrespondenceCount: declaredCount }] },
	{ pattern: /AS valueRowList/, rowList: [{ valueRowList, totalRowCount: valueRowList.length, valueIdentityRowList: valueRowList.map(() => ['pescld:v', AWARD_TERM_IRI, null]) }] },
];
const UNJUDGED_VALUE_ROW = { sourceStandard: 'EdFi', optionSetName: 'Sex', sourceValue: 'F', matchType: null, confidence: null, mappingConfidence: null, mappingKind: null, mappingSource: null, hubName: null, hubValue: null, hubValueKey: null, crossStandardEquivalents: [] };

const statsResponderListFor = ({ mappedProperties, declaredMappedPropertyCount, matchedByHubRowList, declaredByHubRowList, declaredNodeIdentityEdgeCount = 0 }) => [
	HUB_LIST_RESPONDER,
	{ pattern: /AS totalProperties/, rowList: [{ totalProperties: 20000, mappedProperties, declaredMappedPropertyCount, hubPropertyCount: 7 }] },
	{ pattern: /AS declaredNodeIdentityEdgeCount/, rowList: [{ declaredNodeIdentityEdgeCount }] },
	{ pattern: /WHERE type\(r\) IN \$matchEdgeTypeList/, rowList: [{ relType: 'EXACT_MATCH', count: 4930 }] },
	{ pattern: /declaredHubName AS hubName/, rowList: declaredByHubRowList },
	{ pattern: /AS mappedPropertyCount/, rowList: matchedByHubRowList },
	{ pattern: /./, rowList: [] },
];

// ⟪ruling (b)⟫ findMappings on a stub graph: one mapping row, and one declared-correspondence row that is (or is not) a declared node identity
const findMappingsResponderListFor = (declaredNodeIdentityCount) => [
	HUB_LIST_RESPONDER,
	{ pattern: /MATCH \(d:StandardDefinition\) RETURN d\.sourceKey AS sourceKey, d\.nativeIdentifierPropertyName/, rowList: [{ sourceKey: 'CEDS', nativeIdentifierPropertyName: 'cedsId' }, { sourceKey: 'CTDL', nativeIdentifierPropertyName: 'uri' }, { sourceKey: 'PESCLD', nativeIdentifierPropertyName: null }] },
	{ pattern: /AS matchedNodeCount/, rowList: [{ matchedNodeCount: 1, instancePathMatchedNodeCount: 0 }] },
	{ pattern: /RETURN rowHub, rowRelation, rowStandard/, rowList: [] },
	{ pattern: /AS matchedInstanceCount/, rowList: [] },
	{ pattern: /hub\.canonicalKey IN \$toIdList/, rowList: [] },
	{ pattern: /AS declaredCorrespondenceList/, rowList: [{ declaredCorrespondenceList: [{ sourceStandard: 'PESCLD', subjectName: 'Academic Program Name', subjectStableId: 'pescld:shape/AcademicProgramShape/ceterms:name',
		sourcePredicate: 'owl:sameAs', declaredBy: 'PESCLD', targetStandard: 'CTDL', objectName: 'Name', objectStableId: 'ceterms:name', objectKind: 'DmeProperty' }], declaredCorrespondenceCount: 1, declaredNodeIdentityCount }] },
];

// ---- the assertions, run against one module (this branch's, a twin, or another tree's)

const DECLARED_TEXT_PATTERN = /18 row\(s\) carry matchType DECLARED_CORRESPONDENCE/;
const NOT_JUDGED_TEXT = "This build contains no value-level judgments (0 match edges leave an option value); matchType null means NOT JUDGED, not 'does not align'.";

const compareDeclaredCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'compareCodesets', { name: 'Academic Award Level Type', reportRowStableIdList: () => {} },
	compareResponderListFor({ judgedCount: 0, graphWideJudgedCount: 0, declaredCount: 18, graphWideDeclaredCount: 140, valueRowList: [DECLARED_VALUE_ROW] }), (verbError, payload, queryLog) => {
		const answer = payload || {};
		const valueRow = (answer.valueRowList || [])[0] || {};
		const valueQuery = queryOf(queryLog, /AS valueRowList/);
		const results = {
			ruling1Row: !verbError && valueRow.matchType === 'DECLARED_CORRESPONDENCE' && valueRow.confidence === null && !('mappingConfidence' in valueRow) && valueRow.hubName === 'CEDS' && valueRow.hubValue === 'Certificate' && valueRow.hubValueKey === AWARD_TERM_IRI && valueRow.mappingKind === 'authored',
			ruling1Query: /OPTIONAL MATCH \(v\)-\[declaredEdge:DECLARED_CORRESPONDENCE\]->\(declaredTarget:ForgedNode\)\s+WHERE m IS NULL AND \(declaredEdge\.matchBasis = \$declaredNodeIdentityMatchBasis AND declaredTarget\._source IN \$hubSourceList\)/.test(valueQuery.cypherText)
				&& valueQuery.cypherParameters.declaredNodeIdentityMatchBasis === 'declaredNodeIdentity' && JSON.stringify(valueQuery.cypherParameters.hubNameBySource) === '{"CEDS":"CEDS","CTDL":"CTDL"}'
				&& /matchType: CASE WHEN declaredEdge IS NULL THEN type\(m\) ELSE type\(declaredEdge\) END/.test(valueQuery.cypherText),
			ruling3Identity: valueQuery.cypherText.includes('collect([v.stableId, CASE WHEN declaredEdge IS NULL THEN hub.stableId ELSE declaredTarget.stableId END, m.assertionId])'),
			ruling2Counts: answer.verdict === 'valuesNotJudgedInThisBuild' && answer.valueTierJudgmentCount === 0 && answer.graphWideValueTierJudgmentCount === 0 && answer.declaredValueCorrespondenceCount === 18 && answer.graphWideDeclaredValueCorrespondenceCount === 140,
			ruling2Text: typeof answer.verdictText === 'string' && answer.verdictText.startsWith(NOT_JUDGED_TEXT) && DECLARED_TEXT_PATTERN.test(answer.verdictText),
			equivalentsShown: Array.isArray(valueRow.crossStandardEquivalents) && valueRow.crossStandardEquivalents[0] === 'EdFi: Certificate',
		};
		assert(`${label} ruling 1: a declared row's matchType is DECLARED_CORRESPONDENCE (hubName, hubValue, hubValueKey from the forged node; no confidence)`, results.ruling1Row, verbError || JSON.stringify(valueRow));
		assert(`${label} ruling 1: the value query reads a declared node identity (matchBasis, hub standards) only for an UNJUDGED value`, results.ruling1Query, valueQuery.cypherText.replace(/\s+/g, ' ').slice(0, 200));
		assert(`${label} ruling 3: the identity row is [value, forged node stableId, null assertion] for a declared row`, results.ruling3Identity);
		assert(`${label} ruling 2: verdict from judgments alone (valuesNotJudgedInThisBuild); declared counts apart (scoped 18, graph-wide 140)`, results.ruling2Counts, JSON.stringify({ verdict: answer.verdict, valueTierJudgmentCount: answer.valueTierJudgmentCount, declaredValueCorrespondenceCount: answer.declaredValueCorrespondenceCount, graphWideDeclaredValueCorrespondenceCount: answer.graphWideDeclaredValueCorrespondenceCount }));
		assert(`${label} ruling 2: verdictText keeps the not-judged sentence and names the 18 declared rows`, results.ruling2Text, answer.verdictText);
		assert(`${label} crossStandardEquivalents shown when the graph holds declared value identities (no value judgment)`, results.equivalentsShown, JSON.stringify(valueRow.crossStandardEquivalents));
		callback('', results);
	});

const compareJudgedPlusDeclaredCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'compareCodesets', { name: 'Award' },
	compareResponderListFor({ judgedCount: 2, graphWideJudgedCount: 5, declaredCount: 18, graphWideDeclaredCount: 18, valueRowList: [DECLARED_VALUE_ROW] }), (verbError, payload) => {
		const answer = payload || {};
		const isRight = !verbError && answer.verdict === 'judged' && typeof answer.verdictText === 'string' && DECLARED_TEXT_PATTERN.test(answer.verdictText) && !/NOT JUDGED/.test(answer.verdictText);
		assert(`${label} ruling 2: a judged set says judged, and its verdictText names only the declared rows`, isRight, verbError || JSON.stringify({ verdict: answer.verdict, verdictText: answer.verdictText }));
		callback('', isRight);
	});

const compareNoDeclaredCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'compareCodesets', { name: 'Sex' },
	compareResponderListFor({ judgedCount: 0, graphWideJudgedCount: 0, declaredCount: 0, graphWideDeclaredCount: 0, valueRowList: [UNJUDGED_VALUE_ROW] }), (verbError, payload) => {
		const answer = payload || {};
		const valueRow = (answer.valueRowList || [])[0] || {};
		const isRight = !verbError && JSON.stringify(Object.keys(answer)) === JSON.stringify(['verdict', 'verdictText', 'valueTierJudgmentCount', 'graphWideValueTierJudgmentCount', 'matchedOptionSetCount', 'valueRowList', 'totalRowCount', 'returnedRowCount', 'truncatedRowCount', 'rowUnit', 'hubList'])
			&& answer.verdictText === NOT_JUDGED_TEXT && !('crossStandardEquivalents' in valueRow);
		assert(`${label} no declared identity in the graph: the answer's fields, verdictText and rows are exactly as before`, isRight, verbError || JSON.stringify(Object.keys(answer)));
		callback('', isRight);
	});

const unmappedCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'unmappedFields', { standard: 'PESCLD', limit: '20' }, [
	HUB_LIST_RESPONDER,
	{ pattern: /RETURN DISTINCT n\._source AS source/, rowList: [{ source: 'PESCLD' }, { source: 'CEDS' }] },
	{ pattern: /AS unmappedRowList/, rowList: [{ unmappedRowList: [], totalRowCount: 125, unmappedStableIdList: [], declaredMappedPropertyCount: 77 }] },
	{ pattern: /./, rowList: [] },
], (verbError, payload, queryLog) => {
	const answer = payload || {};
	const unmappedQuery = queryOf(queryLog, /AS unmappedRowList/);
	const results = {
		ruling4Query: /WITH f, EXISTS \{ MATCH \(f\)-\[:HAS_INSTANCE\*0\.\.1\]->\(:ForgedNode\)-\[declaredEdge:DECLARED_CORRESPONDENCE\]->\(declaredTarget:ForgedNode\)/.test(unmappedQuery.cypherText)
			&& /collect\(CASE WHEN NOT hasDeclaredNodeIdentity THEN \{/.test(unmappedQuery.cypherText) && unmappedQuery.cypherParameters.declaredNodeIdentityMatchBasis === 'declaredNodeIdentity',
		ruling4Line: !verbError && answer.declaredMappedPropertyCount === 77 && typeof answer.declaredMappedPropertyNote === 'string' && answer.totalRowCount === 125,
	};
	assert(`${label} ruling 4: unmappedFields leaves out a property with a declared node identity (on itself or an instance)`, results.ruling4Query, unmappedQuery.cypherText.replace(/\s+/g, ' ').slice(0, 200));
	assert(`${label} ruling 4: unmappedFields reports the declared-alone properties on their own line (declaredMappedPropertyCount 77, with its note)`, results.ruling4Line, verbError || JSON.stringify(answer).slice(0, 300));
	callback('', results);
});

const unmappedNoDeclaredCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'unmappedFields', { limit: '5' }, [
	HUB_LIST_RESPONDER,
	{ pattern: /AS unmappedRowList/, rowList: [{ unmappedRowList: [], totalRowCount: 0, unmappedStableIdList: [], declaredMappedPropertyCount: 0 }] },
	{ pattern: /./, rowList: [] },
], (verbError, payload) => {
	const answer = payload || {};
	const isRight = !verbError && !('declaredMappedPropertyCount' in answer) && !('declaredMappedPropertyNote' in answer);
	assert(`${label} no declared identity: unmappedFields carries no declared field`, isRight, verbError || JSON.stringify(Object.keys(answer)));
	callback('', isRight);
});

const statsCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'stats', {}, statsResponderListFor({ mappedProperties: 9046, declaredMappedPropertyCount: 235,
	matchedByHubRowList: [{ hubName: 'CEDS', mappedPropertyCount: 6000 }, { hubName: 'CTDL', mappedPropertyCount: 3000 }], declaredByHubRowList: [{ hubName: 'CEDS', declaredMappedPropertyCount: 225 }, { hubName: 'CTDL', declaredMappedPropertyCount: 13 }] }), (verbError, payload, queryLog) => {
	const coverage = (payload || {}).coverage || {};
	const coverageQuery = queryOf(queryLog, /AS totalProperties/);
	const results = {
		ruling4Query: /AND \(isMapped OR hasDeclaredNodeIdentity\) THEN 1 END\) AS mappedProperties/.test(coverageQuery.cypherText) && /AND hasDeclaredNodeIdentity AND NOT isMapped THEN 1 END\) AS declaredMappedPropertyCount/.test(coverageQuery.cypherText),
		ruling4Line: !verbError && coverage.mappedProperties === 9046 && coverage.declaredMappedPropertyCount === 235 && typeof coverage.declaredMappedPropertyNote === 'string',
		ruling4ByHub: JSON.stringify(coverage.mappedPropertyCountByHub) === '{"CEDS":6225,"CTDL":3013}' && JSON.stringify(coverage.declaredMappedPropertyCountByHub) === '{"CEDS":225,"CTDL":13}',
	};
	assert(`${label} ruling 4: stats counts a declared node identity as mapped and the declared-alone properties apart (in the coverage query)`, results.ruling4Query, coverageQuery.cypherText.replace(/\s+/g, ' ').slice(0, 300));
	assert(`${label} ruling 4: stats mappedProperties 9046 with declaredMappedPropertyCount 235 on its own line`, results.ruling4Line, verbError || JSON.stringify(coverage));
	assert(`${label} ruling 4: per hub, the declared-alone properties are added to mappedPropertyCountByHub and named in declaredMappedPropertyCountByHub`, results.ruling4ByHub, JSON.stringify({ mappedPropertyCountByHub: coverage.mappedPropertyCountByHub, declaredMappedPropertyCountByHub: coverage.declaredMappedPropertyCountByHub }));
	callback('', results);
});

const statsNoDeclaredCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'stats', {}, statsResponderListFor({ mappedProperties: 4, declaredMappedPropertyCount: 0,
	matchedByHubRowList: [{ hubName: 'CEDS', mappedPropertyCount: 4 }], declaredByHubRowList: [] }), (verbError, payload) => {
	const coverage = (payload || {}).coverage || {};
	const isRight = !verbError && JSON.stringify(Object.keys(coverage)) === JSON.stringify(['totalProperties', 'mappedProperties', 'hubPropertyCount', 'hubPolicy', 'hubStandardList', 'mappedPropertyCountByHub'])
		&& JSON.stringify(coverage.mappedPropertyCountByHub) === '{"CEDS":4,"CTDL":0}';
	assert(`${label} no declared identity: stats coverage has exactly its old fields and counts`, isRight, verbError || JSON.stringify(coverage));
	callback('', isRight);
});

const findMappingsDeclaredCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'findMappings', { name: 'Academic Program Name' }, findMappingsResponderListFor(1), (verbError, payload, queryLog) => {
	const answer = payload || {};
	const declaredQuery = queryOf(queryLog, /AS declaredCorrespondenceList/);
	const contract = require(contractModulePath);
	const results = {
		rulingBQuery: /count\(CASE WHEN declaredEdge\.matchBasis = \$declaredNodeIdentityMatchBasis THEN 1 END\) AS declaredNodeIdentityCount/.test(declaredQuery.cypherText) && declaredQuery.cypherParameters.declaredNodeIdentityMatchBasis === 'declaredNodeIdentity',
		rulingBText: !verbError && answer.declaredNodeIdentityCount === 1 && typeof answer.declaredCorrespondenceRowUnit === 'string' && !/never count it as mapped/.test(answer.declaredCorrespondenceRowUnit)
			&& /count as MAPPED, by declaration and never as judged/.test(answer.declaredCorrespondenceRowUnit) && /never an 'authored mapping'/.test(answer.declaredCorrespondenceRowUnit),
		rulingBCountUnit: !verbError && !!answer.countUnitByField && !/NOT mappings/.test(answer.countUnitByField.declaredCorrespondenceCount) && /count as mapped in stats and unmappedFields/.test(answer.countUnitByField.declaredCorrespondenceCount)
			&& JSON.stringify(Object.keys(answer.countUnitByField)) === JSON.stringify(Object.keys(contract.FIND_MAPPINGS_COUNT_UNIT_BY_FIELD)),
	};
	assert(`${label} ruling (b): the declared-correspondence query counts declared node identities (matchBasis bound, not inlined)`, results.rulingBQuery, declaredQuery.cypherText.replace(/\s+/g, ' ').slice(-260));
	assert(`${label} ruling (b): with a declared node identity row, declaredNodeIdentityCount 1 and the row unit no longer says never mapped`, results.rulingBText, verbError || JSON.stringify({ declaredNodeIdentityCount: answer.declaredNodeIdentityCount, rowUnit: answer.declaredCorrespondenceRowUnit }));
	assert(`${label} ruling (b): the count unit of declaredCorrespondenceCount no longer says NOT mappings (same table keys)`, results.rulingBCountUnit, verbError || JSON.stringify((answer.countUnitByField || {}).declaredCorrespondenceCount));
	callback('', results);
});

const findMappingsNoDeclaredCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'findMappings', { name: 'Federal Grant' }, findMappingsResponderListFor(0), (verbError, payload) => {
	const answer = payload || {};
	const contract = require(contractModulePath);
	const isRight = !verbError && !('declaredNodeIdentityCount' in answer) && answer.declaredCorrespondenceRowUnit === contract.DECLARED_CORRESPONDENCE_ROW_UNIT_TEXT
		&& JSON.stringify(answer.countUnitByField) === JSON.stringify(contract.FIND_MAPPINGS_COUNT_UNIT_BY_FIELD);
	assert(`${label} no declared node identity row: findMappings keeps the old row unit, count units and fields`, isRight, verbError || JSON.stringify({ keys: Object.keys(answer).filter((fieldName) => /declared/.test(fieldName)), rowUnit: answer.declaredCorrespondenceRowUnit }));
	callback('', isRight);
});

// ⟪ruling (c)⟫ stats' mappings tally: a DECLARED_CORRESPONDENCE line beside EXACT_MATCH, counted by the declared-node-identity predicate
const statsTallyCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'stats', {}, statsResponderListFor({ mappedProperties: 9046, declaredMappedPropertyCount: 235,
	matchedByHubRowList: [{ hubName: 'CEDS', mappedPropertyCount: 6000 }], declaredByHubRowList: [], declaredNodeIdentityEdgeCount: 454 }), (verbError, payload, queryLog) => {
	const mappings = (payload || {}).mappings || {};
	const tallyQuery = queryOf(queryLog, /AS declaredNodeIdentityEdgeCount/);
	const results = {
		rulingCQuery: /\[declaredEdge:DECLARED_CORRESPONDENCE\]->\(declaredTarget:ForgedNode\) WHERE \(declaredEdge\.matchBasis = \$declaredNodeIdentityMatchBasis AND declaredTarget\._source IN \$hubSourceList\)/.test(tallyQuery.cypherText)
			&& JSON.stringify(tallyQuery.cypherParameters.hubSourceList) === '["CEDS","CTDL"]',
		rulingCLine: !verbError && mappings.DECLARED_CORRESPONDENCE === 454 && typeof mappings.declaredCorrespondenceNote === 'string' && /never judgments/.test(mappings.declaredCorrespondenceNote)
			&& JSON.stringify(Object.keys(mappings)) === '["EXACT_MATCH","DECLARED_CORRESPONDENCE","declaredCorrespondenceNote","otherMatchEdgeCountByType"]',
	};
	assert(`${label} ruling (c): stats counts the declared node identity edges by the shared predicate`, results.rulingCQuery, tallyQuery.cypherText.replace(/\s+/g, ' ').slice(0, 260));
	assert(`${label} ruling (c): the mappings tally carries DECLARED_CORRESPONDENCE 454 beside EXACT_MATCH, with its note`, results.rulingCLine, verbError || JSON.stringify(mappings));
	callback('', results);
});

const statsTallyNoDeclaredCheck = (searchModule, label, callback) => runVerbOn(searchModule, 'stats', {}, statsResponderListFor({ mappedProperties: 4, declaredMappedPropertyCount: 0,
	matchedByHubRowList: [{ hubName: 'CEDS', mappedPropertyCount: 4 }], declaredByHubRowList: [], declaredNodeIdentityEdgeCount: 0 }), (verbError, payload) => {
	const mappings = (payload || {}).mappings || {};
	const isRight = !verbError && JSON.stringify(Object.keys(mappings)) === '["EXACT_MATCH","otherMatchEdgeCountByType"]';
	assert(`${label} no declared node identity: the mappings tally has exactly its old lines`, isRight, verbError || JSON.stringify(mappings));
	callback('', isRight);
});

const verdictTextCheck = (contract, label) => {
	const verdictTextOf = contract.compareCodesetsVerdictTextOf;
	const isRight = typeof verdictTextOf === 'function'
		&& verdictTextOf({ verdict: 'judged', matchedOptionSetCount: 2, graphWideValueTierJudgmentCount: 9, declaredValueCorrespondenceCount: 0 }) === undefined
		&& verdictTextOf({ verdict: 'noValueJudgments', matchedOptionSetCount: 2, graphWideValueTierJudgmentCount: 9, declaredValueCorrespondenceCount: 0 }) === contract.COMPARE_CODESETS_VERDICT_TEXT_BY_VERDICT.noValueJudgments.replace('{matchedOptionSetCount}', '2').replace('{graphWideValueTierJudgmentCount}', '9');
	let refusesBadCount = false;
	if (typeof verdictTextOf === 'function') {
		try { verdictTextOf({ verdict: 'judged', matchedOptionSetCount: 1, graphWideValueTierJudgmentCount: 1, declaredValueCorrespondenceCount: undefined }); } catch (refusal) { refusesBadCount = true; }
	}
	assert(`${label} the verdict text without declared rows is the old text (judged: none), and an absent declared count is refused, not defaulted`, isRight && refusesBadCount);
	return isRight && refusesBadCount;
};

const runAllChecks = (searchModule, contract, label, callback) => {
	const taskList = new taskListPlus();
	const resultByCheck = {};
	[['compareDeclared', compareDeclaredCheck], ['compareJudgedPlusDeclared', compareJudgedPlusDeclaredCheck], ['compareNoDeclared', compareNoDeclaredCheck],
		['unmapped', unmappedCheck], ['unmappedNoDeclared', unmappedNoDeclaredCheck], ['stats', statsCheck], ['statsNoDeclared', statsNoDeclaredCheck],
		['findMappingsDeclared', findMappingsDeclaredCheck], ['findMappingsNoDeclared', findMappingsNoDeclaredCheck], ['statsTally', statsTallyCheck], ['statsTallyNoDeclared', statsTallyNoDeclaredCheck]].forEach(([checkName, checkFunction]) => {
		taskList.push((args, next) => checkFunction(searchModule, label, (checkError, checkResult) => {
			resultByCheck[checkName] = checkResult;
			next(checkError, args);
		}));
	});
	pipeRunner(taskList.getList(), {}, (pipeError) => {
		resultByCheck.verdictText = verdictTextCheck(contract, label);
		callback(pipeError, resultByCheck);
	});
};

// ---- the red twins: one break each, of this branch's module; each must turn its named assertion red
const twinOf = (modulePath, mutationList) => loadWithMutations({ modulePath, mutationList: [{ find: '#!/usr/bin/env node\n', replace: '' }, ...mutationList] });
const TWIN_LIST = [
	{ twinName: 'the declared OPTIONAL MATCH dropped', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.compareDeclared && !resultByCheck.compareDeclared.ruling1Query,
		mutationList: [{ find: '\t\t\tOPTIONAL MATCH (v)-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode)\n\t\t\tWHERE m IS NULL AND ${declaredNodeIdentityPredicateTextFor(\'declaredEdge\', \'declaredTarget\')}\n', replace: '\t\t\tWITH os, v, m, hub, cv, crossStandardEquivalents, null AS declaredEdge, null AS declaredTarget\n' }] },
	{ twinName: 'the identity row keeps the card stableId for a declared row', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.compareDeclared && !resultByCheck.compareDeclared.ruling3Identity,
		mutationList: [{ find: 'collect([v.stableId, CASE WHEN declaredEdge IS NULL THEN hub.stableId ELSE declaredTarget.stableId END, m.assertionId])', replace: 'collect([v.stableId, hub.stableId, m.assertionId])' }] },
	{ twinName: 'the declared counts always shown', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.compareNoDeclared === false,
		mutationList: [{ find: '...(graphDeclaresValues ? { declaredValueCorrespondenceCount, graphWideDeclaredValueCorrespondenceCount } : {}),', replace: 'declaredValueCorrespondenceCount, graphWideDeclaredValueCorrespondenceCount,' }] },
	{ twinName: 'the declared count folded into the judgment count (verdict judged)', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.compareDeclared && !resultByCheck.compareDeclared.ruling2Counts,
		mutationList: [{ find: 'const verdict = compareCodesetsVerdictOf({ valueTierJudgmentCount, graphWideValueTierJudgmentCount });', replace: 'const verdict = compareCodesetsVerdictOf({ valueTierJudgmentCount: valueTierJudgmentCount + declaredValueCorrespondenceCount, graphWideValueTierJudgmentCount });' }] },
	{ twinName: 'unmappedFields lists declared properties again', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.unmapped && !resultByCheck.unmapped.ruling4Query,
		mutationList: [{ find: 'WITH collect(CASE WHEN NOT hasDeclaredNodeIdentity THEN { standard: f._source,', replace: 'WITH collect(CASE WHEN true THEN { standard: f._source,' }] },
	{ twinName: 'stats per hub without the declared-alone properties', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.stats && !resultByCheck.stats.ruling4ByHub,
		mutationList: [{ find: '[hubName, matchedPropertyCountByHub[hubName] + declaredMappedPropertyCountByHub[hubName]]', replace: '[hubName, matchedPropertyCountByHub[hubName]]' }] },
	{ twinName: 'stats mappedProperties without declared identities', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.stats && !resultByCheck.stats.ruling4Query,
		mutationList: [{ find: 'AND (isMapped OR hasDeclaredNodeIdentity) THEN 1 END) AS mappedProperties', replace: 'AND isMapped THEN 1 END) AS mappedProperties' }] },
	{ twinName: 'ruling (b): the row unit always the old text', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.findMappingsDeclared && !resultByCheck.findMappingsDeclared.rulingBText,
		mutationList: [{ find: 'declaredNodeIdentityCount > 0 ? DECLARED_CORRESPONDENCE_WITH_NODE_IDENTITY_ROW_UNIT_TEXT : DECLARED_CORRESPONDENCE_ROW_UNIT_TEXT', replace: 'DECLARED_CORRESPONDENCE_ROW_UNIT_TEXT' }] },
	{ twinName: 'ruling (b): the count unit table never reworded', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.findMappingsDeclared && !resultByCheck.findMappingsDeclared.rulingBCountUnit,
		mutationList: [{ find: "countUnitByField: findMappingsCountUnitByFieldFor(toNumber(args.declaredCorrespondenceResult.records[0].get('declaredNodeIdentityCount'))),", replace: 'countUnitByField: findMappingsCountUnitByFieldFor(0),' }] },
	{ twinName: 'ruling (c): the DECLARED_CORRESPONDENCE tally line dropped', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.statsTally && !resultByCheck.statsTally.rulingCLine,
		mutationList: [{ find: 'if (declaredNodeIdentityEdgeCount > 0) {', replace: 'if (false) {' }] },
	{ twinName: 'ruling (c): the tally line shown with no declared node identity', modulePath: searchModulePath, expectRed: (resultByCheck) => resultByCheck.statsTallyNoDeclared === false,
		mutationList: [{ find: 'if (declaredNodeIdentityEdgeCount > 0) {', replace: 'if (declaredNodeIdentityEdgeCount >= 0) {' }] },
];

console.log('\n=== hubGeneration phase 0b: DME readers see declared node identities ===\n');
console.log(`module under test: ${searchModulePath}`);
const realSearchModule = require(searchModulePath);
const realContract = require(contractModulePath);
runAllChecks(realSearchModule, realContract, '[module]', (realError) => {
	if (realError) { failed++; console.log(`  FAIL: ${realError}`); }
	if (process.argv[2]) {
		console.log(`\n=== Results: ${passed} passed, ${failed} failed (no twins: an outside module was named) ===\n`);
		process.exit(failed > 0 ? 1 : 0);
	}
	console.log('\n- red twins');
	const twinTaskList = new taskListPlus();
	TWIN_LIST.forEach((oneTwin) => {
		twinTaskList.push((args, next) => {
			const twinModule = twinOf(oneTwin.modulePath, oneTwin.mutationList);
			const passedBefore = passed;
			const failedBefore = failed;
			console.log(`  (twin: ${oneTwin.twinName})`);
			runAllChecks(twinModule, realContract, '    [twin]', (twinError, resultByCheck) => {
				const twinFailedCount = failed - failedBefore;
				passed = passedBefore;
				failed = failedBefore;
				assert(`RED TWIN '${oneTwin.twinName}' turns its assertion red`, !twinError && twinFailedCount > 0 && oneTwin.expectRed(resultByCheck), twinError || `${twinFailedCount} red`);
				next('', args);
			});
		});
	});
	pipeRunner(twinTaskList.getList(), {}, (twinPipeError) => {
		if (twinPipeError) { failed++; console.log(`  FAIL: ${twinPipeError}`); }
		console.log(`\n=== hubGeneration phase 0b declared node identities — Results: ${passed} passed, ${failed} failed ===\n`);
		process.exit(failed > 0 ? 1 : 0);
	});
});
