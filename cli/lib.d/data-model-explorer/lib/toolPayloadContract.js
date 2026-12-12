// ⟪ctdlHub P7, ruling SCARLET_ARROW 2026-10-21⟫ DECLARED_CORRESPONDENCE carries a standard's own published cross-IRI assertion
// (owl:equivalentClass, skos:relatedMatch, owl:equivalentProperty …) verbatim. It is NOT a match edge: findMappings and
// explore list it APART, in declaredCorrespondenceList, outside every mapping row and total, never labelled a match.
// focusMatchText is a Cypher WHERE over the variable focus (the nodes the verb matched); each row is one edge, subject
// to object as published, either direction from the focus.
const DECLARED_CORRESPONDENCE_EDGE_TYPE = 'DECLARED_CORRESPONDENCE';
const DECLARED_CORRESPONDENCE_LIST_CAP = 50;
const DECLARED_CORRESPONDENCE_ROW_UNIT_TEXT = "a DECLARED CORRESPONDENCE: one standard's own published assertion relating its term to another standard's (sourcePredicate quoted verbatim). NOT a mapping: never report it as EXACT/CLOSE/BROAD/NARROW, never compose it with a match edge, never count it as mapped. Its edge's mappingKind 'authored' names who published the statement: it is a published statement, never a mapping and never an 'authored mapping'";
const declaredCorrespondenceCypherFor = (focusMatchText) => `
	MATCH (focus:ForgedNode) WHERE ${focusMatchText}
	MATCH (focus)-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]-(:ForgedNode)
	WITH DISTINCT declaredEdge
	WITH startNode(declaredEdge) AS subject, declaredEdge, endNode(declaredEdge) AS object
	ORDER BY subject._source, subject.name, declaredEdge.sourcePredicate, object._source, object.name, object.stableId
	WITH collect({ sourceStandard: subject._source, subjectName: subject.name, subjectStableId: subject.stableId,
	               sourcePredicate: declaredEdge.sourcePredicate, declaredBy: declaredEdge.declaredBy,
	               targetStandard: object._source, objectName: object.name, objectStableId: object.stableId, objectKind: object.role }) AS correspondenceList,
	     count(CASE WHEN declaredEdge.matchBasis = $declaredNodeIdentityMatchBasis THEN 1 END) AS declaredNodeIdentityCount
	RETURN correspondenceList[..$declaredCorrespondenceCap] AS declaredCorrespondenceList, size(correspondenceList) AS declaredCorrespondenceCount, declaredNodeIdentityCount`;

'use strict';

// toolPayloadContract.js — the ONE declaration of what every dme_* verb returns (CONTRACTS-declared-100626 §14; W-D-1,
// campaign P0, 2026-10-06). Read by the verbs (dataModelExplorerSearch.js), by provider.json's description gate and by
// test/tool-payload-contract.test.js. Pure data plus one pure builder; nothing here touches Neo4j.
//
// A REFUSAL is a correct answer about the INPUT (an empty argument, a mode that cannot run, a query that is not read-only,
// a verb asked for what the build does not hold). It is written to STDOUT as JSON with exit 0, so askMilo receives it as a
// tool_result it can quote (supervisor ruling 1, 2026-10-06). An ERROR (the tool could not run: no embedder, no vector
// index, Neo4j down, a failing query) stays on stderr with exit 1 and reaches askMilo as is_error — ruling C unchanged.
//
// P0 declared the refusal half and the row-list field names. P1 (W-D-2..W-D-21, W-E-1..W-E-3) emits the list envelope
// (LIST_ENVELOPE_FIELD_LIST) from every list verb, each totalRowCount from the verb's own counting Cypher, and declares
// here every list, cap and rule the verbs, the Slack card and the askMilo report read.

const REFUSAL_FIELD_LIST = Object.freeze(['refusedByName', 'refusalName', 'reason', 'validValueList']); // validValueList optional
const LIST_ENVELOPE_FIELD_LIST = Object.freeze(['totalRowCount', 'returnedRowCount', 'truncatedRowCount', 'rowUnit']);
const REFUSAL_CHANNEL = 'stdout-json-exit-0';
const ERROR_CHANNEL = 'stderr-exit-1';
const LIVE_SOURCE_LIST_CYPHER = 'MATCH (n:ForgedNode) WHERE n._source IS NOT NULL RETURN DISTINCT n._source AS source ORDER BY source';

// verb -> the field its rows live under and the refusals it may answer, by name. Every verb may answer unknownFlag: the
// CLI refuses a flag, switch or argument VERB_INPUT_CONTRACT does not give the verb (W-D-20).
const VERB_PAYLOAD_CONTRACT = Object.freeze({
	// ⟪campaign P2, V2-C28⟫ the two vector verbs also answer graphEmbeddingContract's refusals (the passport and the embedder)
	// ⟪lane BM25⟫ and, for a mode with a keyword leg, fulltextIndexAbsent (hybridRetrieval.checkFulltextIndex)
	search: Object.freeze({ rowUnitText: 'a node a search leg found (keyword BM25 and/or vector, per searchMode): one row per node, best fused rank first', rowListFieldName: 'resultList', refusalNameList: Object.freeze(['unknownFlag', 'emptyQuery', 'invalidSearchMode', 'unknownStandard', 'passportAbsent', 'passportShapeNotRecognised', 'graphContractMismatch', 'graphHasNoVectors', 'embedderMismatch', 'vectorIndexNotInPassport', 'fulltextIndexAbsent']) }),
	graphRetriever: Object.freeze({ rowUnitText: 'a node a search leg found (keyword BM25 and/or vector, per searchMode), with its traversal context: one row per hit node, best fused rank first', rowListFieldName: 'hitList', refusalNameList: Object.freeze(['unknownFlag', 'emptyQuery', 'invalidLimit', 'invalidSearchMode', 'traversalModeRemoved', 'passportAbsent', 'passportShapeNotRecognised', 'graphContractMismatch', 'graphHasNoVectors', 'embedderMismatch', 'vectorIndexNotInPassport', 'fulltextIndexAbsent']) }),
	findMappings: Object.freeze({ rowUnitText: "a mapping VIEW: one row per (direction, element, hub tuple, relation, via-relation). Rows are not edges: one graph edge can be more than one row (as 'incoming' through the hub leaf AND as 'equivalent' through another matched element), and an instanced element (SIF Question, PESC element) is ONE row for all of its instances. hubTupleSummaryList counts the edges and the elements", rowListFieldName: 'mappingRowList', refusalNameList: Object.freeze(['unknownFlag', 'emptyName', 'nothingMatched', 'nativeIdentifierUnstamped', 'nativeIdentifierDeclarationInvalid']) }),
	compareCodesets: Object.freeze({ rowUnitText: 'an option value of a matched option set: one row per value', rowListFieldName: 'valueRowList', refusalNameList: Object.freeze(['unknownFlag', 'emptyName', 'noOptionSetMatched']) }),
	unmappedFields: Object.freeze({ rowUnitText: 'a DmeProperty with no match edge on itself or on any of its instances: one row per property', rowListFieldName: 'unmappedRowList', refusalNameList: Object.freeze(['unknownFlag', 'unknownStandard', 'invalidLimit']) }),
	stats: Object.freeze({ rowListFieldName: null, refusalNameList: Object.freeze(['unknownFlag']) }),
	listStandards: Object.freeze({ rowUnitText: 'a standard root (:DmeStandardRoot): one row per standard', rowListFieldName: 'standards', refusalNameList: Object.freeze(['unknownFlag']) }),
	explore: Object.freeze({ rowUnitText: 'a node bearing the name: one entry per node (stableId)', rowListFieldName: 'entryList', refusalNameList: Object.freeze(['unknownFlag', 'emptyName', 'unknownStandard', 'nothingMatched', 'invalidNameMatch', 'invalidLimit']) }),
	// ⟪campaign P2, V2-C04⟫ history answers the ONE passport (it is not an event log); its refusals are passportReader's
	history: Object.freeze({ rowUnitText: 'the passport: always one row', rowListFieldName: 'passportList', refusalNameList: Object.freeze(['unknownFlag', 'passportAbsent', 'passportShapeNotRecognised', 'graphContractMismatch']) }),
	// ⟪campaign P2, V2-C01..C03⟫ describeGraph reads the passport, recipe, lineage, standards and attestations by contract
	describeGraph: Object.freeze({ rowListFieldName: null, refusalNameList: Object.freeze(['unknownFlag', 'passportAbsent', 'passportShapeNotRecognised', 'graphContractMismatch', 'recipeShapeNotRecognised', 'standardDefinitionShapeNotRecognised', 'attestationShapeNotRecognised', 'invalidLimit']) }),
	rawCypher: Object.freeze({ rowUnitText: 'a record your Cypher returned', rowListFieldName: 'records', refusalNameList: Object.freeze(['unknownFlag', 'emptyQuery', 'notReadOnly']) }), // notReadOnly: X1, the read-only validator
	calculate: Object.freeze({ rowListFieldName: null, refusalNameList: Object.freeze(['unknownFlag', 'unknownOperation', 'invalidNumberList', 'emptyNumberList', 'divisionByZero']) }), // A14
	// ⟪lane GREP, 2026-10-11⟫ pattern and fuzzy-name search: the shape of a name, not its meaning (GREP_* below)
	// ⟪lane DES, 2026-10-12; lane UNDES, 2026-10-13⟫ CEDS's Conceptual Model (the Ontology Guide V14 layer), read through its own verb
	structure: Object.freeze({ rowUnitText: 'per --mode: a matched class of a standard holding a conceptual-model layer, with the concepts that layer gives it (classConcepts), or a matched property with the event-date concepts the layer lists for it (propertyConcepts)', rowListFieldName: 'rowList', refusalNameList: Object.freeze(['unknownFlag', 'invalidStructureMode', 'emptyName', 'noGuideLayer', 'layerUsageTipsAbsent', 'nativeIdentifierUnstamped', 'nativeIdentifierDeclarationInvalid', 'nothingMatched']) }),
	grep: Object.freeze({ rowUnitText: 'a content node (:ForgedNode, never :GraphMeta) whose field matched: one row per node; regex mode orders rows by name, fuzzy mode by similarityScore (best first)', rowListFieldName: 'resultList', refusalNameList: Object.freeze(['unknownFlag', 'emptyPattern', 'invalidGrepMode', 'invalidGrepField', 'invalidCaseSensitive', 'flagNotForGrepMode', 'invalidRegex', 'patternTooLong', 'grepTimeout', 'apocTextUnavailable', 'unknownStandard']) }),
});

// W-D-20: what each verb takes. The CLI parser walks this table (no if/else chain) and refuses any other flag by name;
// provider.json's input_schema for the verb's tool must name exactly positionalList ∪ flagList. A flag listed in
// retiredFlagRefusalByName is refused with its own refusal name and reason. integerFlagList values are refused when not a positive
// integer.
const VERB_INPUT_CONTRACT = Object.freeze({
	search: Object.freeze({ positionalList: Object.freeze(['query']), flagList: Object.freeze(['standard', 'searchMode']) }),
	graphRetriever: Object.freeze({ positionalList: Object.freeze(['query']), flagList: Object.freeze(['limit', 'searchMode']), integerFlagList: Object.freeze(['limit']), retiredFlagRefusalByName: Object.freeze({ traversalMode: Object.freeze({ refusalName: 'traversalModeRemoved', reasonText: "the 'dynamic' mode was never built, and graphRetriever always runs traversal.cypher" }) }) }),
	explore: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze(['name', 'standard', 'nameMatch']) }),
	// ⟪campaign P2, V2-C04⟫ history answers the ONE passport: a limit over one row would be a flag that does nothing
	history: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze([]), integerFlagList: Object.freeze([]) }),
	findMappings: Object.freeze({ positionalList: Object.freeze(['name']), flagList: Object.freeze([]) }),
	compareCodesets: Object.freeze({ positionalList: Object.freeze(['name']), flagList: Object.freeze([]) }),
	unmappedFields: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze(['standard', 'limit']), integerFlagList: Object.freeze(['limit']) }),
	stats: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze([]) }),
	listStandards: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze([]) }),
	describeGraph: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze(['limit']), integerFlagList: Object.freeze(['limit']) }),
	rawCypher: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze(['query']) }),
	calculate: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze(['operation', 'numberList']) }),
	// the pattern is a FLAG, not a positional: the CLI reads any argument starting with '-' as a switch, and a regex may
	grep: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze(['pattern', 'mode', 'field', 'caseSensitive', 'standard']) }),
	structure: Object.freeze({ positionalList: Object.freeze([]), flagList: Object.freeze(['mode', 'name']) }),
});
// the default a verb's flag takes when it is not given (declared, so -help and the parser read one source)
const VERB_FLAG_DEFAULT_BY_VERB = Object.freeze({
	search: Object.freeze({ searchMode: 'hybrid' }),
	graphRetriever: Object.freeze({ limit: '10', searchMode: 'hybrid' }),
	explore: Object.freeze({ nameMatch: 'exact' }),
	history: Object.freeze({}),
	unmappedFields: Object.freeze({ limit: '50' }),
	grep: Object.freeze({ mode: 'regex', field: 'name', caseSensitive: 'false' }),
});

// W-D-2 / A5 (ruled 2026-10-06): a `standard` filter takes a live `_source` value. A family name (StandardDefinition
// .standardFamily) expands to its releases; until the forges stamp standardFamily (P3) no family exists, so a family name
// is refused by name with the valid list. A family is NEVER derived from a _source prefix.
const STANDARD_FILTER_FAMILY_RULE_LIST = Object.freeze(['expandFamilyToReleases', 'refuseFamilyNamingReleases']);
const STANDARD_FILTER_FAMILY_RULE = 'expandFamilyToReleases';
const STANDARD_FAMILY_LIST_CYPHER = 'MATCH (d:StandardDefinition) WHERE d.standardFamily IS NOT NULL RETURN d.standardFamily AS family, collect(d.sourceKey) AS sourceList ORDER BY family';
// W-D-9 / W-D-8 / W-D-5: the hubs are read from the graph, never assumed. ⟪ctdlHub P7⟫ a graph may hold several (one
// :HubDefinition each); every verb reads them all, ordered by hubName, and a graph holding none is an error by name.
// canonicalKeyName is the hub's own name for its card identifier, as its HubDefinition declares it.
const HUB_LIST_CYPHER = 'MATCH (h:HubDefinition) RETURN h.hubName AS hubName, h._source AS hubSource, h.version AS hubVersion, h.canonicalKeyName AS canonicalKeyName ORDER BY hubName';
// what a hub card identifier looks like, read from the hub's OWN cards: the lowest canonicalKey per hub and tier (lane R6 (hub-neutral DME):
// it was a table in code keyed by canonicalKeyName). findMappings' nothingMatched reason quotes it; a hub none of whose
// cards carries a canonicalKey is said to have none to show.
const HUB_IDENTIFIER_EXAMPLE_CYPHER = `MATCH (card:HubReference) WHERE card.hubName IN $hubNameList AND card.canonicalKey IS NOT NULL
	WITH card.hubName AS hubName, card.referenceTier AS referenceTier, min(card.canonicalKey) AS exampleCanonicalKey
	RETURN hubName, referenceTier, exampleCanonicalKey ORDER BY hubName, referenceTier`;
// A10 (ruled 2026-10-06): the hub does not map to itself, so it is excluded from "unmapped" and from coverage and its
// property count is reported beside them
const UNMAPPED_HUB_POLICY = 'excludeHub';

// W-D-5: the hub decomposes through one edge per slot, HAS_<HUBNAME>_<SLOT>. Both incoming arms (traversal.cypher and
// findMappings) read ALL slots; test/hub-slot-list-shared.test.js holds the list equal to the forge's.
// ⟪campaign P2⟫ no longer an interim copy: the graph contract carries the hub slot list (graphContract.json hubSlotList,
// emitted from educoreForge vocabulary HUB_DECOMPOSITION_SLOTS), so the DME reads the forge's own declaration
const HUB_DECOMPOSITION_SLOT_LIST = Object.freeze(require('../contract/graphContract.json').hubSlotList.slice());
// ⟪ctdlHub P7⟫ a hub minting the TERM tier decomposes its term cards through one more slot (HAS_CTDL_TERM). The contract
// carries it as hubTermSlotList (educoreForge vocabulary HUB_TERM_DECOMPOSITION_SLOTS, ruling SCARLET_ARROW 2026-10-21).
// A contract that predates the term tier declares no hubTermSlotList, and the graphs of its era hold no term cards: for it
// the list is declared empty BY NAME here, the one era rule, never a guess about a contract that names the field.
const HUB_TERM_SLOT_LIST_BEFORE_TERM_TIER = Object.freeze([]);
const hubTermSlotListOf = (graphContract) => {
	if (!('hubTermSlotList' in graphContract)) {
		return HUB_TERM_SLOT_LIST_BEFORE_TERM_TIER;
	}
	if (!Array.isArray(graphContract.hubTermSlotList) || !graphContract.hubTermSlotList.every((slotName) => /^[A-Z][A-Z0-9_]*$/.test(slotName))) {
		throw new Error(`toolPayloadContract: graphContract.json hubTermSlotList must be a list of upper-case slot names (got ${JSON.stringify(graphContract.hubTermSlotList)})`);
	}
	return Object.freeze(graphContract.hubTermSlotList.slice());
};
const HUB_TERM_SLOT_LIST = hubTermSlotListOf(require('../contract/graphContract.json'));
// the slots one hub's cards may decompose through: every hub slot, then the term slots (a hub that mints no term tier
// simply has no such edge in its graph)
const HUB_ALL_SLOT_LIST = Object.freeze(HUB_DECOMPOSITION_SLOT_LIST.concat(HUB_TERM_SLOT_LIST));
const hubEdgeTypeFor = (hubName, slotName) => {
	if (typeof hubName !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(hubName)) {
		throw new Error(`toolPayloadContract.hubEdgeTypeFor: hubName must be a plain identifier from HubDefinition.hubName (got ${JSON.stringify(hubName)})`);
	}
	return `HAS_${hubName.toUpperCase()}_${slotName}`;
};
const hubDecompositionEdgeTypeList = (hubName) => HUB_ALL_SLOT_LIST.map((slotName) => hubEdgeTypeFor(hubName, slotName));
// ⟪ctdlHub P7⟫ one slot's edge types across every hub of the graph, in hub order: the alternation a card's decomposition
// reads. A card carries only its own hub's edges (measured on DEV_p5TwoHubs: 0 cards carry another hub's slot edges), so
// the alternation never joins two hubs; for a single-hub graph it is exactly the one edge type.
const hubSlotEdgeTypeList = (hubNameList, slotName) => {
	if (HUB_ALL_SLOT_LIST.indexOf(slotName) === -1) {
		throw new Error(`toolPayloadContract.hubSlotEdgeTypeList: '${slotName}' is not a declared hub slot (${HUB_ALL_SLOT_LIST.join(', ')})`);
	}
	return hubNameList.map((hubName) => hubEdgeTypeFor(hubName, slotName));
};
// every hub's every slot: the incoming arms' pattern (a hub leaf reached by any card of any hub)
const allHubDecompositionEdgeTypeList = (hubNameList) => hubNameList.reduce((soFar, hubName) => soFar.concat(hubDecompositionEdgeTypeList(hubName)), []);
// ⟪ctdlHub P7⟫ the same rule as a Cypher EXPRESSION over a card variable: the edge type of one slot of THAT card's own hub
// (HAS_<toUpper(card.hubName)>_<SLOT>). For a query that reads no hub list first (the server's fixed queries): the card
// names its hub, so the slot edge it decomposes through needs no literal and no parameter.
const cardHubSlotEdgeTypeTextFor = (cardVariableName, slotName) => {
	if (HUB_ALL_SLOT_LIST.indexOf(slotName) === -1) {
		throw new Error(`toolPayloadContract.cardHubSlotEdgeTypeTextFor: '${slotName}' is not a declared hub slot (${HUB_ALL_SLOT_LIST.join(', ')})`);
	}
	if (!/^[A-Za-z][A-Za-z0-9]*$/.test(cardVariableName)) {
		throw new Error(`toolPayloadContract.cardHubSlotEdgeTypeTextFor: '${cardVariableName}' is not a Cypher variable name`);
	}
	return `'HAS_' + toUpper(${cardVariableName}.hubName) + '_${slotName}'`;
};
// the hub standards' _source values, as a Cypher expression (a standard is a hub when some :HubDefinition names it). A
// COLLECT subquery, not a pattern comprehension: a comprehension needs a relationship in its pattern (measured: Neo4j
// refuses [(h:HubDefinition) | h._source]); the read-only validator admits COLLECT { }, measured.
const HUB_SOURCE_LIST_CYPHER_TEXT = 'COLLECT { MATCH (hubDefinition:HubDefinition) RETURN hubDefinition._source }';

// W-D-3: a traversal mapping list holds only real match edges — toId / hubKey is never null in any entry
const TRAVERSAL_MAPPING_LIST_NAME_LIST = Object.freeze(['mappingsOutgoing', 'crossStandardEquivalents', 'mappingsIncoming', 'instanceView.mappingsViaInstances']);
// W-D-4 / campaign P3 (S3 as ruled: the forge normalises SIF's Field -> Codeset to HAS_OPTION_SET and names the codesets;
// the DME keeps the instance hop). CONSTRAINED_BY no longer exists in any graph this DME reads.
const OPTION_SET_EDGE_TYPE_LIST = Object.freeze(['HAS_OPTION_SET']);
const INTRA_STANDARD_REFERENCE_EDGE_TYPE_LIST = Object.freeze(['REFERENCES', 'REFERENCES_TYPE', 'REFERENCES_OBJECT']);

// W-D-6 / W-D-7: findMappings matches a node by any of these; two rows are the same mapping when these agree. The
// element is identified by its stableId (fromStableId), not by source + name: Ed-Fi alone holds three distinct BirthDate
// properties, which a name identity would fold into one (the plan's list did; corrected in P1, DEVLOG-P1 W-D-7).
// ⟪lane zbE, E1-1⟫ the identifiers EVERY node may be found by; each standard's OWN native identifier property is read from
// the graph (lib/nativeIdentifier.js) and added per call, never named here (it was ['cedsId'] for every standard: R6-1)
const FIND_MAPPINGS_FIXED_IDENTIFIER_FIELD_LIST = Object.freeze(['_id', 'path', 'stableId']);
// ⟪campaign P4a, Q9 (acceptance iteration 2)⟫ an INSTANCE (DmeInstance) whose meaning is in its path — SIF
// …/RaceList/Race/Code, a Field named Code — is invisible to a name lookup. findMappings also matches an instance by a
// segment of its CONTEXT PATH: the path inside its group, above its own name (the leaf is its name, already matched).
// The first rule whose field the instance carries is used: SIF Fields carry relativePath (the path inside their object);
// PESC occurrences carry path, whose first segment is the document root (a segment every occurrence of the document
// shares, so it is dropped: 'CollegeTranscript' must not match all 1,367). A DmeInstance carrying neither is unsearchable
// by path; test/find-mappings-instance-path.test.js measures that none is.
const INSTANCE_CONTEXT_PATH_RULE_LIST = Object.freeze([
	Object.freeze({ pathFieldName: 'relativePath', leadingSegmentDropCount: 0 }),
	Object.freeze({ pathFieldName: 'path', leadingSegmentDropCount: 1 }),
]);
// the groups (SIF objects, PESC sections) of the matched instances, per standard, at most this many named
const MATCHED_INSTANCE_GROUP_LIST_CAP = 200;
const FIND_MAPPINGS_ROW_IDENTITY_FIELD_LIST = Object.freeze(['direction', 'fromStableId', 'toId', 'mappingType', 'viaMatchType']);

// ⟪campaign P4a, Q1 (acceptance iteration 2)⟫ askMilo read "94 rows, 60 EXACT" for Birthdate as if they were mappings; the
// graph holds 71 match edges into P000033. Both were right about different UNITS. Every count field findMappings answers is
// named here with its unit, the payload carries this table as countUnitByField, and test/find-mappings-count-units.test.js
// fails on any count field it does not name.
// ⟪cardUriAnswers⟫ an input of these shapes is an edc: name: the graph holds one only as a stableId (test/find-mappings-uri-no-scan-live.test.js checks that on the golden it runs against), so one the index misses names nothing and no scan can find it
const EDC_URI_INPUT_PREFIX_LIST = Object.freeze(['https://w3id.org/EDUcore/', 'edc:']);
// ⟪cardUriAnswers⟫ what the rows are when the input is a hub card's exact uri, and how they stand against the counts the card's own uri answers
const FIND_MAPPINGS_CARD_INPUT_NOTE = "This input is a hub card, so the rows are the elements that map to it, from the one graph this instance serves. A standard's element used in many places appears once, as its declaration, with instanceCount saying in how many. The card's own uri counts differently: distinctElementCount counts each place once, and mappedElementCount counts each place once per manifest, so both can exceed totalRowCount here.";
const FIND_MAPPINGS_COUNT_UNIT_BY_FIELD = Object.freeze({
	matchedNodeCount: 'NODES the input matched (by name, by identifier, or by a segment of an instance context path); a SIF Question and each of its Fields are separate nodes',
	instancePathMatchedNodeCount: 'NODES (instances) matched ONLY by a segment of their context path, not by name or identifier — e.g. SIF …/RaceList/Race/Code for race',
	matchedInstanceCount: "INSTANCES of this standard matched, directly or as an instance of a matched declaration",
	matchedInstanceGroupCount: 'GROUPS (SIF objects / PESC sections) holding a matched instance; groupList names at most MATCHED_INSTANCE_GROUP_LIST_CAP',
	totalRowCount: 'ROWS (rowUnit): mapping views, not edges',
	returnedRowCount: 'ROWS shown in mappingRowList',
	truncatedRowCount: 'ROWS not shown',
	totalRowCountByRelation: 'ROWS per relation; a row belongs to the relation of its weaker hop (broad/narrow, then close, else exact)',
	truncatedRowCountByRelation: 'ROWS per relation not shown',
	totalRowCountByRelationAndStandard: 'ROWS per relation and source standard',
	truncatedRowCountByRelationAndStandard: 'ROWS per relation and source standard not shown',
	totalRowCountByDirection: 'ROWS per direction; one graph edge can appear under more than one direction',
	declaredCorrespondenceCount: `DECLARED CORRESPONDENCES touching a matched node (declaredCorrespondenceList shows at most ${DECLARED_CORRESPONDENCE_LIST_CAP}): published assertions, NOT mappings, in no other total`,
	totalRowCountByHub: "ROWS per hub (each row names its card's hub in hubName); rows are shown hub by hub, each hub allocated the row cap on its own",
	totalRowCountByHubRelationAndStandard: 'ROWS per hub, relation and source standard: the split each hub\'s allocation shares round-robin (every hub listed, {} when it has none)',
	truncatedRowCountByHubRelationAndStandard: 'ROWS per hub, relation and source standard not shown',
	hubTupleCount: 'HUB TUPLES (HubReferences) the rows reach; hubTupleSummaryList shows at most HUB_TUPLE_SUMMARY_CAP of them, most edges first',
	edgeCount: 'EDGES: match edges in the graph into this hub tuple, each counted once, from any element (not only the matched ones)',
	edgeCountByRelation: 'EDGES into this hub tuple per relation',
	elementCount: 'ELEMENTS: distinct elements with a match edge into this tuple; an instanced element (SIF Question, PESC element) counts ONCE for all its instances',
	elementCountByRelation: 'ELEMENTS per relation',
	instanceEdgeCount: 'EDGES into this tuple carried by instances (SIF Fields, PESC occurrences) rather than by the element itself',
	instanceCount: "INSTANCES (SIF Fields / PESC occurrences) carrying this row's verdict",
	instanceGroupCount: 'GROUPS (SIF objects / PESC sections) holding those instances; instanceGroupList shows at most 25',
	viaInstanceCount: "INSTANCES of the queried element carrying the near hop's verdict",
	viaInstanceGroupCount: 'GROUPS holding those instances',
});
// the edges into every tuple a findMappings answer reaches, counted from the graph (not from the rows)
const HUB_TUPLE_SUMMARY_CAP = 25;
// ⟪ctdlHub P7⟫ a term-tier card (CTDL) is identified by its termIri (it has no canonicalKey); each summary names its hub
const HUB_TUPLE_SUMMARY_CYPHER = `
	MATCH (hub:HubReference) WHERE hub.canonicalKey IN $toIdList OR hub.termIri IN $toIdList
	MATCH (subject:ForgedNode)-[m:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->(hub)
	WITH hub, type(m) AS relation, subject, head([(declaration:ForgedNode)-[:HAS_INSTANCE]->(subject) | declaration]) AS subjectDeclaration
	RETURN coalesce(hub.canonicalKey, hub.termIri) AS toId, hub.hubName AS hubName, hub.name AS toName, relation, count(*) AS edgeCount,
	       count(DISTINCT coalesce(subjectDeclaration, subject)) AS elementCount, count(subjectDeclaration) AS instanceEdgeCount,
	       collect(DISTINCT coalesce(subjectDeclaration, subject).stableId) AS elementStableIdList
	ORDER BY toId, hubName, relation`;

// W-D-8, scoped by P7 (WORKORDER-P7-apiAnswerFixes-110726): compareCodesets' verdict and valueTierJudgmentCount describe
// the option sets THIS answer matched, read from the graph; the graph's own figure travels apart, labelled graph-wide.
//   judged                       a value of the matched sets carries a judgment
//   noValueJudgments             the sets matched; none of their values is judged, though the graph judges values elsewhere
//   valuesNotJudgedInThisBuild   the graph holds no value judgment at all
const COMPARE_CODESETS_VERDICT_LIST = Object.freeze(['judged', 'noValueJudgments', 'valuesNotJudgedInThisBuild']);
const COMPARE_CODESETS_ROW_CAP = 100;
// A VALUE CARD is a value-tier tuple card, or a term card minted for a value (termKind 'value'): every value judgment in
// GOLD_261030 / GOLD_261106 lands on a CEDS term card (measured 2026-11-07), and the rows read only value-tier cards
// until P7, so a judged set showed every row null. The rows, the scoped count and the graph-wide count read this one rule.
const valueCardPredicateTextFor = (cardVariableName) => {
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(cardVariableName)) {
		throw new Error(`toolPayloadContract.valueCardPredicateTextFor: card variable must be a plain identifier (got ${JSON.stringify(cardVariableName)})`);
	}
	return `(${cardVariableName}.referenceTier = 'value' OR (${cardVariableName}.referenceTier = 'term' AND ${cardVariableName}.termKind = 'value'))`;
};
const GRAPH_WIDE_VALUE_TIER_JUDGMENT_COUNT_CYPHER = `MATCH (:ForgedNode {role: 'DmeOptionValue'})-[m:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->(card:HubReference) WHERE ${valueCardPredicateTextFor('card')} RETURN count(m) AS graphWideValueTierJudgmentCount`;
// what a reader is told when null cannot mean "does not align"; a judged answer carries no verdictText. {name} fills from the answer.
const COMPARE_CODESETS_VERDICT_TEXT_BY_VERDICT = Object.freeze({
	noValueJudgments: "No value of the {matchedOptionSetCount} matched option set(s) carries a value-level judgment in this build (it judges {graphWideValueTierJudgmentCount} option values, all in other sets); matchType null means NOT JUDGED, not 'does not align'.",
	valuesNotJudgedInThisBuild: "This build contains no value-level judgments (0 match edges leave an option value); matchType null means NOT JUDGED, not 'does not align'.",
});
const compareCodesetsVerdictOf = ({ valueTierJudgmentCount, graphWideValueTierJudgmentCount }) => {
	if (!Number.isInteger(valueTierJudgmentCount) || !Number.isInteger(graphWideValueTierJudgmentCount)) {
		throw new Error(`toolPayloadContract.compareCodesetsVerdictOf: both counts must be integers (got ${JSON.stringify({ valueTierJudgmentCount, graphWideValueTierJudgmentCount })})`);
	}
	if (valueTierJudgmentCount > 0) {
		return 'judged';
	}
	return graphWideValueTierJudgmentCount > 0 ? 'noValueJudgments' : 'valuesNotJudgedInThisBuild';
};

// ⟪hubGeneration phase 0b, rulings WORLDLY_CARAFE 2026-12-04⟫ A DECLARED NODE IDENTITY is a DECLARED_CORRESPONDENCE whose
// matchBasis is declaredNodeIdentity (educoreForge bridgePluginContract): the source standard's own published statement that
// its term IS a hub standard's term (owl:sameAs), written to the hub standard's forged node, never to a hub card. Since
// educoreForge phase 0 the PESC_LD and SEDM identities take this form. It is NOT a judgment and is never counted as one; it IS
// a mapping for coverage (unmappedFields, stats), always on a line of its own. Every other DECLARED_CORRESPONDENCE stays a
// published assertion that is never counted as mapped (DECLARED_CORRESPONDENCE_ROW_UNIT_TEXT). The fields below appear only
// when the graph holds a declared node identity, so a graph without one answers exactly as before.
const DECLARED_NODE_IDENTITY_MATCH_BASIS = 'declaredNodeIdentity';
// the edge is a declared node identity into a hub standard; the query binds $declaredNodeIdentityMatchBasis and $hubSourceList
const declaredNodeIdentityPredicateTextFor = (edgeVariableName, targetVariableName) => {
	[edgeVariableName, targetVariableName].forEach((variableName) => {
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variableName)) {
			throw new Error(`toolPayloadContract.declaredNodeIdentityPredicateTextFor: variables must be plain identifiers (got ${JSON.stringify(variableName)})`);
		}
	});
	return `(${edgeVariableName}.matchBasis = $declaredNodeIdentityMatchBasis AND ${targetVariableName}._source IN $hubSourceList)`;
};
const GRAPH_WIDE_DECLARED_VALUE_CORRESPONDENCE_COUNT_CYPHER = `MATCH (:ForgedNode {role: 'DmeOptionValue'})-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode) WHERE ${declaredNodeIdentityPredicateTextFor('declaredEdge', 'declaredTarget')} RETURN count(declaredEdge) AS graphWideDeclaredValueCorrespondenceCount`;
// told whenever a row of the answer is a declared node identity; a judged answer carries it as its only verdictText
const COMPARE_CODESETS_DECLARED_ROW_TEXT = "{declaredValueCorrespondenceCount} row(s) carry matchType DECLARED_CORRESPONDENCE: the source standard's own published identity of its value with a hub standard's value (owl:sameAs, matchBasis declaredNodeIdentity). They are not judgments: counted apart in declaredValueCorrespondenceCount, never in valueTierJudgmentCount. A value that also carries a judgment shows its judgment rows only.";
// verdictText of a compareCodesets answer, or undefined when it has none (a judged answer with no declared row)
const compareCodesetsVerdictTextOf = ({ verdict, matchedOptionSetCount, graphWideValueTierJudgmentCount, declaredValueCorrespondenceCount }) => {
	if (COMPARE_CODESETS_VERDICT_LIST.indexOf(verdict) === -1 || !Number.isInteger(declaredValueCorrespondenceCount)) {
		throw new Error(`toolPayloadContract.compareCodesetsVerdictTextOf: verdict must be one of ${COMPARE_CODESETS_VERDICT_LIST.join(', ')} and declaredValueCorrespondenceCount an integer (got ${JSON.stringify({ verdict, declaredValueCorrespondenceCount })})`);
	}
	const verdictTextList = [
		...(COMPARE_CODESETS_VERDICT_TEXT_BY_VERDICT[verdict] ? [COMPARE_CODESETS_VERDICT_TEXT_BY_VERDICT[verdict].replace('{matchedOptionSetCount}', String(matchedOptionSetCount)).replace('{graphWideValueTierJudgmentCount}', String(graphWideValueTierJudgmentCount))] : []),
		...(declaredValueCorrespondenceCount > 0 ? [COMPARE_CODESETS_DECLARED_ROW_TEXT.replace('{declaredValueCorrespondenceCount}', String(declaredValueCorrespondenceCount))] : []),
	];
	return verdictTextList.length ? verdictTextList.join(' ') : undefined;
};
// unmappedFields and stats: what declaredMappedPropertyCount counts, carried beside it
// ⟪phase 0b, WORLDLY_CARAFE ruling (b)⟫ findMappings and explore: when the declared-correspondence rows include a declared node
// identity, the row unit and the count unit stop saying "never mapped"; with none they keep their old words (old graphs byte for byte)
const DECLARED_CORRESPONDENCE_WITH_NODE_IDENTITY_ROW_UNIT_TEXT = "a DECLARED CORRESPONDENCE: one standard's own published assertion relating its term to another standard's (sourcePredicate quoted verbatim). NOT a judged mapping: never report it as EXACT/CLOSE/BROAD/NARROW, never compose it with a match edge. The rows counted in declaredNodeIdentityCount are declared node identities (owl:sameAs to a hub standard's own node, matchBasis declaredNodeIdentity): they count as MAPPED, by declaration and never as judged (stats and unmappedFields count them on their own line). Every other row is never counted as mapped. Its edge's mappingKind 'authored' names who published the statement: it is a published statement, never a judgment and never an 'authored mapping'";
const DECLARED_CORRESPONDENCE_WITH_NODE_IDENTITY_COUNT_UNIT_TEXT = `DECLARED CORRESPONDENCES touching a matched node (declaredCorrespondenceList shows at most ${DECLARED_CORRESPONDENCE_LIST_CAP}): published assertions, never judgments, in no other total of this answer; those counted in declaredNodeIdentityCount are declared node identities, which count as mapped in stats and unmappedFields`;
// the count unit table of a findMappings answer: the old table, or with declaredCorrespondenceCount reworded when a row is a declared node identity
const findMappingsCountUnitByFieldFor = (declaredNodeIdentityCount) => {
	if (!Number.isInteger(declaredNodeIdentityCount) || declaredNodeIdentityCount < 0) {
		throw new Error(`toolPayloadContract.findMappingsCountUnitByFieldFor: declaredNodeIdentityCount must be a non-negative integer (got ${JSON.stringify(declaredNodeIdentityCount)})`);
	}
	return declaredNodeIdentityCount > 0 ? { ...FIND_MAPPINGS_COUNT_UNIT_BY_FIELD, declaredCorrespondenceCount: DECLARED_CORRESPONDENCE_WITH_NODE_IDENTITY_COUNT_UNIT_TEXT } : FIND_MAPPINGS_COUNT_UNIT_BY_FIELD;
};
// ⟪phase 0b, ruling (c)⟫ stats: the declared node identities, counted beside the match edges (a line only when there are some)
const DECLARED_NODE_IDENTITY_EDGE_COUNT_CYPHER = `MATCH (:ForgedNode)-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode) WHERE ${declaredNodeIdentityPredicateTextFor('declaredEdge', 'declaredTarget')} RETURN count(declaredEdge) AS declaredNodeIdentityEdgeCount`;
const STATS_DECLARED_CORRESPONDENCE_NOTE_TEXT = "DECLARED_CORRESPONDENCE counts declared node identities only: edges by which a source standard publishes its term as a hub standard's own (owl:sameAs, matchBasis declaredNodeIdentity). They are mappings by declaration, never judgments; a published correspondence that is not a node identity is not a mapping and is not counted here.";
const DECLARED_MAPPED_PROPERTY_NOTE_TEXT = "declaredMappedPropertyCount counts properties mapped by a declared node identity ALONE: no match edge, but a DECLARED_CORRESPONDENCE (matchBasis declaredNodeIdentity) to a hub standard's own node, by which the source standard publishes its term as the hub's (owl:sameAs). They count as mapped (stats includes them in mappedProperties; unmappedFields does not list them) and carry no judgment.";

// W-D-10: a filtered search over-fetches from the vector index, then pages
const SEARCH_PAGE_SIZE = 20;
const SEARCH_OVER_FETCH_FACTOR = 50;
const SEARCH_OVER_FETCH_CAP = 1000;
// ⟪lane BM25, 2026-10-10⟫ the search's legs and their fusion (lib/hybridRetrieval.js). A mode names the legs it runs; hybrid
// fuses them by reciprocal rank (fusedScore = sum of 1 / (SEARCH_RRF_CONSTANT + rank)). An unfiltered search lets each leg
// rank SEARCH_LEG_WINDOW_SIZE nodes before fusing, so a node one leg ranks well and the other ranks just below the page is
// still fused; a filtered search uses the over-fetch window above for each leg. Measured: DEVLOG-BM25 (benchmark).
// ⟪EDUcoreDmeOntology finish, S3⟫ hybridWithText adds the embedText leg (each node's embedded texts, its definition among
// them, returning the node a text describes); embedText runs it alone. The three first modes are unchanged.
const SEARCH_MODE_LEG_LIST_BY_NAME = Object.freeze({
	hybrid: Object.freeze(['keyword', 'vector']),
	keyword: Object.freeze(['keyword']),
	vector: Object.freeze(['vector']),
	hybridWithText: Object.freeze(['keyword', 'vector', 'embedText']),
	embedText: Object.freeze(['embedText']),
});
// which legs embed the query (and so need the query embedder); every leg a mode names has a row
const SEARCH_LEG_NEEDS_QUERY_EMBEDDING_BY_NAME = Object.freeze({ keyword: false, vector: true, embedText: true });
const queryEmbeddingLegListFor = (legNameList) => legNameList.filter((legName) => SEARCH_LEG_NEEDS_QUERY_EMBEDDING_BY_NAME[legName]);
const SEARCH_RRF_CONSTANT = 60;
const SEARCH_LEG_WINDOW_SIZE = 100;
// ⟪EDUcoreDmeOntology finish, S3⟫ the embedText leg ranks DmeEmbedText nodes and returns the ForgedNode each describes (a
// text describes 1.5 nodes on average, a node has 2.2 texts). Unfiltered, it asks the text index for
// EMBED_TEXT_WINDOW_FACTOR x the node window, so that after a node's texts collapse to its best one and the layer and
// excluded standards drop out, the node window is still full: measured on both S3 graphs (40 queries each, ontology
// excluded), a text window of 100 left fewer than 100 nodes in 6 and 7 queries (minimum 82); 200 never did (minimum 192).
// A search that NAMES its standards does not use the index at all (lib/hybridRetrieval.js): it scores every text of
// those standards' nodes, so no window can lose a small standard to the post-top-k filter.
const EMBED_TEXT_WINDOW_FACTOR = 2;
// what each score on a search row is measured in, said once and carried in every search payload
const SEARCH_SCORE_UNIT_BY_FIELD = Object.freeze({
	fusedScore: `reciprocal rank fusion: the sum, over the legs that found the node, of 1 / (${SEARCH_RRF_CONSTANT} + rank); comparable only within one result`,
	keywordRank: "1-based rank in the keyword (BM25) leg after the standard filter; null when that leg did not find the node",
	keywordScore: 'Lucene BM25 score from the fulltext index: unbounded and relative to this query; null when the keyword leg did not find the node',
	vectorRank: '1-based rank in the vector leg after the standard filter; null when that leg did not find the node',
	vectorScore: 'cosine similarity as Neo4j reports it, (1 + cosine) / 2 in [0, 1]; null when the vector leg did not find the node',
	foundByLegList: "the legs that found the node: 'keyword', 'vector' or both",
});
// ⟪S3⟫ carried only when the embedText leg ran, so a search that did not run it answers exactly as before
const EMBED_TEXT_SCORE_UNIT_BY_FIELD = Object.freeze({
	foundByLegList: "the legs that found the node: any of 'embedText', 'keyword' and 'vector'",
	embedTextRank: "1-based rank in the embedText leg (the node's best-matching embedded text: its name, description or definition, each embedded on its own) after the standard filter; null when that leg did not find the node",
	embedTextScore: "cosine similarity of the node's best-matching text as Neo4j reports it, (1 + cosine) / 2 in [0, 1]; null when the embedText leg did not find the node",
});
const searchScoreUnitByFieldFor = (legNameList) => (legNameList.includes('embedText') ? Object.freeze({ ...SEARCH_SCORE_UNIT_BY_FIELD, ...EMBED_TEXT_SCORE_UNIT_BY_FIELD }) : SEARCH_SCORE_UNIT_BY_FIELD);

// ⟪lane GREP, 2026-10-11⟫ dme_grep — finds an element by the SHAPE of its name (or description), never by meaning. Two modes:
//   regex: a JavaScript regular expression, matched ANYWHERE in the field (grep semantics; anchor with ^ and $), every content
//          node in scope read. It runs in a worker thread the DME can stop, NOT as Cypher =~ in Neo4j: measured on
//          GOLD_EVAL_261010_forgeClean, a backtracking regex inside one =~ evaluation ignores the transaction timeout and
//          TERMINATE TRANSACTIONS alike and held a CPU core until the container was restarted (DEVLOG-GREP §8).
//   fuzzy: every content name in scope ranked by GREP_FUZZY_SIMILARITY_FUNCTION_NAME over GREP_FUZZY_NORMALISER_FUNCTION_NAME of
//          both names, those at or above GREP_FUZZY_MINIMUM_SIMILARITY kept. Chosen by measurement (evidence/GREP/
//          fuzzyFunctionChoice-*.json): levenshteinSimilarity ranked the meant name FIRST for 8 of 8 misspellings,
//          sorensenDiceSimilarity 7 of 8; apoc.text.jaroWinklerDistance is a DISTANCE (0 = identical) and ranked none first.
//          The lowest similarity a meant name scored was 0.778 (BrithDate -> BirthDate); 0.75 keeps every one of them.
const GREP_MODE_LIST = Object.freeze(['regex', 'fuzzy']);
const GREP_FIELD_PROPERTY_NAME_LIST_BY_FIELD = Object.freeze({
	name: Object.freeze(['name']),
	description: Object.freeze(['description']),
	both: Object.freeze(['name', 'description']),
});
const GREP_CASE_SENSITIVE_VALUE_LIST = Object.freeze(['false', 'true']);
// the flags each mode reads; a flag GIVEN with another value than its default is refused (flagNotForGrepMode) for a mode
// that does not read it, so a fuzzy search over descriptions is never silently a fuzzy search over names
const GREP_FLAG_LIST_BY_MODE = Object.freeze({
	regex: Object.freeze(['pattern', 'field', 'caseSensitive', 'standard']),
	fuzzy: Object.freeze(['pattern', 'standard']),
});
const GREP_PATTERN_LENGTH_CAP = 200; // characters; the longest content name in the ct17 gold is 150
const GREP_TIME_LIMIT_MILLISECONDS = 10000; // EACH stage: the graph read, and the regex worker (measured: an ordinary pattern over every name takes under 1 s)
const GREP_PAGE_SIZE = 50;
const GREP_MATCHED_NAME_SUMMARY_CAP = 20;
const GREP_FUZZY_SIMILARITY_FUNCTION_NAME = 'apoc.text.levenshteinSimilarity';
const GREP_FUZZY_NORMALISER_FUNCTION_NAME = 'apoc.text.clean';
const GREP_FUZZY_MINIMUM_SIMILARITY = 0.75;
const GREP_REGEX_FLAVOUR_TEXT = 'JavaScript (ECMAScript) regular expression, matched anywhere in the field like grep: anchor with ^ and $; case-insensitive unless caseSensitive is true';
const GREP_SCORE_UNIT_BY_FIELD = Object.freeze({
	similarityScore: `fuzzy mode only: ${GREP_FUZZY_SIMILARITY_FUNCTION_NAME} of the two names after ${GREP_FUZZY_NORMALISER_FUNCTION_NAME} (lower case, letters and digits only), 1 - edit distance / longer length, in [0, 1]; 1 is the same name, rows below ${GREP_FUZZY_MINIMUM_SIMILARITY} are not returned`,
	matchedFieldList: "the fields the pattern matched: 'name', 'description' or both",
});

// W-D-11 / W-D-12: explore answers ONE entry per node, keyed by stableId; a name lookup is exact unless asked otherwise,
// and an exact lookup always reports its case-variant siblings
const EXPLORE_ENTRY_IDENTITY_FIELD = 'stableId';
const EXPLORE_EDGE_CAP = 200;
const NAME_MATCH_MODE_LIST = Object.freeze(['exact', 'caseInsensitive']);

// A14 (ruled 2026-10-06): dme_calculate — arithmetic over numbers the model already holds, so no number it states is its
// own sum. The operations it knows, and how many numbers each needs.
const CALCULATE_OPERATION_ARITY_BY_NAME = Object.freeze({
	count: Object.freeze({ minimumNumberCount: 0 }),
	sum: Object.freeze({ minimumNumberCount: 1 }),
	average: Object.freeze({ minimumNumberCount: 1 }),
	minimum: Object.freeze({ minimumNumberCount: 1 }),
	maximum: Object.freeze({ minimumNumberCount: 1 }),
	difference: Object.freeze({ exactNumberCount: 2 }),
	ratio: Object.freeze({ exactNumberCount: 2 }),
	percent: Object.freeze({ exactNumberCount: 2 }),
});

// W-E-1 / W-E-2: the Slack element card
// ⟪ctdlHub P7⟫ hubSource (the card's hub; hubName is the card's own name) and the hub-neutral leaf names follow; ⟪lane R6⟫
// the legacy ceds* leaf names are gone on every graph
const SLACK_ELEMENT_CARD_TUPLE_FIELD_LIST = Object.freeze(['mappingType', 'confidence', 'mappingKind', 'mappingSource', 'hubName', 'hubKey', 'carriedBy', 'instanceGroupList', 'instanceCount', 'hubSource', 'hubDomain', 'hubProperty', 'hubRange']);
const SLACK_CARD_CARRIED_BY_LIST = Object.freeze(['own', 'instance']); // 'own' = edge on the carded node; 'instance' = on a HAS_INSTANCE child
const SLACK_LOOKUP_LIMITS = Object.freeze({ searchPageSize: 8, cardLimit: 3, tupleLinesShown: 4, peerLinesShown: 6 });
const SLACK_LOOKUP_SEARCH_ROW_FIELD_LIST = Object.freeze(['stableId', 'name', 'source', 'role', 'description']);
const SLACK_CARDABLE_ROLE_LIST = Object.freeze(['DmeProperty', 'DmeClass', 'DmeOptionSet', 'DmeOptionValue']); // declarations, never instances (DmeInstance since campaign P3)

// W-E-3: askMilo's single-call JSON report (formatters/json.js writes it; the Slack relay refuses a report lacking any of
// these). Why the model stopped is open-ended (the API's stop_reason, or askMilo's own maxToolIterations); which stops
// make an answer CUT OFF is askMilo's lib/stopReason.js table.
const ASK_MILO_SINGLE_CALL_REPORT_FIELD_LIST = Object.freeze(['mode', 'promptName', 'prompt', 'response', 'stopReason', 'answerCutOff', 'cost', 'model', 'elapsedSeconds']);

// refusalFor — the refusal object, exactly REFUSAL_FIELD_LIST; a refusal name the verb does not declare is a programming
// error and throws by name (the contract is what makes two refusals of one verb tell apart)
const refusalFor = (verbName, refusalName, reason, validValueList) => {
	const verbRow = VERB_PAYLOAD_CONTRACT[verbName];
	if (!verbRow) {
		throw new Error(`toolPayloadContract.refusalFor: '${verbName}' is not a verb VERB_PAYLOAD_CONTRACT declares`);
	}
	if (verbRow.refusalNameList.indexOf(refusalName) === -1) {
		throw new Error(`toolPayloadContract.refusalFor: '${refusalName}' is not a refusal '${verbName}' declares (${verbRow.refusalNameList.join(', ')})`);
	}
	return { refusedByName: verbName, refusalName, reason, ...(validValueList ? { validValueList } : {}) };
};

// listEnvelopeFor — the §14 list payload: { <rowListFieldName>: rows, totalRowCount, returnedRowCount, truncatedRowCount }.
// totalRowCount must come from the verb's own counting Cypher; a total smaller than the rows shown is a programming error.
const listEnvelopeFor = (verbName, rowList, totalRowCount) => {
	const verbRow = VERB_PAYLOAD_CONTRACT[verbName];
	if (!verbRow || !verbRow.rowListFieldName) {
		throw new Error(`toolPayloadContract.listEnvelopeFor: '${verbName}' declares no row list`);
	}
	if (!Number.isInteger(totalRowCount) || totalRowCount < rowList.length) {
		throw new Error(`toolPayloadContract.listEnvelopeFor: ${verbName} totalRowCount ${totalRowCount} is not an integer >= the ${rowList.length} rows returned`);
	}
	// ⟪campaign P4a, Q1⟫ every envelope says what its rows ARE, so a total is never read as a count of something else
	if (typeof verbRow.rowUnitText !== 'string' || verbRow.rowUnitText === '') {
		throw new Error(`toolPayloadContract.listEnvelopeFor: '${verbName}' declares no rowUnitText — a total must say what it counts`);
	}
	return { [verbRow.rowListFieldName]: rowList, totalRowCount, returnedRowCount: rowList.length, truncatedRowCount: totalRowCount - rowList.length, rowUnit: verbRow.rowUnitText };
};

module.exports = Object.freeze({
	REFUSAL_FIELD_LIST,
	LIST_ENVELOPE_FIELD_LIST,
	REFUSAL_CHANNEL,
	ERROR_CHANNEL,
	LIVE_SOURCE_LIST_CYPHER,
	VERB_PAYLOAD_CONTRACT,
	VERB_INPUT_CONTRACT,
	VERB_FLAG_DEFAULT_BY_VERB,
	STANDARD_FILTER_FAMILY_RULE,
	STANDARD_FILTER_FAMILY_RULE_LIST,
	STANDARD_FAMILY_LIST_CYPHER,
	HUB_LIST_CYPHER,
	HUB_IDENTIFIER_EXAMPLE_CYPHER,
	UNMAPPED_HUB_POLICY,
	HUB_DECOMPOSITION_SLOT_LIST,
	HUB_TERM_SLOT_LIST,
	HUB_ALL_SLOT_LIST,
	hubTermSlotListOf,
	hubEdgeTypeFor,
	hubDecompositionEdgeTypeList,
	hubSlotEdgeTypeList,
	allHubDecompositionEdgeTypeList,
	cardHubSlotEdgeTypeTextFor,
	HUB_SOURCE_LIST_CYPHER_TEXT,
	TRAVERSAL_MAPPING_LIST_NAME_LIST,
	OPTION_SET_EDGE_TYPE_LIST,
	INTRA_STANDARD_REFERENCE_EDGE_TYPE_LIST,
	FIND_MAPPINGS_FIXED_IDENTIFIER_FIELD_LIST,
	FIND_MAPPINGS_ROW_IDENTITY_FIELD_LIST,
	FIND_MAPPINGS_COUNT_UNIT_BY_FIELD,
	FIND_MAPPINGS_CARD_INPUT_NOTE,
	EDC_URI_INPUT_PREFIX_LIST,
	INSTANCE_CONTEXT_PATH_RULE_LIST,
	MATCHED_INSTANCE_GROUP_LIST_CAP,
	HUB_TUPLE_SUMMARY_CAP,
	HUB_TUPLE_SUMMARY_CYPHER,
	DECLARED_CORRESPONDENCE_EDGE_TYPE,
	DECLARED_CORRESPONDENCE_LIST_CAP,
	DECLARED_CORRESPONDENCE_ROW_UNIT_TEXT,
	declaredCorrespondenceCypherFor,
	COMPARE_CODESETS_VERDICT_LIST,
	compareCodesetsVerdictOf,
	COMPARE_CODESETS_VERDICT_TEXT_BY_VERDICT,
	valueCardPredicateTextFor,
	COMPARE_CODESETS_ROW_CAP,
	GRAPH_WIDE_VALUE_TIER_JUDGMENT_COUNT_CYPHER,
	DECLARED_NODE_IDENTITY_MATCH_BASIS,
	declaredNodeIdentityPredicateTextFor,
	GRAPH_WIDE_DECLARED_VALUE_CORRESPONDENCE_COUNT_CYPHER,
	COMPARE_CODESETS_DECLARED_ROW_TEXT,
	compareCodesetsVerdictTextOf,
	DECLARED_MAPPED_PROPERTY_NOTE_TEXT,
	DECLARED_CORRESPONDENCE_WITH_NODE_IDENTITY_ROW_UNIT_TEXT,
	DECLARED_CORRESPONDENCE_WITH_NODE_IDENTITY_COUNT_UNIT_TEXT,
	findMappingsCountUnitByFieldFor,
	DECLARED_NODE_IDENTITY_EDGE_COUNT_CYPHER,
	STATS_DECLARED_CORRESPONDENCE_NOTE_TEXT,
	SEARCH_PAGE_SIZE,
	SEARCH_OVER_FETCH_FACTOR,
	SEARCH_OVER_FETCH_CAP,
	SEARCH_MODE_LEG_LIST_BY_NAME,
	SEARCH_RRF_CONSTANT,
	EMBED_TEXT_WINDOW_FACTOR,
	SEARCH_LEG_WINDOW_SIZE,
	SEARCH_SCORE_UNIT_BY_FIELD,
	SEARCH_LEG_NEEDS_QUERY_EMBEDDING_BY_NAME,
	queryEmbeddingLegListFor,
	EMBED_TEXT_SCORE_UNIT_BY_FIELD,
	searchScoreUnitByFieldFor,
	EXPLORE_ENTRY_IDENTITY_FIELD,
	EXPLORE_EDGE_CAP,
	NAME_MATCH_MODE_LIST,
	CALCULATE_OPERATION_ARITY_BY_NAME,
	GREP_MODE_LIST,
	GREP_FIELD_PROPERTY_NAME_LIST_BY_FIELD,
	GREP_CASE_SENSITIVE_VALUE_LIST,
	GREP_FLAG_LIST_BY_MODE,
	GREP_PATTERN_LENGTH_CAP,
	GREP_TIME_LIMIT_MILLISECONDS,
	GREP_PAGE_SIZE,
	GREP_MATCHED_NAME_SUMMARY_CAP,
	GREP_FUZZY_SIMILARITY_FUNCTION_NAME,
	GREP_FUZZY_NORMALISER_FUNCTION_NAME,
	GREP_FUZZY_MINIMUM_SIMILARITY,
	GREP_REGEX_FLAVOUR_TEXT,
	GREP_SCORE_UNIT_BY_FIELD,
	SLACK_ELEMENT_CARD_TUPLE_FIELD_LIST,
	SLACK_CARD_CARRIED_BY_LIST,
	SLACK_LOOKUP_LIMITS,
	SLACK_LOOKUP_SEARCH_ROW_FIELD_LIST,
	SLACK_CARDABLE_ROLE_LIST,
	ASK_MILO_SINGLE_CALL_REPORT_FIELD_LIST,
	listEnvelopeFor,
	refusalFor,
});
