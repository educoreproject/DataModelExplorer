#!/usr/bin/env node
'use strict';

// dataModelExplorerSearch.js — Multi-tool search across unified education data standards graph
//
// Query types (via CLI flags):
//   -search "query"        Hybrid search (keyword BM25 + vector, fused; --searchMode=hybrid|keyword|vector) across ALL standards
//   -findMappings "name"   Find an element's hub concepts (HubReference) + cross-standard equivalents
//   -compareCodesets "name" Compare codeset values between standards
//   -unmappedFields        DmeProperty nodes with no cross-standard mapping
//   -stats                 Counts by standard and role, mapping coverage
//   -rawCypher --query="..." Passthrough Cypher
//   -grep --pattern="..."  Pattern (regex) or fuzzy-name search over names / descriptions (--mode=regex|fuzzy)
//
// Outputs JSON to stdout, diagnostics to stderr.
//
// Control flow (lane S, 2026-10-05): every query handler answers through callback(err, result) and multi-step
// handlers run as qtools taskLists, TQ's CLI standard. neo4j-driver's promises are met in exactly one place,
// lib/runCypherQuery.js. Until then this file was async/await; the queries and their output are unchanged.

const os = require('os');
const path = require('path');
const neo4j = require('neo4j-driver');
const { pipeRunner, taskListPlus, mergeArgs } = new (require('qtools-asynchronous-pipe-plus'))();
const { runCypherQuery, runCypherQueryWithinTimeLimit } = require('./lib/runCypherQuery');
// ⟪lane GREP⟫ the regex mode's matcher: a worker thread stopped at the time limit (why not Cypher =~: lib/grepRegex.js)
const { matchRowsByRegex } = require('./lib/grepRegex');
// ⟪campaign P2⟫ the passport, read by contract (V2-C01/C04), and the embedder check every vector verb makes first (V2-C28)
const { readPassport } = require('./lib/passportReader');
// ⟪lane DES, 2026-10-12⟫ a LAYER node (StandardLayer) is not part of its standard's population: excluded from every count,
// name lookup and scan below, and reached through dme_structure (amendment B; DEVLOG-DES population audit)
const { LAYER_LABEL, notLayerNodeText } = require('./lib/layerScope');
// ⟪use-case forge Phase 5, 2026-10-30⟫ a USE-CASE node (a case, a story, a citation…) is not a data element: kept out of the
// element lookups (a citation bears the cited element's name), and its own edges' properties are shown by explore
const { useCaseNodeText, notUseCaseNodeText } = require('./lib/useCaseScope');
// ⟪EDUcoreDmeOntology finish, S2 (c)⟫ an ontology standard (its card's standardKind) is out of the data populations unless named
const { resolveOntologySourceList, andNotOntologyNodeTextFor, whereNotOntologyNodeTextFor, searchExcludedSourceListFor, ontologySearchModeFor } = require('./lib/ontologyScope');
const { NATIVE_IDENTIFIER_DECLARATION_CYPHER, nativeIdentifierDeclarationVerdictFor, nativeIdentifierPropertyNameListOf } = require('./lib/nativeIdentifier');
// ⟪lane BM25⟫ the search's legs (keyword BM25, vector), their graph checks and their fusion: one module for both search verbs
const { searchLegListFor, resolveSearchIndexes, resolveLegIndexes, searchAndFuse } = require('./lib/hybridRetrieval');
// W-D-1 (campaign P0, 2026-10-06): a refusal about the INPUT answers callback('', refusalFor(...)) and reaches stdout as
// JSON with exit 0; an ERROR (the tool could not run) stays callback(errorText) -> stderr, exit 1 (supervisor ruling 1)
const {
	refusalFor,
	listEnvelopeFor,
	VERB_INPUT_CONTRACT,
	VERB_FLAG_DEFAULT_BY_VERB,
	UNMAPPED_HUB_POLICY,
	hubSlotEdgeTypeList,
	allHubDecompositionEdgeTypeList,
	HUB_IDENTIFIER_EXAMPLE_CYPHER,
	DECLARED_CORRESPONDENCE_EDGE_TYPE,
	DECLARED_CORRESPONDENCE_LIST_CAP,
	DECLARED_CORRESPONDENCE_ROW_UNIT_TEXT,
	declaredCorrespondenceCypherFor,
	FIND_MAPPINGS_FIXED_IDENTIFIER_FIELD_LIST,
	FIND_MAPPINGS_COUNT_UNIT_BY_FIELD,
	FIND_MAPPINGS_CARD_INPUT_NOTE,
	EDC_URI_INPUT_PREFIX_LIST,
	INSTANCE_CONTEXT_PATH_RULE_LIST,
	MATCHED_INSTANCE_GROUP_LIST_CAP,
	HUB_TUPLE_SUMMARY_CAP,
	HUB_TUPLE_SUMMARY_CYPHER,
	COMPARE_CODESETS_ROW_CAP,
	GRAPH_WIDE_VALUE_TIER_JUDGMENT_COUNT_CYPHER,
	HUB_TERM_SLOT_LIST,
	compareCodesetsVerdictOf,
	valueCardPredicateTextFor,
	DECLARED_NODE_IDENTITY_MATCH_BASIS,
	declaredNodeIdentityPredicateTextFor,
	GRAPH_WIDE_DECLARED_VALUE_CORRESPONDENCE_COUNT_CYPHER,
	compareCodesetsVerdictTextOf,
	DECLARED_MAPPED_PROPERTY_NOTE_TEXT,
	DECLARED_CORRESPONDENCE_WITH_NODE_IDENTITY_ROW_UNIT_TEXT,
	findMappingsCountUnitByFieldFor,
	DECLARED_NODE_IDENTITY_EDGE_COUNT_CYPHER,
	STATS_DECLARED_CORRESPONDENCE_NOTE_TEXT,
	SEARCH_PAGE_SIZE,
	SEARCH_OVER_FETCH_FACTOR,
	SEARCH_OVER_FETCH_CAP,
	SEARCH_MODE_LEG_LIST_BY_NAME,
	SEARCH_RRF_CONSTANT,
	SEARCH_LEG_WINDOW_SIZE,
	SEARCH_SCORE_UNIT_BY_FIELD,
	queryEmbeddingLegListFor,
	searchScoreUnitByFieldFor,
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
} = require('./lib/toolPayloadContract');
// W-D-2 / W-D-5 / W-D-8 / W-D-9 (campaign P1): the live _source list and the hub standards are read from the graph
const { resolveStandardFilter, resolveHubList, familyExpansionFieldsFor } = require('./lib/liveInventory');
// X1 via the CLI: dme_raw_cypher is the model's own Cypher, so it passes the same read-only validator the HTTP / MCP /
// Slack seam uses (the READ session is the wall; this is the filter that also stops reads that fetch, LOAD CSV / apoc)
const validateReadOnly = require('../../../server/lib/cypher-validator');

const moduleName = path.basename(__filename).replace(/.js$/, '');

// =====================================================================
// CONFIG
// =====================================================================

// the ini section and the query embedder, with no graph connection: the API holds its own (the golden handle) and asks only this
const loadModuleConfig = (callback) => {
	const configFileProcessor = require('qtools-config-file-processor');

	const findProjectRoot = ({ rootFolderName = 'system', closest = true } = {}) =>
		__dirname.replace(new RegExp(`^(.*${closest ? '' : '?'}\\/${rootFolderName}).*$`), "$1");
	const projectRoot = findProjectRoot();

	const hostname = os.hostname();
	const configName = (hostname === 'qMini.local' || hostname === 'qbook.local') ? 'instanceSpecific/qbook' : '';
	const configDirPath = `${projectRoot}/configs/${configName}/`;

	const config = configFileProcessor.getConfig(`${moduleName}.ini`, configDirPath);
	if (!config || !config[moduleName]) {
		callback(`Config section [${moduleName}] not found in ${configDirPath}${moduleName}.ini`);
		return;
	}
	const moduleConfig = config[moduleName];

	// Create provider-agnostic embedder from config
	// An unresolved ini token ('<!voyageApiKey!>') means the Voyage API key is absent — no embedder
	if (moduleConfig.voyageApiKey && !moduleConfig.voyageApiKey.startsWith('<!')) {
		const { embeddingClient } = require('qtools-graph-forge-core');
		// ⟪campaign P2, V2-C28⟫ the query embedder is the reader's ONE declaration, checked against the passport before use
		const { QUERY_EMBEDDER_CONTRACT } = require('./lib/queryEmbedderContract');
		moduleConfig.embedder = embeddingClient.create({
			provider: QUERY_EMBEDDER_CONTRACT.provider,
			model: QUERY_EMBEDDER_CONTRACT.model,
			dimension: QUERY_EMBEDDER_CONTRACT.dimension,
			apiKey: moduleConfig.voyageApiKey,
			batchSize: 20
		});
	}

	callback('', moduleConfig);
};

const loadConfig = (callback) => {
	const { resolveContainerConnection } = require('../../../server/data-model/lib/user-graph/container-connection-resolver');
	loadModuleConfig((moduleConfigError, moduleConfig) => {
		if (moduleConfigError) {
			callback(moduleConfigError);
			return;
		}
		// Single source of truth: derive the bolt connection {boltUri,user,password} from the golden
		// container NAME (goldenContainerName) instead of reading redundant neo4j* fields. The
		// neo4j* properties below are the RESOLVED values consumed by withNeo4jSession.
		const { goldenContainerName } = moduleConfig;
		if (!goldenContainerName) {
			callback(`Config [${moduleName}] is missing goldenContainerName (the DME connection source of truth)`);
			return;
		}
		const { boltUri, user, password, error } = resolveContainerConnection(goldenContainerName);
		if (error) {
			callback(`Cannot resolve DME connection from goldenContainerName '${goldenContainerName}': ${error}`);
			return;
		}
		moduleConfig.neo4jBoltUri = boltUri;
		moduleConfig.neo4jUser = user;
		moduleConfig.neo4jPassword = password;
		callback('', moduleConfig);
	});
};

// =====================================================================
// NEO4J SESSION MANAGEMENT
// =====================================================================

// The session and driver are closed whether or not the handler failed; a close failure is reported in place
// of the handler's result, as the earlier try/finally did.
const withNeo4jSession = (config, { accessMode }, queryHandler, callback) => {
	if (accessMode !== neo4j.session.READ && accessMode !== neo4j.session.WRITE) {
		callback(`withNeo4jSession: accessMode must be neo4j.session.READ or neo4j.session.WRITE, named explicitly (got ${JSON.stringify(accessMode)})`);
		return;
	}
	const driver = neo4j.driver(
		config.neo4jBoltUri,
		neo4j.auth.basic(config.neo4jUser, config.neo4jPassword),
		{ encrypted: false }
	);
	// the mode is always EXPLICIT (sessionAccessModeFor), so a grep for session.WRITE finds every write session
	const session = driver.session({ defaultAccessMode: accessMode });

	queryHandler(session, (queryError, queryResult) => {
		session.close()
			.then(() => driver.close())
			.then(
				() => callback(queryError, queryResult),
				(closeError) => callback(closeError.message),
			);
	});
};

// =====================================================================
// HELPERS
// =====================================================================

const toNumber = (val) => {
	if (val === null || val === undefined) return 0;
	if (typeof val === 'number') return val;
	if (typeof val.toNumber === 'function') return val.toNumber();
	return Number(val);
};

// L8: an empty positional arg used to reach CONTAINS '' — matching EVERY node and running
// the three-branch findMappings subquery graph-wide before LIMIT. Reject empty names/queries
// with an explicit refusal instead. Returns the refusal text, or '' when the argument is usable.
// A flag given with no value ('--query=') reaches here as the BOOLEAN true from the CLI parser, which is not text: it used
// to pass as the string 'true' and crash the driver (measured 2026-10-06, -rawCypher --query=), so non-strings refuse too.
const emptyArgumentRefusal = (value, whatFor) =>
	typeof value !== 'string' || value.trim() === ''
		? `${whatFor} requires a non-empty argument — an empty value would match every node in the graph.`
		: '';

// L7: deep result serialization — Neo4j Integers become plain numbers at EVERY depth
// (nested node properties previously leaked {low, high} objects), node/relationship
// objects flatten to their properties, and `embedding` vectors are dropped (multi-KB
// float arrays that swamp an LLM consumer for zero value).
const serializeValue = (val) => {
	if (val === null || val === undefined) return val;
	if (neo4j.isInt(val)) return val.toNumber();
	if (Array.isArray(val)) return val.map(serializeValue);
	if (typeof val === 'object') {
		const source = val.properties ? val.properties : val;
		const out = {};
		for (const key of Object.keys(source)) {
			if (key === 'embedding') continue;
			out[key] = serializeValue(source[key]);
		}
		return out;
	}
	return val;
};

// ⟪standardsQueryService P1⟫ the rows of one page. params.pageNumber is never a CLI flag: only the standards query core sets it, and
// a verb without it answers its first page, which is the row list the CLI has always answered.
const rowOffsetOfPage = (params, pageSize) => ((params.pageNumber === undefined ? 1 : params.pageNumber) - 1) * pageSize;
const pageRowsOf = (rowList, params, pageSize) => rowList.slice(rowOffsetOfPage(params, pageSize), rowOffsetOfPage(params, pageSize) + pageSize);

// L7 output bounds — a popular hub or a graph-wide rawCypher would otherwise explode the
// JSON output (the known output-cap failure mode for LLM consumers).
const RAW_CYPHER_ROW_CAP = 1000;

// =====================================================================
// QUERY HANDLERS
// =====================================================================

// =====================================================================
// SEARCH — keyword (BM25) and vector legs, fused (lane BM25, 2026-10-10)
// =====================================================================
//
// TQ: "No BM25/fulltext is a bug." The forge graph now carries a fulltext index beside the vector index (graph-contract
// §10b); lib/hybridRetrieval.js runs the legs a searchMode names and fuses them by reciprocal rank. searchMode is INPUT
// with a declared default (VERB_FLAG_DEFAULT_BY_VERB: hybrid); keyword and vector run one leg; ⟪S3⟫ hybridWithText adds the
// embedText leg (each node's embedded texts) and embedText runs it alone. Every row says which leg
// found it, and both legs' ranks and raw scores; the payload carries what each score is measured in.
//
// W-D-10 (campaign P1): a filtered search over-fetches SEARCH_OVER_FETCH_FACTOR x the page (capped) in EACH leg so a small
// standard still fills it, and answers the §14 envelope. totalRowCount counts the distinct nodes the legs found inside
// their windows (overFetchWindow each), the most the search can say; a short filtered page says so in shortPageNote.

// ⟪S3⟫ said whenever the ontology rule ran a mode other than the one asked
const ontologyTextLegNoteFor = ({ searchMode, searchModeRun, sourceList }) =>
	`${sourceList.join(', ')} ${sourceList.length > 1 ? 'are ontology standards' : 'is an ontology standard'} (its card's standardKind): searchMode ${searchMode} ran as ${searchModeRun}, adding the embedText leg over its terms' embedded texts, definitions among them, so a phrase from a definition finds its term; name searchMode keyword or vector to run one leg`;

// searchModeRefusalFor — '' when the mode names a leg list, else the refusal (with the valid modes)
const searchModeRefusalFor = (verbName, searchMode) =>
	searchLegListFor(searchMode) ? '' : refusalFor(verbName, 'invalidSearchMode', `${verbName} searchMode '${searchMode}' is not one of ${Object.keys(SEARCH_MODE_LEG_LIST_BY_NAME).join(', ')}: hybrid fuses the keyword (BM25) and vector legs, keyword and vector run one; hybridWithText adds the embedText leg (each node's embedded texts, definitions among them), embedText runs it alone`, Object.keys(SEARCH_MODE_LEG_LIST_BY_NAME));

// a leg that embeds the query (vector, embedText) cannot run without the query embedder; a keyword-only search needs none
const embedderErrorFor = (searchMode, config) => {
	const embeddingLegList = queryEmbeddingLegListFor(searchLegListFor(searchMode));
	return embeddingLegList.length && !config.embedder ? `No embedder configured — the ${embeddingLegList.join(' and ')} leg${embeddingLegList.length > 1 ? 's' : ''} cannot run. Check voyageApiKey in dataModelExplorerSearch.ini (searchMode keyword needs none).` : '';
};

const searchAllStandards = (session, query, config, params, callback) => {
	const emptyQueryRefusal = emptyArgumentRefusal(query, '-search'); // L8
	if (emptyQueryRefusal) {
		callback('', refusalFor('search', 'emptyQuery', emptyQueryRefusal));
		return;
	}
	const modeRefusal = searchModeRefusalFor('search', params.searchMode);
	if (modeRefusal) {
		callback('', modeRefusal);
		return;
	}
	const embedderError = embedderErrorFor(params.searchMode, config);
	if (embedderError) {
		callback(embedderError);
		return;
	}
	const taskList = new taskListPlus();
	// ⟪campaign P2, V2-C28; lane BM25⟫ each leg's graph checks (passport, embedder, the two indexes) before anything is embedded
	taskList.push((args, next) => resolveSearchIndexes({ session, verbName: 'search', searchMode: params.searchMode }, (indexError, searchIndexes) => (indexError ? next(indexError, args) : next('', { ...args, searchIndexes }))));
	taskList.push((args, next) => {
		if (args.searchIndexes.refusal) {
			next('', args);
			return;
		}
		resolveStandardFilter(session, 'search', params.standard, (filterError, standardFilter) => (filterError ? next(filterError, args) : next('', { ...args, standardFilter })));
	});
	// ⟪EDUcoreDmeOntology finish, S2 (c)⟫ an ontology standard is searched only when named in standard
	taskList.push((args, next) => {
		if (args.searchIndexes.refusal || args.standardFilter.refusal) {
			next('', args);
			return;
		}
		resolveOntologySourceList(session, mergeArgs(args, next, 'ontologySourceList'));
	});
	// ⟪EDUcoreDmeOntology finish, S3⟫ a search naming only ontology standards in the default mode also runs the embedText leg
	// (ontologyScopeRule.json); the added leg's index is checked here, the mode's own legs were checked above
	taskList.push((args, next) => {
		if (args.searchIndexes.refusal || args.standardFilter.refusal) {
			next('', args);
			return;
		}
		const searchModeRun = ontologySearchModeFor({ searchMode: params.searchMode, namedSourceList: args.standardFilter.sourceList, ontologySourceList: args.ontologySourceList });
		const addedLegNameList = searchLegListFor(searchModeRun).filter((legName) => !searchLegListFor(params.searchMode).includes(legName));
		if (!addedLegNameList.length) {
			next('', { ...args, searchModeRun });
			return;
		}
		resolveLegIndexes({ session, verbName: 'search', legNameList: addedLegNameList }, (indexError, addedIndexes) => (indexError ? next(indexError, args) : next('', { ...args, searchModeRun, searchIndexes: { ...args.searchIndexes, ...addedIndexes } })));
	});
	taskList.push((args, next) => {
		if (args.searchIndexes.refusal || args.standardFilter.refusal) {
			next('', args);
			return;
		}
		const { sourceList } = args.standardFilter;
		const overFetchWindow = sourceList ? Math.min(SEARCH_PAGE_SIZE * SEARCH_OVER_FETCH_FACTOR, SEARCH_OVER_FETCH_CAP) : SEARCH_LEG_WINDOW_SIZE;
		const excludedSourceList = searchExcludedSourceListFor({ namedSourceList: sourceList, ontologySourceList: args.ontologySourceList });
		searchAndFuse({ session, queryText: query, embedder: config.embedder, searchMode: args.searchModeRun, legWindowSize: overFetchWindow, sourceList, excludedSourceList, vectorIndexName: args.searchIndexes.vectorIndexName, fulltextIndexName: args.searchIndexes.fulltextIndexName, embedTextIndexName: args.searchIndexes.embedTextIndexName }, (searchError, searchResult) =>
			searchError ? next(searchError, args) : next('', { ...args, overFetchWindow, searchResult }));
	});

	pipeRunner(taskList.getList(), {}, (err, args) => {
		if (err) {
			callback(err);
			return;
		}
		if (args.searchIndexes.refusal) {
			callback('', args.searchIndexes.refusal);
			return;
		}
		if (args.standardFilter.refusal) {
			callback('', args.standardFilter.refusal);
			return;
		}
		const { fusedRowList, legHitCountByName } = args.searchResult;
		const { sourceList } = args.standardFilter;
		const resultList = pageRowsOf(fusedRowList, params, SEARCH_PAGE_SIZE).map((oneRow) => ({
			...serializeValue(oneRow),
			labels: oneRow.labels.filter((labelName) => labelName !== 'ForgedNode' && labelName !== 'golden'),
		}));
		const searchPayload = {
			...listEnvelopeFor('search', resultList, fusedRowList.length),
			searchMode: params.searchMode,
			legHitCountByName,
			rrfConstant: SEARCH_RRF_CONSTANT,
			scoreUnitByField: searchScoreUnitByFieldFor(Object.keys(legHitCountByName)),
			overFetchWindow: args.overFetchWindow,
			...familyExpansionFieldsFor(args.standardFilter),
			...(args.searchModeRun !== params.searchMode ? { searchModeRun: args.searchModeRun, ontologyTextLegNote: ontologyTextLegNoteFor({ searchMode: params.searchMode, searchModeRun: args.searchModeRun, sourceList }) } : {}),
		};
		if (sourceList && resultList.length < SEARCH_PAGE_SIZE) {
			searchPayload.shortPageNote = `only ${resultList.length} of the nodes the search legs found within their ${args.overFetchWindow}-node windows belong to ${sourceList.join(', ')}; the page is short, not the standard`;
		}
		callback('', searchPayload);
	});
};

// =====================================================================
// MATCH RELATIONS — lane Q, 2026-10-04
// =====================================================================
//
// A match edge asserts one of four SKOS relations, one edge type each. Every match edge is a
// JUDGMENT carrying mappingConfidence / mappingKind / mappingSource (absent on graphs built before
// those fields existed). EXACT and CLOSE are the COMPOSING relations: two elements sharing a hub
// through them are 'equivalent' (EXACT x EXACT) or 'candidateEquivalent'. A BROAD or NARROW hop
// makes the pair only 'related' — both elements narrower than one broad tuple are not the same
// thing. Composing rows sort ahead of broad/narrow ones, so a LIMIT never drops them for those.
//
// Match edges no longer carry provenanceTier (TQ, 2026-10-04): mappingKind ('inferred' | 'authored')
// replaces it, and a debug judge's edges are recognised by mappingSource 'bridge-debug'.

const MATCH_EDGE_TYPE_LIST = ['EXACT_MATCH', 'CLOSE_MATCH', 'BROAD_MATCH', 'NARROW_MATCH'];
const COMPOSING_MATCH_EDGE_TYPE_LIST = ['EXACT_MATCH', 'CLOSE_MATCH'];
const MATCH_EDGE_PATTERN = MATCH_EDGE_TYPE_LIST.join('|');

const sharedHubDirectionOf = (nearMatchTypeExpression, farMatchTypeExpression) =>
	`CASE WHEN ${nearMatchTypeExpression} = 'EXACT_MATCH' AND ${farMatchTypeExpression} = 'EXACT_MATCH' THEN 'equivalent'
	      WHEN ${nearMatchTypeExpression} IN $composingMatchEdgeTypeList AND ${farMatchTypeExpression} IN $composingMatchEdgeTypeList THEN 'candidateEquivalent'
	      ELSE 'related' END`;

// findMappings returns at most FIND_MAPPINGS_ROW_CAP rows. Each relation present first gets up to
// FIND_MAPPINGS_ROWS_PER_RELATION rows (TQ/VIOLET_VALLEY ruling 2026-10-04: never silently drop a whole
// relation); the rest of the cap fills in composing-first, confidence order. Within a relation the rows are shared
// across source standards (interleaveRowsByStandard, 2026-10-05). truncatedRowCountByRelation and
// truncatedRowCountByRelationAndStandard say how many rows of each relation, and of each standard in it, were left out.
const FIND_MAPPINGS_ROW_CAP = 30;
const FIND_MAPPINGS_ROWS_PER_RELATION = Math.floor(FIND_MAPPINGS_ROW_CAP / MATCH_EDGE_TYPE_LIST.length);

const mappingRowRank = (row) => [
	COMPOSING_MATCH_EDGE_TYPE_LIST.includes(row.mappingType)
		&& (row.viaMatchType === null || COMPOSING_MATCH_EDGE_TYPE_LIST.includes(row.viaMatchType)) ? 0 : 1,
	-(row.confidence === null ? -1 : row.confidence),
];
const compareMappingRows = (rowA, rowB) => {
	const rankA = mappingRowRank(rowA);
	const rankB = mappingRowRank(rowB);
	return rankA[0] - rankB[0] || rankA[1] - rankB[1];
};

// Within one relation, rows are shared across SOURCE STANDARDS first (TQ, 2026-10-05: BirthDate's EXACT share was
// filled by 0.9 SIF/PESC rows and Ed-Fi's 0.7 rows never showed): round-robin by standard — standards in order of
// their best row, then by name — and within a standard by confidence. The relation's rows are then taken in that
// order, both for its guaranteed share and for any fill it wins.
const interleaveRowsByStandard = (rowListByStandard) => {
	const standardNameList = Object.keys(rowListByStandard).sort((standardNameA, standardNameB) =>
		compareMappingRows(rowListByStandard[standardNameA][0], rowListByStandard[standardNameB][0])
			|| (standardNameA < standardNameB ? -1 : standardNameA > standardNameB ? 1 : 0));
	const longestStandardRowCount = Math.max(0, ...standardNameList.map((standardName) => rowListByStandard[standardName].length));
	const interleavedRowList = [];
	for (let roundIndex = 0; roundIndex < longestStandardRowCount; roundIndex++) {
		standardNameList.forEach((standardName) => {
			const standardRow = rowListByStandard[standardName][roundIndex];
			if (standardRow) interleavedRowList.push(standardRow);
		});
	}
	return interleavedRowList;
};

// Each relation present gets up to FIND_MAPPINGS_ROWS_PER_RELATION rows; the rest of the cap is filled by merging the
// relations' remaining rows, at each step taking the best-ranked head (composing first, then confidence; ties to the
// earlier relation), so a relation's own standard order is never re-sorted away. Over sorted single-standard
// relations this is exactly the stable sort it replaces.
const allocateMappingRowsByRelation = (rowListByRelationAndStandard, totalRowCountByRelationAndStandard) => {
	const shownRowList = [];
	const leftoverRowListByRelation = {};
	const shownCountByRelationAndStandard = {};
	const takeRow = (edgeType, row) => {
		shownRowList.push(row);
		shownCountByRelationAndStandard[edgeType][row.fromSource] = (shownCountByRelationAndStandard[edgeType][row.fromSource] || 0) + 1;
	};
	MATCH_EDGE_TYPE_LIST.forEach((edgeType) => {
		shownCountByRelationAndStandard[edgeType] = {};
		const rowListByStandard = rowListByRelationAndStandard[edgeType] || {};
		Object.keys(rowListByStandard).forEach((standardName) => rowListByStandard[standardName].sort(compareMappingRows));
		const relationRowList = interleaveRowsByStandard(rowListByStandard);
		relationRowList.slice(0, FIND_MAPPINGS_ROWS_PER_RELATION).forEach((row) => takeRow(edgeType, row));
		leftoverRowListByRelation[edgeType] = relationRowList.slice(FIND_MAPPINGS_ROWS_PER_RELATION);
	});
	while (shownRowList.length < FIND_MAPPINGS_ROW_CAP) {
		const headRelationList = MATCH_EDGE_TYPE_LIST.filter((edgeType) => leftoverRowListByRelation[edgeType].length > 0);
		if (headRelationList.length === 0) break;
		const bestRelation = headRelationList.reduce((bestEdgeType, edgeType) =>
			compareMappingRows(leftoverRowListByRelation[edgeType][0], leftoverRowListByRelation[bestEdgeType][0]) < 0 ? edgeType : bestEdgeType);
		takeRow(bestRelation, leftoverRowListByRelation[bestRelation].shift());
	}

	const totalRowCountByRelation = {};
	const truncatedRowCountByRelation = {};
	const truncatedRowCountByRelationAndStandard = {};
	MATCH_EDGE_TYPE_LIST.forEach((edgeType) => {
		const standardTotalByName = totalRowCountByRelationAndStandard[edgeType] || {};
		truncatedRowCountByRelation[edgeType] = 0;
		Object.keys(standardTotalByName).forEach((standardName) => {
			const standardTruncatedCount = standardTotalByName[standardName] - (shownCountByRelationAndStandard[edgeType][standardName] || 0);
			totalRowCountByRelation[edgeType] = (totalRowCountByRelation[edgeType] || 0) + standardTotalByName[standardName];
			truncatedRowCountByRelation[edgeType] += standardTruncatedCount;
			truncatedRowCountByRelationAndStandard[edgeType] = truncatedRowCountByRelationAndStandard[edgeType] || {};
			truncatedRowCountByRelationAndStandard[edgeType][standardName] = standardTruncatedCount;
		});
	});
	return {
		shownRowList: shownRowList.sort(compareMappingRows),
		totalRowCountByRelation,
		truncatedRowCountByRelation,
		truncatedRowCountByRelationAndStandard,
	};
};

const JUDGMENT_FIELD_NAME_LIST = [
	'mappingConfidence',
	'mappingKind',
	'mappingSource',
	'viaMappingConfidence',
	'viaMappingKind',
	'viaMappingSource',
	// ⟪campaign P3, W-B-4 (a)⟫ the judge's own stated reason, on the edge since P3: a reader QUOTES it rather than
	// inventing one (PLAN A3: askMilo invented reasons for confidence values)
	'mappingRationale',
	'viaMappingRationale',
];
const JUDGMENT_CONFIDENCE_FIELD_NAME_LIST = ['mappingConfidence', 'viaMappingConfidence'];

// =====================================================================
// INSTANCE NODES (HAS_INSTANCE) — lane D, 2026-10-01
// =====================================================================
//
// SIF and PESC write their hub mapping edges onto INSTANCE nodes, not onto the element the
// DME finds. A SIF Question (DmeProperty) -[:HAS_INSTANCE]-> one Field (DmeInstance since P3) per object it
// appears in; a PESC element declaration (DmeProperty) -[:HAS_INSTANCE]-> one occurrence
// (DmeInstance since P3) per place it appears in the document. The bridges fan their verdicts out onto
// those instances, so the declaration itself carries no mapping edge. A standard with no
// HAS_INSTANCE edges reduces every arm below to its old self.
//
// An instance's GROUP is where it sits: the SIF Object that owns the Field (HAS_FIELD), else the
// PESC occurrence's sectionPath. When neither exists the instance contributes no group name —
// the count still includes it, and no group is invented.
//
// Instance fields are attached to a row ONLY when the row involves instances (an absent field
// means "no instances", never null), so rows of a standard without instances serialize exactly as before.

const instanceGroupOf = (instanceVariable) =>
	`coalesce(head([(groupObject:ForgedNode)-[:HAS_FIELD]->(${instanceVariable}) | groupObject.name]), ${instanceVariable}.sectionPath)`;

const declarationOf = (instanceVariable) =>
	`head([(declaration:ForgedNode)-[:HAS_INSTANCE]->(${instanceVariable}) | declaration])`;

const INSTANCE_FIELD_NAME_LIST = [
	'fromElementId',
	'instanceOf',
	'instanceGroupList',
	'instanceCount',
	'viaInstanceGroupList',
	'viaInstanceCount',
];

const INSTANCE_GROUP_LIST_NAME_LIST = ['instanceGroupList', 'viaInstanceGroupList'];
const INSTANCE_GROUP_LIST_CAP = 25;

// W-D-6 (campaign P1): a node matches findMappings by name (contains, any case) or EXACTLY by any identifier in
// identifierFieldList — the fixed ones plus every native identifier property the graph's standards declare (⟪lane zbE,
// E1-1⟫ read per call by findMappingsIdentifierFieldListFor), so a hub standard's own identifier finds its hub leaf, and
// the incoming arm then reaches every source element mapped to it
const findMappingsIdentifierFieldListFor = (nativeIdentifierDeclarationList) => [...FIND_MAPPINGS_FIXED_IDENTIFIER_FIELD_LIST, ...nativeIdentifierPropertyNameListOf(nativeIdentifierDeclarationList)];
const findMappingsNameOrIdentifierPredicateFor = (nodeVariable, identifierFieldList) => [
	`toLower(${nodeVariable}.name) CONTAINS toLower($name)`,
	...identifierFieldList.map((identifierFieldName) => `${nodeVariable}.${identifierFieldName} = $name`),
].join(' OR ');
// ⟪campaign P4a, Q9⟫ an instance also matches by a segment of its context path above its own name (the first
// INSTANCE_CONTEXT_PATH_RULE_LIST rule whose field it carries), so SIF …/RaceList/Race/Code is found by 'race'
const instanceContextSegmentListOf = (nodeVariable) => `CASE ${INSTANCE_CONTEXT_PATH_RULE_LIST.map(({ pathFieldName, leadingSegmentDropCount }) =>
	`WHEN ${nodeVariable}.${pathFieldName} IS NOT NULL THEN split(${nodeVariable}.${pathFieldName}, '/')[${leadingSegmentDropCount}..-1]`).join(' ')} ELSE [] END`;
const instanceContextPathPredicateFor = (nodeVariable) =>
	`(${nodeVariable}.role = 'DmeInstance' AND any(contextSegment IN ${instanceContextSegmentListOf(nodeVariable)} WHERE toLower(contextSegment) CONTAINS toLower($name)))`;
// ⟪EDUcoreDmeOntology finish, S2 (c)⟫ an ontology standard's names are out of the scan (empty text when the graph holds none)
const findMappingsMatchPredicateFor = (nodeVariable, identifierFieldList, ontologySourceList) => `(${notLayerNodeText(nodeVariable)} AND ${notUseCaseNodeText(nodeVariable)}${andNotOntologyNodeTextFor(nodeVariable, ontologySourceList)} AND (${findMappingsNameOrIdentifierPredicateFor(nodeVariable, identifierFieldList)} OR ${instanceContextPathPredicateFor(nodeVariable)}))`;

// ⟪standardsQueryService P1.1⟫ AN EXACT STABLEID NEEDS NO SCAN. The predicate above reads every node, 8 to 10 s a time on the demo server's vCPU and three times a call (CPU-bound, measured: no disk reads
// during a scan). An input carrying '/' that IS a stableId answers by the index instead: a context segment cannot hold a '/', and on this graph no name or other identifier holds such a stableId
// (test/find-mappings-exact-lookup-live.test.js checks that on the golden it runs against, so a golden where it stops being true fails a gate). A no-slash stableId can be inside a name ('ceterms:Credential' is).
// TRAP: A NAME SEARCH KEEPS THE PREDICATE IN EVERY QUERY. Reusing the first scan's list by stableId looks free and is not: which row a tie keeps (head(collect)) and the order of a capped group
// list follow the order the PLAN delivers nodes in, stated nowhere. Tried, and 'race' and 'name' changed bytes: IN with an index, ORDER BY id(n), and IN with USING SCAN. So only the exact form changes plan.
const EXACT_STABLE_ID_MARK = '/';
const matchedNodeByStableIdPredicateFor = (nodeVariable) => `${nodeVariable}.stableId IN $matchedStableIdList`;
const scanForMatchedNodes = (session, nameOrId, identifierFieldList, ontologySourceList, callback) => {
	runCypherQuery(session, `MATCH (n:ForgedNode) WHERE ${findMappingsMatchPredicateFor('n', identifierFieldList, ontologySourceList)}
		RETURN count(n) AS matchedNodeCount, count(CASE WHEN ${findMappingsNameOrIdentifierPredicateFor('n', identifierFieldList)} THEN null ELSE 1 END) AS instancePathMatchedNodeCount, collect(n.stableId) AS matchedStableIdList`,
		{ name: nameOrId }, (scanError, scanResult) => {
			if (scanError) {
				callback(scanError);
				return;
			}
			const scanRecord = scanResult.records[0];
			callback('', {
				matchedNodeCount: toNumber(scanRecord.get('matchedNodeCount')),
				instancePathMatchedNodeCount: toNumber(scanRecord.get('instancePathMatchedNodeCount')),
				matchedStableIdList: scanRecord.get('matchedStableIdList'),
			});
		});
};
// admitScan, when given (the standards query core), is asked before a scan and may refuse it: an exact element never scans, so it never counts against the core's cap on scans.
const SCAN_NOT_ADMITTED_TEXT = 'scanNotAdmitted';
const resolveMatchedNodes = (session, nameOrId, identifierFieldList, ontologySourceList, admitScan, callback) => {
	const scanIfAdmitted = () => {
		if (admitScan && !admitScan()) {
			callback(SCAN_NOT_ADMITTED_TEXT);
			return;
		}
		scanForMatchedNodes(session, nameOrId, identifierFieldList, ontologySourceList, callback);
	};
	const isEdcUriInput = EDC_URI_INPUT_PREFIX_LIST.some((onePrefix) => nameOrId.startsWith(onePrefix));
	if (!isEdcUriInput && !nameOrId.includes(EXACT_STABLE_ID_MARK)) {
		scanIfAdmitted();
		return;
	}
	runCypherQuery(session, `MATCH (n:ForgedNode {stableId: $name}) WHERE ${notLayerNodeText('n')} AND ${notUseCaseNodeText('n')} RETURN n.stableId AS stableId, 'HubReference' IN labels(n) AS isHubCard`, { name: nameOrId }, (exactError, exactResult) => {
		if (exactError) {
			callback(exactError);
			return;
		}
		if (exactResult.records.length === 0 && isEdcUriInput) {
			callback('', { matchedNodeCount: 0, matchedStableIdList: [], instancePathMatchedNodeCount: 0 });
			return;
		}
		if (exactResult.records.length === 0) {
			scanIfAdmitted();
			return;
		}
		callback('', { matchedNodeCount: 1, matchedStableIdList: [exactResult.records[0].get('stableId')], instancePathMatchedNodeCount: 0, isExactStableId: true, isExactHubCard: exactResult.records[0].get('isHubCard') });
	});
};

const findMappings = (session, nameOrId, reportMatchedStableIdList, admitScan, callback) => {
	const emptyNameRefusal = emptyArgumentRefusal(nameOrId, '-findMappings'); // L8
	if (emptyNameRefusal) {
		callback('', refusalFor('findMappings', 'emptyName', emptyNameRefusal));
		return;
	}
	const taskList = new taskListPlus();
	taskList.push((args, next) => resolveHubList(session, mergeArgs(args, next, 'hubInventory')));
	// ⟪lane zbE, E1-1⟫ which property carries each standard's own identifier, from the graph; a graph whose standards
	// declare none (built before educoreForge lane A2) is refused by name, never searched as if CEDS's were everyone's
	taskList.push((args, next) => runCypherQuery(session, NATIVE_IDENTIFIER_DECLARATION_CYPHER, {}, (err, declarationResult) => {
		if (err) {
			next(err, args);
			return;
		}
		const verdict = nativeIdentifierDeclarationVerdictFor(declarationResult.records.map((oneRecord) => ({ sourceKey: oneRecord.get('sourceKey'), nativeIdentifierPropertyName: oneRecord.get('nativeIdentifierPropertyName') })));
		if (verdict.refusalName) {
			next('skipRestOfPipe', { ...args, nativeIdentifierRefusal: refusalFor('findMappings', verdict.refusalName, verdict.reason) });
			return;
		}
		next('', { ...args, identifierFieldList: findMappingsIdentifierFieldListFor(verdict.declarationList) });
	}));
	taskList.push((args, next) => resolveOntologySourceList(session, mergeArgs(args, next, 'ontologySourceList')));
	taskList.push((args, next) => resolveMatchedNodes(session, nameOrId, args.identifierFieldList, args.ontologySourceList, admitScan, (resolveError, matched) => {
		if (resolveError) {
			next(resolveError, args);
			return;
		}
		if (reportMatchedStableIdList) {
			reportMatchedStableIdList(matched.matchedStableIdList);
		}
		next('', {
			...args,
			matchPredicateFor: matched.isExactStableId ? matchedNodeByStableIdPredicateFor : (nodeVariable) => findMappingsMatchPredicateFor(nodeVariable, args.identifierFieldList, args.ontologySourceList),
			matchQueryParameters: matched.isExactStableId ? { matchedStableIdList: matched.matchedStableIdList } : { name: nameOrId },
			matchedNodeCount: matched.matchedNodeCount,
			instancePathMatchedNodeCount: matched.instancePathMatchedNodeCount,
			isExactHubCard: matched.isExactHubCard === true,
		});
	}));
	taskList.push((args, next) => {
		if (args.matchedNodeCount === 0) {
			next('', args);
			return;
		}
		runFindMappingsQuery(session, args.matchPredicateFor, args.matchQueryParameters, args.hubInventory.hubList, args.isExactHubCard, mergeArgs(args, next, 'mappingResult'));
	});
	// ⟪campaign P4a, Q9⟫ where the matched instances sit: per standard, the groups (SIF objects, PESC sections) holding an
	// instance the input matched directly or through its declaration, whether or not it carries a mapping
	taskList.push((args, next) => {
		if (args.matchedNodeCount === 0) {
			next('', args);
			return;
		}
		runCypherQuery(session, `
			MATCH (n:ForgedNode) WHERE ${args.matchPredicateFor('n')}
			OPTIONAL MATCH (n)-[:HAS_INSTANCE]->(declaredInstance:ForgedNode)
			WITH n, collect(declaredInstance) AS declaredInstanceList
			WITH CASE WHEN n.role = 'DmeInstance' THEN [n] ELSE declaredInstanceList END AS instanceList
			UNWIND instanceList AS instanceNode
			WITH DISTINCT instanceNode
			WITH instanceNode._source AS source, ${instanceGroupOf('instanceNode')} AS groupName
			WITH source, count(*) AS matchedInstanceCount, collect(DISTINCT groupName) AS groupList
			RETURN source, matchedInstanceCount, size(groupList) AS matchedInstanceGroupCount, groupList[..$groupListCap] AS groupList
			ORDER BY source
		`, { ...args.matchQueryParameters, groupListCap: neo4j.int(MATCHED_INSTANCE_GROUP_LIST_CAP) }, mergeArgs(args, next, 'matchedInstanceGroupResult'));
	});
	// ⟪campaign P4a, Q1⟫ the EDGES and ELEMENTS behind every tuple the rows reach, counted from the graph: rows are views
	taskList.push((args, next) => {
		if (args.matchedNodeCount === 0) {
			next('', args);
			return;
		}
		const toIdList = [...new Set(args.mappingResult.records.reduce((soFar, standardRecord) => soFar.concat(standardRecord.get('toIdList')), []))];
		runCypherQuery(session, HUB_TUPLE_SUMMARY_CYPHER, { toIdList }, mergeArgs(args, next, 'hubTupleResult'));
	});
	// ⟪ctdlHub P7⟫ published cross-IRI assertions touching a matched node: listed APART, never a mapping row or count
	taskList.push((args, next) => {
		if (args.matchedNodeCount === 0) {
			next('', args);
			return;
		}
		runCypherQuery(session, declaredCorrespondenceCypherFor(args.matchPredicateFor('focus')), { ...args.matchQueryParameters, declaredCorrespondenceCap: neo4j.int(DECLARED_CORRESPONDENCE_LIST_CAP), declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS }, mergeArgs(args, next, 'declaredCorrespondenceResult'));
	});
	// ⟪lane R6⟫ nothing matched: what each hub's card identifier looks like, read from its own cards
	taskList.push((args, next) => {
		if (args.matchedNodeCount !== 0) {
			next('', args);
			return;
		}
		runCypherQuery(session, HUB_IDENTIFIER_EXAMPLE_CYPHER, { hubNameList: args.hubInventory.hubList.map(({ hubName }) => hubName) }, mergeArgs(args, next, 'hubIdentifierExampleResult'));
	});
	pipeRunner(taskList.getList(), {}, (err, args) => {
		if (err === 'skipRestOfPipe') {
			callback('', args.nativeIdentifierRefusal);
			return;
		}
		if (err) {
			callback(err);
			return;
		}
		if (args.matchedNodeCount === 0) {
			callback('', refusalFor('findMappings', 'nothingMatched',
				`'${nameOrId}' matches no node by name, ${args.identifierFieldList.join(', ')}; ${hubIdentifierExampleText(args.hubInventory.hubList, args.hubIdentifierExampleResult)} — read one from dme_search or dme_explore.`));
			return;
		}
		callback('', {
			...shapeFindMappingsResult(args.mappingResult, args.hubInventory.hubList),
			...shapeHubTupleSummary(args.hubTupleResult),
			matchedNodeCount: args.matchedNodeCount,
			instancePathMatchedNodeCount: args.instancePathMatchedNodeCount,
			matchedInstanceGroupSummaryList: args.matchedInstanceGroupResult.records.map((sourceRecord) => ({
				source: sourceRecord.get('source'),
				matchedInstanceCount: toNumber(sourceRecord.get('matchedInstanceCount')),
				matchedInstanceGroupCount: toNumber(sourceRecord.get('matchedInstanceGroupCount')),
				groupList: sourceRecord.get('groupList'),
			})),
			countUnitByField: findMappingsCountUnitByFieldFor(toNumber(args.declaredCorrespondenceResult.records[0].get('declaredNodeIdentityCount'))),
			hubList: hubListFieldOf(args.hubInventory.hubList),
			...(args.isExactHubCard ? { cardInputNote: FIND_MAPPINGS_CARD_INPUT_NOTE } : {}),
			...declaredCorrespondenceFieldsOf(args.declaredCorrespondenceResult.records[0]),
		});
	});
};

// ⟪ctdlHub P7⟫ the declared-correspondence block of a payload: the capped list, its count, and what a row is (NOT a mapping)
// ⟪phase 0b, ruling (b)⟫ with a declared node identity among the rows: their count, and a row unit that says they count as mapped
const declaredCorrespondenceFieldsOf = (correspondenceRecord) => {
	const declaredNodeIdentityCount = toNumber(correspondenceRecord.get('declaredNodeIdentityCount'));
	return {
		declaredCorrespondenceList: correspondenceRecord.get('declaredCorrespondenceList').map(serializeValue),
		declaredCorrespondenceCount: toNumber(correspondenceRecord.get('declaredCorrespondenceCount')),
		...(declaredNodeIdentityCount > 0 ? { declaredNodeIdentityCount } : {}),
		declaredCorrespondenceRowUnit: declaredNodeIdentityCount > 0 ? DECLARED_CORRESPONDENCE_WITH_NODE_IDENTITY_ROW_UNIT_TEXT : DECLARED_CORRESPONDENCE_ROW_UNIT_TEXT,
	};
};

// ⟪ctdlHub P7⟫ the hub standards' _source values, in hub order
const hubSourceListOf = (hubList) => hubList.map((hubRow) => hubRow.hubSource);
// ⟪hubGeneration phase 0b⟫ a declared node identity names a hub STANDARD's node (its _source); its row names that hub by the HubDefinition
const hubNameBySourceOf = (hubList) => Object.fromEntries(hubList.map(({ hubSource, hubName }) => [hubSource, hubName]));
// the single-hub payloads named THE hub standard in one string field (hubStandard); it is kept where the graph holds one
// hub, beside hubStandardList, and absent where it holds several (one string cannot name two)
const legacyHubStandardFieldOf = (hubList) => (hubList.length === 1 ? { hubStandard: hubList[0].hubSource } : {});
// ⟪ctdlHub P7⟫ the hubs a payload names (top-level hubList): what each hub is, never its internals
const hubListFieldOf = (hubList) => hubList.map(({ hubName, hubSource, hubVersion }) => ({ hubName, hubSource, hubVersion }));

// what a hub card identifier looks like, per hub: its declared canonicalKeyName and, read from its own cards
// (HUB_IDENTIFIER_EXAMPLE_CYPHER), the lowest canonicalKey of each tier, e.g. 'P000001 (property) or OV000002113286 (value)'
const hubIdentifierExampleText = (hubList, exampleResult) => {
	const exampleTextByHubName = exampleResult.records.reduce((soFar, exampleRecord) => {
		const hubName = exampleRecord.get('hubName');
		const tierExampleText = `${exampleRecord.get('exampleCanonicalKey')} (${exampleRecord.get('referenceTier')})`;
		return { ...soFar, [hubName]: soFar[hubName] ? `${soFar[hubName]} or ${tierExampleText}` : tierExampleText };
	}, {});
	return hubList.map(({ canonicalKeyName, hubName }) => {
		if (!canonicalKeyName) {
			// SAID so, never given a stand-in name
			return `${hubName}'s HubDefinition names no canonicalKeyName`;
		}
		const exampleText = exampleTextByHubName[hubName];
		return exampleText ? `a ${canonicalKeyName} looks like ${exampleText}` : `a ${hubName} card identifier is its ${canonicalKeyName} (its cards carry none to show)`;
	}).join('; ');
};

// W-D-5: the incoming arm reads EVERY hub slot, built from the one declared list. W-D-7: each arm returns the element's
// stableId (fromStableId) and the rows are folded to ONE per mapping (FIND_MAPPINGS_ROW_IDENTITY_FIELD_LIST) before
// they are counted, so two matched nodes reaching one (element, hub, relation) no longer count twice.
// ⟪ctdlHub P7⟫ every hub of the graph: a card decomposes through its own hub's slot edges (the alternation over the hubs is
// exactly one edge type on a single-hub graph), every row names its card's hub (hubName; toSource is that hub), and the
// rows are grouped by hub before the cap. Two elements pair only through ONE card, so no pair crosses hubs.
// A term-tier card (CTDL) has no canonicalKey; its identifier is its termIri.
const HUB_CARD_IDENTIFIER_TEXT = 'coalesce(hub.canonicalKey, hub.termIri)';
const hubDecompositionMatchTextFor = (hubNameList) => [['DOMAIN', 'cd'], ['PROPERTY', 'cp'], ['RANGE', 'cr'], ['VALUE', 'cv'], ['QUALIFIER', 'cq']]
	.map(([slotName, leafVariableName]) => `OPTIONAL MATCH (hub)-[:${hubSlotEdgeTypeList(hubNameList, slotName).join('|')}]->(${leafVariableName}:ForgedNode)`)
	.join('\n\t\t\t');
const runFindMappingsQuery = (session, matchPredicateFor, matchQueryParameters, hubList, isExactHubCard, callback) => {
	const hubNameList = hubList.map((hubRow) => hubRow.hubName);
	const incomingHubEdgePattern = allHubDecompositionEdgeTypeList(hubNameList).join('|');
	const hubDecompositionMatchText = hubDecompositionMatchTextFor(hubNameList);
	const incomingRowText = `			WITH n, hub, m, src, ${declarationOf('src')} AS srcDeclaration
			WITH n, hub, coalesce(srcDeclaration, src) AS sourceElement, srcDeclaration IS NOT NULL AS sourceIsInstanced,
			     type(m) AS srcMatchType, m.mappingConfidence AS srcConfidence, m.predicate AS srcPredicate, m.mappingConfidence AS srcMappingConfidence, m.mappingKind AS srcMappingKind, m.mappingSource AS srcMappingSource, m.mappingRationale AS srcMappingRationale,
			     CASE WHEN srcDeclaration IS NULL THEN null ELSE ${instanceGroupOf('src')} END AS srcGroupName
			WITH n, hub, sourceElement, sourceIsInstanced, srcMatchType, srcConfidence, srcPredicate, srcMappingConfidence, srcMappingKind, srcMappingSource, srcMappingRationale,
			     collect(DISTINCT srcGroupName) AS srcGroupList, count(*) AS srcInstanceCount
			${hubDecompositionMatchText}
			RETURN 'incoming' AS direction, sourceElement._source AS fromSource, sourceElement.name AS fromName, sourceElement.stableId AS fromStableId,
			       hub.hubName AS toSource, hub.hubName AS hubName, hub.name AS toName, ${HUB_CARD_IDENTIFIER_TEXT} AS toId,
			       srcMatchType AS mappingType, srcConfidence AS confidence,
			       srcPredicate AS matchPredicate,
			       srcMappingConfidence AS mappingConfidence, srcMappingKind AS mappingKind, srcMappingSource AS mappingSource, srcMappingRationale AS mappingRationale,
			       null AS viaMatchType, null AS viaConfidence, null AS viaPredicate,
			       null AS viaMappingConfidence, null AS viaMappingKind, null AS viaMappingSource, null AS viaMappingRationale,
			       cd.name AS hubDomain, cp.name AS hubProperty,
			       coalesce(cr.name, hub.rangeDatatype) AS hubRange, cv.name AS hubValue, cq.name AS hubQualifier,
			       CASE WHEN sourceIsInstanced THEN sourceElement._id ELSE null END AS fromElementId,
			       null AS instanceOf,
			       CASE WHEN sourceIsInstanced THEN srcGroupList ELSE null END AS instanceGroupList,
			       CASE WHEN sourceIsInstanced THEN srcInstanceCount ELSE null END AS instanceCount,
			       null AS viaInstanceGroupList, null AS viaInstanceCount
`;
	runCypherQuery(session, `
		MATCH (n:ForgedNode)
		WHERE ${matchPredicateFor('n')}
		// An instance whose declaration ALSO matched is reported through that declaration (the
		// outgoingViaInstance arm, grouped), not again as one loose same-named row per instance.
		WITH n
		WHERE NOT EXISTS {
			MATCH (matchedDeclaration:ForgedNode)-[:HAS_INSTANCE]->(n)
			WHERE ${matchPredicateFor('matchedDeclaration')}
		}
		CALL {
			WITH n
			// outgoing: this element resolves to a hub tuple (a HubReference), shown via
			// its decomposed hub domain/property, under any of the four relations.
			MATCH (n)-[m:${MATCH_EDGE_PATTERN}]->(hub:HubReference)
			${hubDecompositionMatchText}
			WITH n, m, hub, cd, cp, cr, cv, cq, ${declarationOf('n')} AS nDeclaration
			RETURN 'outgoing' AS direction, n._source AS fromSource, n.name AS fromName, n.stableId AS fromStableId,
			       hub.hubName AS toSource, hub.hubName AS hubName, hub.name AS toName, ${HUB_CARD_IDENTIFIER_TEXT} AS toId,
			       type(m) AS mappingType, m.mappingConfidence AS confidence,
			       m.predicate AS matchPredicate,
			       m.mappingConfidence AS mappingConfidence, m.mappingKind AS mappingKind, m.mappingSource AS mappingSource, m.mappingRationale AS mappingRationale,
			       null AS viaMatchType, null AS viaConfidence, null AS viaPredicate,
			       null AS viaMappingConfidence, null AS viaMappingKind, null AS viaMappingSource, null AS viaMappingRationale,
			       cd.name AS hubDomain, cp.name AS hubProperty,
			       coalesce(cr.name, hub.rangeDatatype) AS hubRange, cv.name AS hubValue, cq.name AS hubQualifier,
			       CASE WHEN nDeclaration IS NULL THEN null ELSE n._id END AS fromElementId,
			       nDeclaration.name AS instanceOf,
			       CASE WHEN nDeclaration IS NULL THEN null ELSE [groupName IN [${instanceGroupOf('n')}] WHERE groupName IS NOT NULL] END AS instanceGroupList,
			       CASE WHEN nDeclaration IS NULL THEN null ELSE 1 END AS instanceCount,
			       null AS viaInstanceGroupList, null AS viaInstanceCount
			UNION
			WITH n
			// shared-hub pair: another standard's element resolving to the SAME hub tuple.
			// Conservativity: 'equivalent' ONLY when BOTH hops are EXACT_MATCH (two judgments of
			// sameness); an EXACT/CLOSE pair with a CLOSE hop is a hypothesis, 'candidateEquivalent';
			// any BROAD/NARROW hop makes it 'related' (sharedHubDirectionOf). Both hops' evidence is returned: the
			// far element's edge in mappingType/confidence/matchPredicate, n's own edge in
			// viaMatchType/viaConfidence/viaPredicate — never a fabricated combined score.
			// A far INSTANCE is reported as its declaration, its instances grouped and counted.
			MATCH (n)-[mNear:${MATCH_EDGE_PATTERN}]->(hub:HubReference)<-[m:${MATCH_EDGE_PATTERN}]-(other:ForgedNode)
			WHERE other <> n
			WITH n, mNear, hub, m, other, ${declarationOf('other')} AS otherDeclaration
			WITH n, mNear, hub, m, other, otherDeclaration, coalesce(otherDeclaration, other) AS farElement
			WHERE NOT (farElement)-[:HAS_INSTANCE]->(n)
			WITH n, mNear, hub, farElement, otherDeclaration IS NOT NULL AS farIsInstanced,
			     type(m) AS farMatchType, m.mappingConfidence AS farConfidence, m.predicate AS farPredicate, m.mappingConfidence AS farMappingConfidence, m.mappingKind AS farMappingKind, m.mappingSource AS farMappingSource, m.mappingRationale AS farMappingRationale,
			     CASE WHEN otherDeclaration IS NULL THEN null ELSE ${instanceGroupOf('other')} END AS farGroupName
			WITH n, mNear, hub, farElement, farIsInstanced, farMatchType, farConfidence, farPredicate, farMappingConfidence, farMappingKind, farMappingSource, farMappingRationale,
			     collect(DISTINCT farGroupName) AS farGroupList, count(*) AS farInstanceCount
			${hubDecompositionMatchText}
			RETURN ${sharedHubDirectionOf('type(mNear)', 'farMatchType')} AS direction,
			       farElement._source AS fromSource, farElement.name AS fromName, farElement.stableId AS fromStableId,
			       hub.hubName AS toSource, hub.hubName AS hubName, hub.name AS toName, ${HUB_CARD_IDENTIFIER_TEXT} AS toId,
			       farMatchType AS mappingType, farConfidence AS confidence,
			       farPredicate AS matchPredicate,
			       farMappingConfidence AS mappingConfidence, farMappingKind AS mappingKind, farMappingSource AS mappingSource, farMappingRationale AS mappingRationale,
			       type(mNear) AS viaMatchType, mNear.mappingConfidence AS viaConfidence, mNear.predicate AS viaPredicate,
			       mNear.mappingConfidence AS viaMappingConfidence, mNear.mappingKind AS viaMappingKind, mNear.mappingSource AS viaMappingSource, mNear.mappingRationale AS viaMappingRationale,
			       cd.name AS hubDomain, cp.name AS hubProperty,
			       coalesce(cr.name, hub.rangeDatatype) AS hubRange, cv.name AS hubValue, cq.name AS hubQualifier,
			       CASE WHEN farIsInstanced THEN farElement._id ELSE null END AS fromElementId,
			       null AS instanceOf,
			       CASE WHEN farIsInstanced THEN farGroupList ELSE null END AS instanceGroupList,
			       CASE WHEN farIsInstanced THEN farInstanceCount ELSE null END AS instanceCount,
			       null AS viaInstanceGroupList, null AS viaInstanceCount
	UNION
			WITH n
			// incoming: when n is a hub leaf (class, property, range, value or qualifier — any slot), the source
			// elements that resolve to a tuple containing it. The hub decomposes like every other arm (no n.name stand-ins).
			// A source INSTANCE is reported as its declaration, its instances grouped and counted.
			MATCH (n)<-[:${incomingHubEdgePattern}]-(hub:HubReference)<-[m:${MATCH_EDGE_PATTERN}]-(src:ForgedNode)
${incomingRowText}	UNION
			${isExactHubCard ? `WITH n
			// ⟪cardUriAnswers⟫ n IS the hub card, asked for by its exact uri: the source elements mapped to this one card
			MATCH (hub:HubReference)<-[m:${MATCH_EDGE_PATTERN}]-(src:ForgedNode) WHERE hub = n
${incomingRowText}	UNION
			` : ''}WITH n
			// outgoingViaInstance: n is a declaration (SIF Question, PESC element) whose mappings
			// live on its instances. One row per hub tuple and verdict, carrying the instance
			// groups (SIF objects / PESC sections) that hold it and how many instances do.
			MATCH (n)-[:HAS_INSTANCE]->(instanceNode:ForgedNode)-[m:${MATCH_EDGE_PATTERN}]->(hub:HubReference)
			WITH n, hub, type(m) AS instMatchType, m.mappingConfidence AS instConfidence, m.predicate AS instPredicate, m.mappingConfidence AS instMappingConfidence, m.mappingKind AS instMappingKind, m.mappingSource AS instMappingSource, m.mappingRationale AS instMappingRationale,
			     ${instanceGroupOf('instanceNode')} AS instGroupName
			// the rationale is per-instance evidence, not part of the verdict: grouping by it split one verdict into
			// fragments with partial counts. min() keeps one recorded text, deterministically (null only when none is)
			WITH n, hub, instMatchType, instConfidence, instPredicate, instMappingConfidence, instMappingKind, instMappingSource,
			     min(instMappingRationale) AS instMappingRationale,
			     collect(DISTINCT instGroupName) AS instGroupList, count(*) AS instInstanceCount
			${hubDecompositionMatchText}
			RETURN 'outgoingViaInstance' AS direction, n._source AS fromSource, n.name AS fromName, n.stableId AS fromStableId,
			       hub.hubName AS toSource, hub.hubName AS hubName, hub.name AS toName, ${HUB_CARD_IDENTIFIER_TEXT} AS toId,
			       instMatchType AS mappingType, instConfidence AS confidence,
			       instPredicate AS matchPredicate,
			       instMappingConfidence AS mappingConfidence, instMappingKind AS mappingKind, instMappingSource AS mappingSource, instMappingRationale AS mappingRationale,
			       null AS viaMatchType, null AS viaConfidence, null AS viaPredicate,
			       null AS viaMappingConfidence, null AS viaMappingKind, null AS viaMappingSource, null AS viaMappingRationale,
			       cd.name AS hubDomain, cp.name AS hubProperty,
			       coalesce(cr.name, hub.rangeDatatype) AS hubRange, cv.name AS hubValue, cq.name AS hubQualifier,
			       n._id AS fromElementId,
			       null AS instanceOf, instGroupList AS instanceGroupList, instInstanceCount AS instanceCount,
			       null AS viaInstanceGroupList, null AS viaInstanceCount
	UNION
			WITH n
			// shared-hub pair THROUGH n's instances: same conservativity as the shared-hub arm.
			// The near hop is the instance's edge (viaMatchType/viaConfidence/viaPredicate, with
			// viaInstanceGroupList/viaInstanceCount naming which of n's instances carry it); a far
			// instance is reported as its declaration with instanceGroupList/instanceCount.
			MATCH (n)-[:HAS_INSTANCE]->(nearInstance:ForgedNode)-[mNear:${MATCH_EDGE_PATTERN}]->(hub:HubReference)<-[m:${MATCH_EDGE_PATTERN}]-(other:ForgedNode)
			WHERE other <> n AND NOT (n)-[:HAS_INSTANCE]->(other)
			WITH n, nearInstance, mNear, hub, m, other, ${declarationOf('other')} AS otherDeclaration
			WITH n, nearInstance, mNear, hub, m, other, otherDeclaration, coalesce(otherDeclaration, other) AS farElement
			WITH n, hub, farElement, otherDeclaration IS NOT NULL AS farIsInstanced,
			     type(mNear) AS nearMatchType, mNear.mappingConfidence AS nearConfidence, mNear.predicate AS nearPredicate,
			     mNear.mappingConfidence AS nearMappingConfidence, mNear.mappingKind AS nearMappingKind, mNear.mappingSource AS nearMappingSource, mNear.mappingRationale AS nearMappingRationale,
			     type(m) AS farMatchType, m.mappingConfidence AS farConfidence, m.predicate AS farPredicate, m.mappingConfidence AS farMappingConfidence, m.mappingKind AS farMappingKind, m.mappingSource AS farMappingSource, m.mappingRationale AS farMappingRationale,
			     nearInstance, ${instanceGroupOf('nearInstance')} AS nearGroupName,
			     other, CASE WHEN otherDeclaration IS NULL THEN null ELSE ${instanceGroupOf('other')} END AS farGroupName
			WITH n, hub, farElement, farIsInstanced, nearMatchType, nearConfidence, nearPredicate, nearMappingConfidence, nearMappingKind, nearMappingSource, nearMappingRationale,
			     farMatchType, farConfidence, farPredicate, farMappingConfidence, farMappingKind, farMappingSource, farMappingRationale,
			     collect(DISTINCT nearGroupName) AS nearGroupList, count(DISTINCT nearInstance) AS nearInstanceCount,
			     collect(DISTINCT farGroupName) AS farGroupList, count(DISTINCT other) AS farInstanceCount
			${hubDecompositionMatchText}
			RETURN ${sharedHubDirectionOf('nearMatchType', 'farMatchType')} AS direction,
			       farElement._source AS fromSource, farElement.name AS fromName, farElement.stableId AS fromStableId,
			       hub.hubName AS toSource, hub.hubName AS hubName, hub.name AS toName, ${HUB_CARD_IDENTIFIER_TEXT} AS toId,
			       farMatchType AS mappingType, farConfidence AS confidence,
			       farPredicate AS matchPredicate,
			       farMappingConfidence AS mappingConfidence, farMappingKind AS mappingKind, farMappingSource AS mappingSource, farMappingRationale AS mappingRationale,
			       nearMatchType AS viaMatchType, nearConfidence AS viaConfidence, nearPredicate AS viaPredicate,
			       nearMappingConfidence AS viaMappingConfidence, nearMappingKind AS viaMappingKind, nearMappingSource AS viaMappingSource, nearMappingRationale AS viaMappingRationale,
			       cd.name AS hubDomain, cp.name AS hubProperty,
			       coalesce(cr.name, hub.rangeDatatype) AS hubRange, cv.name AS hubValue, cq.name AS hubQualifier,
			       farElement._id AS fromElementId,
			       null AS instanceOf,
			       CASE WHEN farIsInstanced THEN farGroupList ELSE null END AS instanceGroupList,
			       CASE WHEN farIsInstanced THEN farInstanceCount ELSE null END AS instanceCount,
			       nearGroupList AS viaInstanceGroupList, nearInstanceCount AS viaInstanceCount
		}
		// Each row belongs to ONE relation for the cap: a broad/narrow hop on either side wins, then
		// a close hop, else exact. Rows are kept per relation AND standard (best confidence first) and
		// allocated in JS (allocateMappingRowsByRelation) so no relation is ever silently dropped and,
		// within a relation, no standard crowds out the others.
		WITH *, CASE WHEN mappingType IN $nonComposingMatchEdgeTypeList THEN mappingType
		             WHEN viaMatchType IN $nonComposingMatchEdgeTypeList THEN viaMatchType
		             WHEN mappingType = 'CLOSE_MATCH' OR viaMatchType = 'CLOSE_MATCH' THEN 'CLOSE_MATCH'
		             ELSE 'EXACT_MATCH' END AS rowRelation
		ORDER BY confidence DESC
		// one row per mapping (FIND_MAPPINGS_ROW_IDENTITY_FIELD_LIST): the best-confidence evidence is kept
		WITH hubName AS rowHub, rowRelation, direction, fromStableId, toId, mappingType, viaMatchType, head(collect({
			direction: direction,
			fromSource: fromSource,
			fromName: fromName,
			fromStableId: fromStableId,
			toSource: toSource,
			hubName: hubName,
			toName: toName,
			toId: toId,
			mappingType: mappingType,
			confidence: confidence,
			matchPredicate: matchPredicate,
			mappingConfidence: mappingConfidence,
			mappingKind: mappingKind,
			mappingSource: mappingSource,
			mappingRationale: mappingRationale,
			viaMatchType: viaMatchType,
			viaConfidence: viaConfidence,
			viaPredicate: viaPredicate,
			viaMappingConfidence: viaMappingConfidence,
			viaMappingKind: viaMappingKind,
			viaMappingSource: viaMappingSource,
			viaMappingRationale: viaMappingRationale,
			hubDomain: hubDomain,
			hubProperty: hubProperty,
			hubRange: hubRange,
			hubValue: hubValue,
			hubQualifier: hubQualifier,
			fromElementId: fromElementId,
			instanceOf: instanceOf,
			instanceGroupList: instanceGroupList,
			instanceCount: instanceCount,
			viaInstanceGroupList: viaInstanceGroupList,
			viaInstanceCount: viaInstanceCount
		})) AS mappingRow
		WITH rowHub, rowRelation, mappingRow ORDER BY mappingRow.confidence DESC
		WITH rowHub, rowRelation, mappingRow.fromSource AS rowStandard, collect(mappingRow) AS standardRowList
		RETURN rowHub, rowRelation, rowStandard, standardRowList[..$findMappingsRowCap] AS topRowList, size(standardRowList) AS standardRowCount,
		       [standardRow IN standardRowList | standardRow.direction] AS directionList, [standardRow IN standardRowList | standardRow.toId] AS toIdList
	`, {
		...matchQueryParameters,
		composingMatchEdgeTypeList: COMPOSING_MATCH_EDGE_TYPE_LIST,
		nonComposingMatchEdgeTypeList: MATCH_EDGE_TYPE_LIST.filter((edgeType) => !COMPOSING_MATCH_EDGE_TYPE_LIST.includes(edgeType)),
		findMappingsRowCap: neo4j.int(FIND_MAPPINGS_ROW_CAP),
	}, callback);
};

// ⟪ctdlHub P7, ruling SCARLET_ARROW 2026-10-21⟫ the rows are allocated PER HUB (each hub's rows get the whole relation and
// standard sharing, and the cap, on their own, so one hub never crowds out another) and shown hub by hub in hubName
// order: contiguous groups, never interleaved. On a single-hub graph this is exactly the one allocation it was.
const shapeFindMappingsResult = (result, hubList) => {
	const rowListByHubRelationAndStandard = {};
	const totalRowCountByHubRelationAndStandard = {};
	result.records.forEach((standardRecord) => {
		const rowHub = standardRecord.get('rowHub');
		const rowRelation = standardRecord.get('rowRelation');
		const rowStandard = standardRecord.get('rowStandard');
		const rowListByRelationAndStandard = rowListByHubRelationAndStandard[rowHub] = rowListByHubRelationAndStandard[rowHub] || {};
		const totalRowCountByRelationAndStandard = totalRowCountByHubRelationAndStandard[rowHub] = totalRowCountByHubRelationAndStandard[rowHub] || {};
		rowListByRelationAndStandard[rowRelation] = rowListByRelationAndStandard[rowRelation] || {};
		totalRowCountByRelationAndStandard[rowRelation] = totalRowCountByRelationAndStandard[rowRelation] || {};
		rowListByRelationAndStandard[rowRelation][rowStandard] = standardRecord.get('topRowList');
		totalRowCountByRelationAndStandard[rowRelation][rowStandard] = toNumber(standardRecord.get('standardRowCount'));
	});
	const shownRowList = [];
	const totalRowCountByRelation = {};
	const truncatedRowCountByRelation = {};
	const truncatedRowCountByRelationAndStandard = {};
	const totalRowCountByRelationAndStandard = {};
	const totalRowCountByHub = {};
	// ⟪lane zbE⟫ the per-hub split the allocation works on, published so a reader (and the standard-share gate) can check the
	// round-robin hub by hub; the relation and relation-and-standard totals above stay summed over the hubs
	const truncatedRowCountByHubRelationAndStandard = {};
	const sumOf = (countByRelation) => Object.values(countByRelation).reduce((runningTotal, oneCount) => runningTotal + oneCount, 0);
	hubList.forEach(({ hubName }) => {
		const hubAllocation = allocateMappingRowsByRelation(rowListByHubRelationAndStandard[hubName] || {}, totalRowCountByHubRelationAndStandard[hubName] || {});
		shownRowList.push(...hubAllocation.shownRowList);
		totalRowCountByHub[hubName] = sumOf(hubAllocation.totalRowCountByRelation);
		addCountsInto(totalRowCountByRelation, hubAllocation.totalRowCountByRelation);
		addCountsInto(truncatedRowCountByRelation, hubAllocation.truncatedRowCountByRelation);
		addNestedCountsInto(truncatedRowCountByRelationAndStandard, hubAllocation.truncatedRowCountByRelationAndStandard);
		addNestedCountsInto(totalRowCountByRelationAndStandard, totalRowCountByHubRelationAndStandard[hubName] || {});
		truncatedRowCountByHubRelationAndStandard[hubName] = hubAllocation.truncatedRowCountByRelationAndStandard;
	});
	const mappingRowList = shownRowList.map(rowObject => {
		const rec = { get: (columnName) => rowObject[columnName] };
		// hubTuple: the hub card rendered as its full tuple (domain · property · range [· value]), with the card identifier in
		// parens — so consumers show the tuple, not just the bare identifier.
		const tupleParts = [rec.get('hubDomain'), rec.get('hubProperty'), rec.get('hubRange'), rec.get('hubValue')].filter(Boolean);
		const hubTuple = tupleParts.length ? `${tupleParts.join(' · ')} (${rec.get('toId')})` : null;
		const mappingRow = {
			direction: rec.get('direction'),
			fromSource: rec.get('fromSource'),
			fromName: rec.get('fromName'),
			fromStableId: rec.get('fromStableId'),
			toSource: rec.get('toSource'),
			toName: rec.get('toName'),
			toId: rec.get('toId'),
			mappingType: rec.get('mappingType'),
			confidence: rec.get('confidence') != null ? Number(rec.get('confidence')) : null,
			matchPredicate: rec.get('matchPredicate'),
			viaMatchType: rec.get('viaMatchType'),
			viaConfidence: rec.get('viaConfidence') != null ? Number(rec.get('viaConfidence')) : null,
			viaPredicate: rec.get('viaPredicate'),
			hubName: rec.get('hubName'),
			hubDomain: rec.get('hubDomain'),
			hubProperty: rec.get('hubProperty'),
			hubRange: rec.get('hubRange'),
			hubValue: rec.get('hubValue'),
			hubQualifier: rec.get('hubQualifier'),
			hubTuple,
		};
		// The judgment fields are always present (null on a graph that predates them). mappingSource is
		// also the DEBUG flag: 'bridge-debug' marks an edge a debug judge produced mechanically, so it
		// is emitted for BOTH hops on every row — a flag nothing reads is documentation, not detection
		// (tqii, 2026-08-10; moved here from provenanceTier/decisionAlgorithm, TQ 2026-10-04).
		JUDGMENT_FIELD_NAME_LIST.forEach(judgmentFieldName => {
			const judgmentFieldValue = rec.get(judgmentFieldName);
			mappingRow[judgmentFieldName] = judgmentFieldValue !== null && JUDGMENT_CONFIDENCE_FIELD_NAME_LIST.includes(judgmentFieldName)
				? Number(judgmentFieldValue)
				: judgmentFieldValue;
		});
		INSTANCE_FIELD_NAME_LIST.forEach(instanceFieldName => {
			const instanceFieldValue = rec.get(instanceFieldName);
			if (instanceFieldValue !== null) {
				mappingRow[instanceFieldName] = serializeValue(instanceFieldValue);
			}
		});
		// A SIF metadata question can sit in every object (136 groups); the list is capped and the
		// full group count is always reported beside it, so a cut list is never mistaken for whole.
		INSTANCE_GROUP_LIST_NAME_LIST.forEach(groupListName => {
			if (!mappingRow[groupListName]) return;
			mappingRow[`${groupListName.replace(/List$/, '')}Count`] = mappingRow[groupListName].length;
			mappingRow[groupListName] = mappingRow[groupListName].slice(0, INSTANCE_GROUP_LIST_CAP);
		});
		return mappingRow;
	});
	const totalRowCountByDirection = {};
	result.records.forEach((standardRecord) => standardRecord.get('directionList').forEach((direction) => {
		totalRowCountByDirection[direction] = (totalRowCountByDirection[direction] || 0) + 1;
	}));
	return {
		...listEnvelopeFor('findMappings', mappingRowList, sumOf(totalRowCountByRelation)),
		totalRowCountByRelation,
		truncatedRowCountByRelation,
		totalRowCountByRelationAndStandard,
		truncatedRowCountByRelationAndStandard,
		totalRowCountByDirection,
		totalRowCountByHub,
		totalRowCountByHubRelationAndStandard: Object.fromEntries(hubList.map(({ hubName }) => [hubName, totalRowCountByHubRelationAndStandard[hubName] || {}])),
		truncatedRowCountByHubRelationAndStandard: Object.fromEntries(hubList.map(({ hubName }) => [hubName, truncatedRowCountByHubRelationAndStandard[hubName] || {}])),
	};
};

// ⟪ctdlHub P7⟫ per-hub counts summed into the payload's totals, key by key (a relation, or a relation and a standard)
const addCountsInto = (countByName, addedCountByName) => Object.keys(addedCountByName).forEach((countName) => {
	countByName[countName] = (countByName[countName] || 0) + addedCountByName[countName];
});
const addNestedCountsInto = (countByOuterAndInnerName, addedCountByOuterAndInnerName) => Object.keys(addedCountByOuterAndInnerName).forEach((outerName) => {
	countByOuterAndInnerName[outerName] = countByOuterAndInnerName[outerName] || {};
	addCountsInto(countByOuterAndInnerName[outerName], addedCountByOuterAndInnerName[outerName]);
});

// ⟪campaign P4a, Q1⟫ one summary per hub tuple the rows reach: its match EDGES and distinct ELEMENTS by relation, read
// from the graph, most edges first, at most HUB_TUPLE_SUMMARY_CAP (hubTupleCount says how many there are)
const shapeHubTupleSummary = (hubTupleResult) => {
	const summaryByToId = {};
	hubTupleResult.records.forEach((relationRecord) => {
		const toId = relationRecord.get('toId');
		const summaryIdentityText = `${relationRecord.get('hubName')}\u0000${toId}`; // ⟪ctdlHub P7⟫ a card is one hub's
		const summary = summaryByToId[summaryIdentityText] = summaryByToId[summaryIdentityText] || { toId, toName: relationRecord.get('toName'), edgeCount: 0, edgeCountByRelation: {}, elementCount: 0, elementCountByRelation: {}, instanceEdgeCount: 0, elementStableIdSet: new Set(), hubName: relationRecord.get('hubName') };
		const relation = relationRecord.get('relation');
		summary.edgeCountByRelation[relation] = toNumber(relationRecord.get('edgeCount'));
		summary.elementCountByRelation[relation] = toNumber(relationRecord.get('elementCount'));
		summary.edgeCount += summary.edgeCountByRelation[relation];
		summary.instanceEdgeCount += toNumber(relationRecord.get('instanceEdgeCount'));
		relationRecord.get('elementStableIdList').forEach((elementStableId) => summary.elementStableIdSet.add(elementStableId));
	});
	const summaryList = Object.values(summaryByToId)
		.map(({ elementStableIdSet, ...summary }) => ({ ...summary, elementCount: elementStableIdSet.size }))
		.sort((summaryA, summaryB) => summaryB.edgeCount - summaryA.edgeCount || (summaryA.toId < summaryB.toId ? -1 : 1));
	return { hubTupleCount: summaryList.length, hubTupleSummaryList: summaryList.slice(0, HUB_TUPLE_SUMMARY_CAP) };
};

// the edges a value card decomposes to its hub value by: a tuple card's VALUE slot, a term card's term slot(s), every hub
const hubValueSlotEdgeTypeListOf = (hubList) => {
	const hubNameList = hubList.map((hubRow) => hubRow.hubName);
	return ['VALUE', ...HUB_TERM_SLOT_LIST].flatMap((slotName) => hubSlotEdgeTypeList(hubNameList, slotName));
};

// W-D-8 (campaign P1; DME half of G9), scoped by P7: whether the MATCHED option sets' values were judged is read from the
// graph, never assumed, and the graph's own figure (GRAPH_WIDE_VALUE_TIER_JUDGMENT_COUNT_CYPHER) travels beside it,
// labelled. Unless the verdict is judged, a null matchType means NOT JUDGED and verdictText says so. The rows drop
// crossStandardEquivalents only when the GRAPH holds no value judgment (it can only be empty), the rule before P7, so no
// row field appears or disappears with the scoped verdict. The rows and both counts read one value-card rule
// (valueCardPredicateTextFor): a value-tier card, or a term card minted for a value. The hubs are read from
// :HubDefinition (it was the literal 'CEDS'); ⟪ctdlHub P7⟫ every hub standard is excluded, and each row names its value
// card's hub (a cross-standard equivalent is another standard's value on the SAME card, so never across hubs).
const compareCodesets = (session, name, reportRowStableIdList, callback) => {
	const emptyNameRefusal = emptyArgumentRefusal(name, '-compareCodesets'); // L8
	if (emptyNameRefusal) {
		callback('', refusalFor('compareCodesets', 'emptyName', emptyNameRefusal));
		return;
	}
	const taskList = new taskListPlus();
	taskList.push((args, next) => resolveHubList(session, mergeArgs(args, next, 'hubInventory')));
	// ⟪EDUcoreDmeOntology finish, S2 (c)⟫ an ontology standard's option sets are out of all four name scans below
	taskList.push((args, next) => resolveOntologySourceList(session, mergeArgs(args, next, 'ontologySourceList')));
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (os:ForgedNode {role: 'DmeOptionSet'})
		WHERE toLower(os.name) CONTAINS toLower($name) AND NOT os._source IN $hubSourceList${andNotOntologyNodeTextFor('os', args.ontologySourceList)}
		RETURN count(os) AS matchedOptionSetCount
	`, { name, hubSourceList: hubSourceListOf(args.hubInventory.hubList) }, (err, countResult) => {
		if (err) {
			next(err, args);
			return;
		}
		next('', { ...args, matchedOptionSetCount: toNumber(countResult.records[0].get('matchedOptionSetCount')) });
	}));
	taskList.push((args, next) => runCypherQuery(session, GRAPH_WIDE_VALUE_TIER_JUDGMENT_COUNT_CYPHER, {}, (err, countResult) => {
		if (err) {
			next(err, args);
			return;
		}
		next('', { ...args, graphWideValueTierJudgmentCount: toNumber(countResult.records[0].get('graphWideValueTierJudgmentCount')) });
	}));
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (os:ForgedNode {role: 'DmeOptionSet'})
		WHERE toLower(os.name) CONTAINS toLower($name) AND NOT os._source IN $hubSourceList${andNotOntologyNodeTextFor('os', args.ontologySourceList)}
		MATCH (os)-[:HAS_VALUE]->(v:ForgedNode {role: 'DmeOptionValue'})-[m:${MATCH_EDGE_PATTERN}]->(card:HubReference)
		WHERE ${valueCardPredicateTextFor('card')}
		RETURN count(m) AS valueTierJudgmentCount
	`, { name, hubSourceList: hubSourceListOf(args.hubInventory.hubList) }, (err, countResult) => {
		if (err) {
			next(err, args);
			return;
		}
		next('', { ...args, valueTierJudgmentCount: toNumber(countResult.records[0].get('valueTierJudgmentCount')) });
	}));
	// ⟪hubGeneration phase 0b⟫ declared node identities of option values, graph-wide and in the matched sets: counted apart
	// from the judgments, never in them (ruling 2)
	taskList.push((args, next) => runCypherQuery(session, GRAPH_WIDE_DECLARED_VALUE_CORRESPONDENCE_COUNT_CYPHER, { declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS, hubSourceList: hubSourceListOf(args.hubInventory.hubList) }, (err, countResult) => {
		if (err) {
			next(err, args);
			return;
		}
		next('', { ...args, graphWideDeclaredValueCorrespondenceCount: toNumber(countResult.records[0].get('graphWideDeclaredValueCorrespondenceCount')) });
	}));
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (os:ForgedNode {role: 'DmeOptionSet'})
		WHERE toLower(os.name) CONTAINS toLower($name) AND NOT os._source IN $hubSourceList${andNotOntologyNodeTextFor('os', args.ontologySourceList)}
		MATCH (os)-[:HAS_VALUE]->(:ForgedNode {role: 'DmeOptionValue'})-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode)
		WHERE ${declaredNodeIdentityPredicateTextFor('declaredEdge', 'declaredTarget')}
		RETURN count(declaredEdge) AS declaredValueCorrespondenceCount
	`, { name, declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS, hubSourceList: hubSourceListOf(args.hubInventory.hubList) }, (err, countResult) => {
		if (err) {
			next(err, args);
			return;
		}
		next('', { ...args, declaredValueCorrespondenceCount: toNumber(countResult.records[0].get('declaredValueCorrespondenceCount')) });
	}));
	taskList.push((args, next) => {
		if (args.matchedOptionSetCount === 0) {
			next('', args);
			return;
		}
		// Each source option VALUE resolves to a value-tier HubReference; values from other standards on the same hub
		// are its cross-standard equivalents. ⟪hubGeneration phase 0b⟫ A value with NO judgment may carry a declared node
		// identity instead (ruling 1): its row reads the hub standard's forged node (hubValue its name, hubValueKey its
		// stableId, the term IRI a term card's answer gave) and its equivalents through that node's value card(s). Every
		// expression picks the judged reading whenever declaredEdge is null, so a graph without declared identities answers
		// exactly as before.
		const valueSlotEdgeTypeText = hubValueSlotEdgeTypeListOf(args.hubInventory.hubList).join('|');
		runCypherQuery(session, `
			MATCH (os:ForgedNode {role: 'DmeOptionSet'})
			WHERE toLower(os.name) CONTAINS toLower($name) AND NOT os._source IN $hubSourceList${andNotOntologyNodeTextFor('os', args.ontologySourceList)}
			MATCH (os)-[:HAS_VALUE]->(v:ForgedNode {role: 'DmeOptionValue'})
			OPTIONAL MATCH (v)-[m:${MATCH_EDGE_PATTERN}]->(hub:HubReference)
			WHERE ${valueCardPredicateTextFor('hub')}
			OPTIONAL MATCH (hub)-[:${valueSlotEdgeTypeText}]->(cv:ForgedNode)
			OPTIONAL MATCH (hub)<-[:${MATCH_EDGE_PATTERN}]-(ov:ForgedNode)
			WHERE ov._source <> os._source
			WITH os, v, m, hub, cv, collect(DISTINCT ov._source + ': ' + ov.name) AS crossStandardEquivalents
			OPTIONAL MATCH (v)-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode)
			WHERE m IS NULL AND ${declaredNodeIdentityPredicateTextFor('declaredEdge', 'declaredTarget')}
			WITH os, v, m, hub, cv, crossStandardEquivalents, declaredEdge, declaredTarget,
			     CASE WHEN declaredEdge IS NULL THEN crossStandardEquivalents
			          ELSE reduce(distinctEquivalentList = [], equivalentText IN [(declaredTarget)<-[:${valueSlotEdgeTypeText}]-(declaredCard:HubReference)<-[:${MATCH_EDGE_PATTERN}]-(declaredEquivalent:ForgedNode)
			                                                                      WHERE ${valueCardPredicateTextFor('declaredCard')} AND declaredEquivalent._source <> os._source | declaredEquivalent._source + ': ' + declaredEquivalent.name]
			                      | CASE WHEN equivalentText IN distinctEquivalentList THEN distinctEquivalentList ELSE distinctEquivalentList + equivalentText END) END AS rowEquivalentList
			ORDER BY os._source, os.name, v.name
			WITH collect({ sourceStandard: os._source, optionSetName: os.name, sourceValue: v.name,
			               matchType: CASE WHEN declaredEdge IS NULL THEN type(m) ELSE type(declaredEdge) END,
			               confidence: m.mappingConfidence, mappingConfidence: m.mappingConfidence,
			               mappingKind: CASE WHEN declaredEdge IS NULL THEN m.mappingKind ELSE declaredEdge.mappingKind END,
			               mappingSource: CASE WHEN declaredEdge IS NULL THEN m.mappingSource ELSE declaredEdge.mappingSource END,
			               hubName: CASE WHEN declaredEdge IS NULL THEN hub.hubName ELSE $hubNameBySource[declaredTarget._source] END,
			               hubValue: CASE WHEN declaredEdge IS NULL THEN cv.name ELSE declaredTarget.name END,
			               hubValueKey: CASE WHEN declaredEdge IS NULL THEN coalesce(hub.canonicalKey, hub.termIri) ELSE declaredTarget.stableId END,
			               crossStandardEquivalents: rowEquivalentList }) AS rowList,
			     collect([v.stableId, CASE WHEN declaredEdge IS NULL THEN hub.stableId ELSE declaredTarget.stableId END, m.assertionId]) AS identityRowList
			RETURN rowList[..$rowCap] AS valueRowList, size(rowList) AS totalRowCount, identityRowList[..$rowCap] AS valueIdentityRowList
		`, { name, hubSourceList: hubSourceListOf(args.hubInventory.hubList), hubNameBySource: hubNameBySourceOf(args.hubInventory.hubList), declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS, rowCap: neo4j.int(COMPARE_CODESETS_ROW_CAP) }, (valueError, valueResult) => {
			if (valueError) {
				next(valueError, args);
				return;
			}
			// ⟪standardsQueryService⟫ each row's [option value, card, assertion] for the core; the verb's answer does not carry them
			if (reportRowStableIdList) {
				reportRowStableIdList(valueResult.records[0].get('valueIdentityRowList'));
			}
			next('', { ...args, valueResult });
		});
	});
	pipeRunner(taskList.getList(), {}, (err, args) => {
		if (err) {
			callback(err);
			return;
		}
		if (args.matchedOptionSetCount === 0) {
			callback('', refusalFor('compareCodesets', 'noOptionSetMatched',
				`'${name}' matches no option set by name in any non-hub standard (SIF option sets carry no name in this build and cannot be found by name).`));
			return;
		}
		callback('', shapeCompareCodesetsResult(args));
	});
};

// ⟪hubGeneration phase 0b⟫ the declared counts, and crossStandardEquivalents on that account, appear only when the GRAPH
// holds a declared value identity; verdict and valueTierJudgmentCount stay judgments alone (ruling 2)
const shapeCompareCodesetsResult = ({ valueResult, valueTierJudgmentCount, graphWideValueTierJudgmentCount, declaredValueCorrespondenceCount, graphWideDeclaredValueCorrespondenceCount, matchedOptionSetCount, hubInventory }) => {
	const valueRecord = valueResult.records[0];
	const verdict = compareCodesetsVerdictOf({ valueTierJudgmentCount, graphWideValueTierJudgmentCount });
	const graphDeclaresValues = graphWideDeclaredValueCorrespondenceCount > 0;
	const graphHoldsValueCorrespondences = graphWideValueTierJudgmentCount > 0 || graphDeclaresValues;
	const verdictText = compareCodesetsVerdictTextOf({ verdict, matchedOptionSetCount, graphWideValueTierJudgmentCount, declaredValueCorrespondenceCount });
	const valueRowList = valueRecord.get('valueRowList').map((oneRow) => {
		const plainRow = serializeValue(oneRow);
		const shapedRow = {
			sourceStandard: plainRow.sourceStandard,
			optionSetName: plainRow.optionSetName,
			sourceValue: plainRow.sourceValue,
			matchType: plainRow.matchType,
			confidence: plainRow.confidence != null ? Number(plainRow.confidence) : null,
			...(plainRow.mappingConfidence != null ? { mappingConfidence: Number(plainRow.mappingConfidence) } : {}),
			...(plainRow.mappingKind != null ? { mappingKind: plainRow.mappingKind } : {}),
			...(plainRow.mappingSource != null ? { mappingSource: plainRow.mappingSource } : {}),
			hubName: plainRow.hubName,
			hubValue: plainRow.hubValue,
			hubValueKey: plainRow.hubValueKey,
		};
		if (graphHoldsValueCorrespondences) {
			shapedRow.crossStandardEquivalents = plainRow.crossStandardEquivalents.filter((equivalentText) => equivalentText && !equivalentText.startsWith('null'));
		}
		return shapedRow;
	});
	return {
		verdict,
		...(verdictText !== undefined ? { verdictText } : {}),
		valueTierJudgmentCount,
		graphWideValueTierJudgmentCount,
		...(graphDeclaresValues ? { declaredValueCorrespondenceCount, graphWideDeclaredValueCorrespondenceCount } : {}),
		matchedOptionSetCount,
		...listEnvelopeFor('compareCodesets', valueRowList, toNumber(valueRecord.get('totalRowCount'))),
		hubList: hubListFieldOf(hubInventory.hubList),
	};
};

// W-D-9 (campaign P1; A10 ruled excludeHub): the hub does not map to itself, so the backlog of the NON-hub standards is
// listed; the hub is named in the result. UNMAPPED_HUB_POLICY picks the clause from this table (data, not a branch).
// ⟪ctdlHub P7⟫ EVERY hub standard is excluded: a hub maps to no hub in this lane (the declared CEDS-CTDL seam is
// DECLARED_CORRESPONDENCE, never a match edge).
const HUB_POLICY_PROPERTY_FILTER_BY_NAME = Object.freeze({
	excludeHub: 'NOT f._source IN $hubSourceList',
	reportHubSeparately: 'true',
});
const hubPolicyPropertyFilter = () => {
	const propertyFilterText = HUB_POLICY_PROPERTY_FILTER_BY_NAME[UNMAPPED_HUB_POLICY];
	if (!propertyFilterText) {
		throw new Error(`UNMAPPED_HUB_POLICY '${UNMAPPED_HUB_POLICY}' is not one of ${Object.keys(HUB_POLICY_PROPERTY_FILTER_BY_NAME).join(', ')}`);
	}
	return propertyFilterText;
};

// ⟪hubGeneration phase 0b, ruling 4⟫ the declared-alone line, shown only when there is one, so a graph without declared node
// identities answers as before
const declaredMappedPropertyFieldsOf = (declaredMappedPropertyCount) => (declaredMappedPropertyCount > 0
	? { declaredMappedPropertyCount, declaredMappedPropertyNote: DECLARED_MAPPED_PROPERTY_NOTE_TEXT }
	: {});

const unmappedFields = (session, params, callback) => {
	const limit = parseInt(params.limit, 10);
	resolveStandardFilter(session, 'unmappedFields', params.standard, (filterError, standardFilter) => {
		if (filterError) {
			callback(filterError);
			return;
		}
		if (standardFilter.refusal) {
			callback('', standardFilter.refusal);
			return;
		}
		resolveHubList(session, (hubError, hubInventory) => resolveOntologySourceList(session, (ontologyError, ontologySourceList) => {
			if (hubError || ontologyError) {
				callback(hubError || ontologyError);
				return;
			}
			const hubSourceList = hubSourceListOf(hubInventory.hubList);
			// a named standard is listed whatever its kind; with none named, an ontology standard is not data awaiting mapping
			runCypherQuery(session, `
				MATCH (f:ForgedNode {role: 'DmeProperty'})
				WHERE ($sourceList IS NULL OR f._source IN $sourceList)${andNotOntologyNodeTextFor('f', searchExcludedSourceListFor({ namedSourceList: standardFilter.sourceList, ontologySourceList }))}
				  AND ${hubPolicyPropertyFilter()}
				  // ANY edge into a HubReference counts (only match edges point at hubs), so an element mapped by a
				  // relation type this reader does not know is never reported as unmapped
				  AND NOT (f)-->(:HubReference)
				  // a SIF Question / PESC element is mapped when any of its HAS_INSTANCE instances is
				  AND NOT (f)-[:HAS_INSTANCE]->(:ForgedNode)-->(:HubReference)
				// ⟪hubGeneration phase 0b, ruling 4⟫ a declared node identity (on the property or an instance) maps it: not listed, counted apart
				WITH f, EXISTS { MATCH (f)-[:HAS_INSTANCE*0..1]->(:ForgedNode)-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode)
				                 WHERE ${declaredNodeIdentityPredicateTextFor('declaredEdge', 'declaredTarget')} } AS hasDeclaredNodeIdentity
				WITH f, hasDeclaredNodeIdentity ORDER BY f._source, f.name
				WITH collect(CASE WHEN NOT hasDeclaredNodeIdentity THEN { standard: f._source, fieldName: f.name, path: f.path, description: f.description,
				               isHubStandard: f._source IN $hubSourceList } END) AS rowList, collect(CASE WHEN NOT hasDeclaredNodeIdentity THEN f.stableId END) AS stableIdList,
				     count(CASE WHEN hasDeclaredNodeIdentity THEN 1 END) AS declaredMappedPropertyCount
				RETURN rowList[$rowOffset..($rowOffset + $limit)] AS unmappedRowList, size(rowList) AS totalRowCount, stableIdList[$rowOffset..($rowOffset + $limit)] AS unmappedStableIdList,
				       declaredMappedPropertyCount
			`, { limit: neo4j.int(limit), rowOffset: neo4j.int(rowOffsetOfPage(params, limit)), sourceList: standardFilter.sourceList, hubSourceList, declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS }, (err, result) => {
				if (err) {
					callback(err);
					return;
				}
				const unmappedRecord = result.records[0];
				// ⟪standardsQueryService⟫ a row's stableId is not in the verb's answer, whose fields are fixed; the core takes it here rather than reading the graph again per row
				if (params.reportRowStableIdList) {
					params.reportRowStableIdList(unmappedRecord.get('unmappedStableIdList'));
				}
				const declaredMappedPropertyCount = toNumber(unmappedRecord.get('declaredMappedPropertyCount'));
				callback('', {
					...listEnvelopeFor('unmappedFields', unmappedRecord.get('unmappedRowList').map(serializeValue), toNumber(unmappedRecord.get('totalRowCount'))),
					...declaredMappedPropertyFieldsOf(declaredMappedPropertyCount),
					...legacyHubStandardFieldOf(hubInventory.hubList),
					hubPolicy: UNMAPPED_HUB_POLICY,
					...familyExpansionFieldsFor(standardFilter),
					hubStandardList: hubSourceList,
				});
			});
		}));
	});
};

const getStats = (session, callback) => {
	const taskList = new taskListPlus();

	// Node counts by standard (_source)
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (n:ForgedNode) WHERE ${notLayerNodeText('n')}
		RETURN coalesce(n._source, 'UNSCOPED') AS source, count(n) AS count
		ORDER BY count DESC
	`, {}, mergeArgs(args, next, 'bySourceResult')));

	// Node counts by universal-contract role
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (n:ForgedNode)
		WHERE n.role IS NOT NULL AND ${notLayerNodeText('n')}
		RETURN n.role AS role, count(n) AS count
		ORDER BY count DESC
	`, {}, mergeArgs(args, next, 'byRoleResult')));

	// ⟪lane DES⟫ the layers, counted APART from their standards (amendment B: a standard's count does not grow by them)
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (n:ForgedNode:\`${LAYER_LABEL}\`)
		RETURN n._source AS source, n.layerKey AS layerKey, n.layerVersion AS layerVersion, count(n) AS count
		ORDER BY source, layerKey
	`, {}, mergeArgs(args, next, 'layerResult')));

	// Cross-standard mapping edge counts
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH ()-[r]->()
		WHERE type(r) IN $matchEdgeTypeList
		RETURN type(r) AS relType, count(r) AS count
	`, { matchEdgeTypeList: MATCH_EDGE_TYPE_LIST }, mergeArgs(args, next, 'mappingResult')));

	// Guard (VIOLET_VALLEY 2026-10-04): an edge into a HubReference of a type outside the four relations (e.g.
	// a future RELATED_MATCH) is counted here rather than silently ignored; it is {} when there are none.
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH ()-[r]->(:HubReference)
		WHERE NOT type(r) IN $matchEdgeTypeList
		RETURN type(r) AS relType, count(r) AS count
	`, { matchEdgeTypeList: MATCH_EDGE_TYPE_LIST }, mergeArgs(args, next, 'otherMatchEdgeResult')));

	// Mapping coverage over DmeProperty nodes. A SIF Question / PESC element counts as mapped when
	// its mapping lives on one of its HAS_INSTANCE instances (the bridges fan verdicts out there).
	// W-D-9 (A10 excludeHub): the hub's own properties are counted apart, never in the denominator.
	taskList.push((args, next) => resolveHubList(session, mergeArgs(args, next, 'hubInventory')));
	// ⟪EDUcoreDmeOntology finish, S2 (c)⟫ an ontology standard's properties are a model of the graph, not data awaiting mapping:
	// they are out of the coverage figure (bySource and byRole above still count its nodes)
	taskList.push((args, next) => resolveOntologySourceList(session, mergeArgs(args, next, 'ontologySourceList')));
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (f:ForgedNode {role: 'DmeProperty'})${whereNotOntologyNodeTextFor('f', args.ontologySourceList)}
		WITH f, f._source IN $hubSourceList AS isHubProperty,
		     ((f)-->(:HubReference) OR (f)-[:HAS_INSTANCE]->(:ForgedNode)-->(:HubReference)) AS isMapped,
		     EXISTS { MATCH (f)-[:HAS_INSTANCE*0..1]->(:ForgedNode)-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode)
		              WHERE ${declaredNodeIdentityPredicateTextFor('declaredEdge', 'declaredTarget')} } AS hasDeclaredNodeIdentity
		WITH count(CASE WHEN ${hubPolicyPropertyFilter()} THEN 1 END) AS totalProperties,
		     count(CASE WHEN ${hubPolicyPropertyFilter()} AND (isMapped OR hasDeclaredNodeIdentity) THEN 1 END) AS mappedProperties,
		     count(CASE WHEN ${hubPolicyPropertyFilter()} AND hasDeclaredNodeIdentity AND NOT isMapped THEN 1 END) AS declaredMappedPropertyCount,
		     count(CASE WHEN isHubProperty THEN 1 END) AS hubPropertyCount
		RETURN totalProperties, mappedProperties, declaredMappedPropertyCount, hubPropertyCount
	`, { hubSourceList: hubSourceListOf(args.hubInventory.hubList), declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS }, mergeArgs(args, next, 'coverageResult')));
	// ⟪ctdlHub P7⟫ per hub, the NON-hub properties mapped onto that hub's cards, counted live from the match edges (ruling
	// SCARLET_ARROW 2026-10-21: the finisher's JSON string property is not parsed). Every hub is listed, zero stated.
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (f:ForgedNode {role: 'DmeProperty'}) WHERE ${hubPolicyPropertyFilter()}
		MATCH (f)-[:HAS_INSTANCE*0..1]->(:ForgedNode)-->(hub:HubReference)
		RETURN hub.hubName AS hubName, count(DISTINCT f) AS mappedPropertyCount
	`, { hubSourceList: hubSourceListOf(args.hubInventory.hubList) }, mergeArgs(args, next, 'mappedByHubResult')));
	// ⟪phase 0b, ruling (c)⟫ the declared node identity edges, for the mappings tally
	taskList.push((args, next) => runCypherQuery(session, DECLARED_NODE_IDENTITY_EDGE_COUNT_CYPHER,
		{ hubSourceList: hubSourceListOf(args.hubInventory.hubList), declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS }, mergeArgs(args, next, 'declaredNodeIdentityEdgeResult')));
	// ⟪hubGeneration phase 0b, ruling 4⟫ per hub, the NON-hub properties a declared node identity maps onto that hub's own
	// nodes and no match edge maps onto its cards: added to mappedPropertyCountByHub and named apart
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (f:ForgedNode {role: 'DmeProperty'}) WHERE ${hubPolicyPropertyFilter()}
		MATCH (f)-[:HAS_INSTANCE*0..1]->(:ForgedNode)-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode)
		WHERE ${declaredNodeIdentityPredicateTextFor('declaredEdge', 'declaredTarget')}
		WITH DISTINCT f, $hubNameBySource[declaredTarget._source] AS declaredHubName
		WHERE NOT EXISTS { MATCH (f)-[:HAS_INSTANCE*0..1]->(:ForgedNode)-->(card:HubReference) WHERE card.hubName = declaredHubName }
		RETURN declaredHubName AS hubName, count(f) AS declaredMappedPropertyCount
	`, { hubSourceList: hubSourceListOf(args.hubInventory.hubList), hubNameBySource: hubNameBySourceOf(args.hubInventory.hubList), declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS }, mergeArgs(args, next, 'declaredByHubResult')));

	pipeRunner(taskList.getList(), {}, (err, args) => {
		if (err) {
			callback(err);
			return;
		}
		const { bySourceResult, byRoleResult, layerResult, mappingResult, otherMatchEdgeResult, coverageResult, mappedByHubResult, declaredByHubResult, declaredNodeIdentityEdgeResult, hubInventory } = args;
		const layerNodeCountList = layerResult.records.map((rec) => ({ standard: rec.get('source'), layerKey: rec.get('layerKey'), layerVersion: rec.get('layerVersion'), nodeCount: toNumber(rec.get('count')) }));
		const bySource = {};
		bySourceResult.records.forEach((rec) => {
			bySource[rec.get('source')] = toNumber(rec.get('count'));
		});
		const byRole = {};
		byRoleResult.records.forEach((rec) => {
			byRole[rec.get('role')] = toNumber(rec.get('count'));
		});
		const mappings = {};
		mappingResult.records.forEach((rec) => {
			mappings[rec.get('relType')] = toNumber(rec.get('count'));
		});
		const declaredNodeIdentityEdgeCount = toNumber(declaredNodeIdentityEdgeResult.records[0].get('declaredNodeIdentityEdgeCount'));
		if (declaredNodeIdentityEdgeCount > 0) {
			mappings[DECLARED_CORRESPONDENCE_EDGE_TYPE] = declaredNodeIdentityEdgeCount;
			mappings.declaredCorrespondenceNote = STATS_DECLARED_CORRESPONDENCE_NOTE_TEXT;
		}
		mappings.otherMatchEdgeCountByType = {};
		otherMatchEdgeResult.records.forEach((rec) => {
			mappings.otherMatchEdgeCountByType[rec.get('relType')] = toNumber(rec.get('count'));
		});
		const coverageRecord = coverageResult.records[0];
		const countByHubOf = (hubResult, countFieldName) => Object.fromEntries(hubInventory.hubList.map(({ hubName }) => {
			const hubRecord = hubResult.records.find((oneRecord) => oneRecord.get('hubName') === hubName);
			return [hubName, hubRecord ? toNumber(hubRecord.get(countFieldName)) : 0];
		}));
		const matchedPropertyCountByHub = countByHubOf(mappedByHubResult, 'mappedPropertyCount');
		const declaredMappedPropertyCountByHub = countByHubOf(declaredByHubResult, 'declaredMappedPropertyCount');
		const declaredMappedPropertyCount = toNumber(coverageRecord.get('declaredMappedPropertyCount'));
		const coverage = {
			totalProperties: toNumber(coverageRecord.get('totalProperties')),
			mappedProperties: toNumber(coverageRecord.get('mappedProperties')),
			...declaredMappedPropertyFieldsOf(declaredMappedPropertyCount),
			...legacyHubStandardFieldOf(hubInventory.hubList),
			hubPropertyCount: toNumber(coverageRecord.get('hubPropertyCount')),
			hubPolicy: UNMAPPED_HUB_POLICY,
			hubStandardList: hubSourceListOf(hubInventory.hubList),
			mappedPropertyCountByHub: Object.fromEntries(Object.keys(matchedPropertyCountByHub).map((hubName) => [hubName, matchedPropertyCountByHub[hubName] + declaredMappedPropertyCountByHub[hubName]])),
			...(Object.values(declaredMappedPropertyCountByHub).some((hubCount) => hubCount > 0) ? { declaredMappedPropertyCountByHub } : {}),
		};
		callback('', { bySource, byRole, layerNodeCountList, mappings, coverage });
	});
};

// =====================================================================
// LIST STANDARDS
// =====================================================================
//
// The authoritative inventory of every registered standard in the forge
// golden graph, joined live against ForgedNode counts. Use this — not
// getStats — to answer "what standards are loaded?" or "list all standards."
// getStats covers node counts by _source and role; this query reads
// :DmeStandardRoot, the per-standard passport node emitted by every forge
// during -export, and counts the ForgedNodes sharing its _source.

// W-D-13 / PLAN A4 edits 3-4 (campaign P1): the tool counts, so the model never counts. totals.standardCount and
// totals.familyList come from the tool's own queries; a family is StandardDefinition.standardFamily (stamped by the forges
// from P3) and NEVER derived from a _source prefix — until it exists familyList is [] and familyNote says why.
const getListStandards = (session, callback) => {
	const taskList = new taskListPlus();
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (r:DmeStandardRoot)
		OPTIONAL MATCH (d:StandardDefinition {sourceKey: r._source})
		CALL {
			WITH r
			MATCH (n:ForgedNode {_source: r._source}) WHERE ${notLayerNodeText('n')}
			RETURN count(n) AS nodeCount
		}
		RETURN r._source AS source,
		       r.standardKey AS standardKey,
		       r.name AS name,
		       r.standardName AS standardName,
		       r.description AS description,
		       r.version AS version,
		       r.sourceUrl AS sourceUrl,
		       d.standardFamily AS standardFamily,
		       d.releaseLabel AS releaseLabel,
		       d.descriptionSource AS descriptionSource,
		       d.standardKind AS standardKind,
		       nodeCount
		ORDER BY source
	`, {}, mergeArgs(args, next, 'standardResult')));
	taskList.push((args, next) => runCypherQuery(session, 'MATCH (r:DmeStandardRoot) RETURN count(r) AS standardCount', {}, mergeArgs(args, next, 'standardCountResult')));
	// WEL (2026-10-07): the DME welcome screen renders this list, so each row says whether it IS the hub (read from the
	// one :HubDefinition, never a literal) and how many match edges carry its nodes to the hub. A hub row's count is 0
	// by construction: the hub does not map to itself.
	taskList.push((args, next) => resolveHubList(session, mergeArgs(args, next, 'hubInventory')));
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (r:DmeStandardRoot)
		OPTIONAL MATCH (n:ForgedNode {_source: r._source})-[m:${MATCH_EDGE_PATTERN}]->(:HubReference)
		RETURN r._source AS source, count(m) AS hubMatchEdgeCount
	`, {}, mergeArgs(args, next, 'hubMatchEdgeResult')));
	// ⟪ctdlHub P7⟫ the same edges per hub: which hub each standard reaches (every hub listed, zero stated)
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (n:ForgedNode)-[m:${MATCH_EDGE_PATTERN}]->(hub:HubReference)
		RETURN n._source AS source, hub.hubName AS hubName, count(m) AS hubMatchEdgeCount
	`, {}, mergeArgs(args, next, 'hubMatchEdgeByHubResult')));
	taskList.push((args, next) => runCypherQuery(session, `
		MATCH (d:StandardDefinition) WHERE d.standardFamily IS NOT NULL
		WITH d.standardFamily AS family, collect(d.sourceKey) AS sourceList
		RETURN family, size(sourceList) AS releaseCount, sourceList ORDER BY family
	`, {}, mergeArgs(args, next, 'familyResult')));
	pipeRunner(taskList.getList(), {}, (err, args) => {
		if (err) {
			callback(err);
			return;
		}
		const hubMatchEdgeCountBySource = Object.fromEntries(args.hubMatchEdgeResult.records.map((rec) => [rec.get('source'), toNumber(rec.get('hubMatchEdgeCount'))]));
		const hubSourceList = hubSourceListOf(args.hubInventory.hubList);
		const hubMatchEdgeCountByHubFor = (standardSource) => Object.fromEntries(args.hubInventory.hubList.map(({ hubName }) => {
			const edgeRecord = args.hubMatchEdgeByHubResult.records.find((oneRecord) => oneRecord.get('source') === standardSource && oneRecord.get('hubName') === hubName);
			return [hubName, edgeRecord ? toNumber(edgeRecord.get('hubMatchEdgeCount')) : 0];
		}));
		const standards = args.standardResult.records.map((rec) => ({
			source: rec.get('source'),
			standardKey: rec.get('standardKey'),
			name: rec.get('name'),
			standardName: rec.get('standardName'),
			description: rec.get('description'),
			version: rec.get('version'),
			sourceUrl: rec.get('sourceUrl'),
			standardFamily: rec.get('standardFamily'),
			releaseLabel: rec.get('releaseLabel'),
			// educoreForge lane FIX, Fix 3 (TQ): the provenance of the standard's description text, from its card
			descriptionSource: rec.get('descriptionSource'),
			// ⟪use-case forge Phase 5⟫ what kind of standard this is (dataStandard, useCaseCorpus, …), from its card
			standardKind: rec.get('standardKind'),
			nodeCount: toNumber(rec.get('nodeCount')),
			isHub: hubSourceList.indexOf(rec.get('source')) !== -1,
			hubMatchEdgeCount: hubMatchEdgeCountBySource[rec.get('source')],
			mappedToHub: hubMatchEdgeCountBySource[rec.get('source')] > 0,
			hubMatchEdgeCountByHub: hubMatchEdgeCountByHubFor(rec.get('source')),
		}));
		const familyList = args.familyResult.records.map((rec) => ({
			family: rec.get('family'),
			releaseCount: toNumber(rec.get('releaseCount')),
			sourceList: rec.get('sourceList'),
		}));
		const totals = {
			standardCount: toNumber(args.standardCountResult.records[0].get('standardCount')),
			...(args.hubInventory.hubList.length === 1 ? { hubSource: hubSourceList[0] } : {}),
			familyList,
			familyFieldPresent: familyList.length > 0,
			...(familyList.length > 0 ? {} : { familyNote: "this build's StandardDefinitions carry no standardFamily; family totals are unavailable (the forges declare the family — W-C-4, rebuild P3)" }),
			hubStandardList: hubSourceList,
			hubList: hubListFieldOf(args.hubInventory.hubList),
		};
		callback('', { standards, count: standards.length, totals });
	});
};

// W-D-11 / W-D-12 (campaign P1): ONE entry per node, keyed by stableId (same-named nodes were merged by labels + name and
// kept the last record's edges), with matchedNodeCount. The name match is exact unless nameMatch says caseInsensitive,
// and an exact lookup ALWAYS reports its case-variant siblings (SIF splits BirthDate / birthDate) so the model can widen.
// ⟪use-case forge Phase 5⟫ an exact lookup also takes a stableId: a use case is named by its corpus id ('uc:ler-issuance'),
// which is its stableId, while its name is its long title.
const exploreNameMatchPredicateFor = (nodeVariable) => `(($nameMatch = 'exact' AND (${nodeVariable}.name = $name OR ${nodeVariable}.stableId = $name)) OR ($nameMatch = 'caseInsensitive' AND toLower(${nodeVariable}.name) = toLower($name)))`;
const EXPLORE_NAME_MATCH_PREDICATE = exploreNameMatchPredicateFor('n');

const exploreNode = (session, params, callback) => {
	const name = params.name;
	const emptyNameRefusal = emptyArgumentRefusal(name, '-explore'); // L8
	if (emptyNameRefusal) {
		callback('', refusalFor('explore', 'emptyName', emptyNameRefusal));
		return;
	}
	const nameMatch = params.nameMatch;
	if (NAME_MATCH_MODE_LIST.indexOf(nameMatch) === -1) {
		callback('', refusalFor('explore', 'invalidNameMatch', `explore nameMatch must be one of ${NAME_MATCH_MODE_LIST.join(', ')}; got '${nameMatch}'.`, NAME_MATCH_MODE_LIST));
		return;
	}
	resolveStandardFilter(session, 'explore', params.standard, (filterError, standardFilter) => {
		if (filterError) {
			callback(filterError);
			return;
		}
		if (standardFilter.refusal) {
			callback('', standardFilter.refusal);
			return;
		}
		const queryParams = { name, nameMatch, sourceList: standardFilter.sourceList };
		const taskList = new taskListPlus();
		// L7: the per-node edge lists are bounded (a standard root explodes the JSON); truncation is REPORTED by the totals
		taskList.push((args, next) => runCypherQuery(session, `
			MATCH (n:ForgedNode)
			WHERE ${EXPLORE_NAME_MATCH_PREDICATE}
			  AND ($sourceList IS NULL OR n._source IN $sourceList) AND ${notLayerNodeText('n')}
			WITH n
			OPTIONAL MATCH (n)-[r]->(m:ForgedNode) WHERE ${notLayerNodeText('m')}
			RETURN n.stableId AS nodeStableId, n {.*, _labels: labels(n)} AS node,
			  collect(CASE WHEN m IS NOT NULL THEN {type: type(r), target: m.name, targetStableId: m.stableId, targetSource: m._source, targetLabels: labels(m), edgeProperties: CASE WHEN ${useCaseNodeText('n')} THEN properties(r) ELSE NULL END} ELSE NULL END) AS outgoing
		`, queryParams, mergeArgs(args, next, 'outgoingResult')));
		taskList.push((args, next) => runCypherQuery(session, `
			MATCH (n:ForgedNode)
			WHERE ${EXPLORE_NAME_MATCH_PREDICATE}
			  AND ($sourceList IS NULL OR n._source IN $sourceList) AND ${notLayerNodeText('n')}
			WITH n
			// a text REPAIR is shown beside the node it repairs (the faithful text stays the node's own); other layer nodes are
			// reached through dme_structure
			OPTIONAL MATCH (m:ForgedNode)-[r]->(n) WHERE ${notLayerNodeText('m')} OR type(r) = 'REPAIRS_TEXT_OF'
			RETURN n.stableId AS nodeStableId,
			  collect(CASE WHEN m IS NOT NULL THEN {type: type(r), source: m.name, sourceStableId: m.stableId, sourceStandard: m._source, sourceLabels: labels(m), edgeProperties: CASE WHEN ${useCaseNodeText('n')} THEN properties(r) ELSE NULL END, repairedPropertyName: m.repairedPropertyName, repairedText: m.repairedText, faithfulText: m.faithfulText, repairSource: CASE WHEN m.repairSourceFileName IS NULL THEN null ELSE m.repairSourceFileName + ' line ' + toString(m.repairSourceLineNumber) + ' (' + m.repairSourceTableName + ' ' + m.repairSourceCode + ')' END} ELSE NULL END) AS incoming
		`, queryParams, mergeArgs(args, next, 'incomingResult')));
		taskList.push((args, next) => runCypherQuery(session, `
			MATCH (s:ForgedNode)
			WHERE toLower(s.name) = toLower($name) AND s.name <> $name
			  AND ($sourceList IS NULL OR s._source IN $sourceList) AND ${notLayerNodeText('s')}
			RETURN count(s) AS caseVariantNodeCount, collect(DISTINCT s.name) AS caseVariantNameList
		`, queryParams, mergeArgs(args, next, 'caseVariantResult')));
		// ⟪ctdlHub P7⟫ the published cross-IRI assertions touching the explored node(s), listed apart, sourcePredicate verbatim
		taskList.push((args, next) => runCypherQuery(session, declaredCorrespondenceCypherFor(`${exploreNameMatchPredicateFor('focus')} AND ($sourceList IS NULL OR focus._source IN $sourceList) AND ${notLayerNodeText('focus')}`),
			{ ...queryParams, declaredCorrespondenceCap: neo4j.int(DECLARED_CORRESPONDENCE_LIST_CAP), declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS }, mergeArgs(args, next, 'declaredCorrespondenceResult')));

		pipeRunner(taskList.getList(), {}, (err, args) => {
			if (err) {
				callback(err);
				return;
			}
			const { unkeyedNodeText, entryList } = shapeExploreEntryList(args.outgoingResult, args.incomingResult);
			if (unkeyedNodeText) {
				callback(`explore: node without stableId cannot be keyed — ${unkeyedNodeText}`);
				return;
			}
			const caseVariantRecord = args.caseVariantResult.records[0];
			const caseVariantNodeCount = toNumber(caseVariantRecord.get('caseVariantNodeCount'));
			if (entryList.length === 0) {
				callback('', refusalFor('explore', 'nothingMatched',
					`no node${standardFilter.sourceList ? ` in ${standardFilter.sourceList.join(', ')}` : ''} is named '${name}' (${nameMatch} match)${caseVariantNodeCount > 0 ? `; ${caseVariantNodeCount} node(s) bear a case variant (${caseVariantRecord.get('caseVariantNameList').join(', ')}) — retry with nameMatch=caseInsensitive` : '; dme_search finds nodes by meaning'}.`));
				return;
			}
			callback('', {
				...listEnvelopeFor('explore', entryList, entryList.length),
				matchedNodeCount: entryList.length,
				nameMatchMode: nameMatch,
				caseVariantNodeCount,
				caseVariantNameList: caseVariantRecord.get('caseVariantNameList'),
				...familyExpansionFieldsFor(standardFilter),
				...declaredCorrespondenceFieldsOf(args.declaredCorrespondenceResult.records[0]),
			});
		});
	});
};

// ⟪use-case forge Phase 5⟫ edgeProperties is the use-case standard's alone (a step's codedNotation and position, a citation's
// role); on every other edge the query writes NULL, and the field is dropped so other standards' payloads are unchanged
const exploreEdgeOf = (edgeRecord) => {
	const exploreEdge = serializeValue(edgeRecord);
	if (exploreEdge.edgeProperties === null) delete exploreEdge.edgeProperties;
	return exploreEdge;
};

// one entry per node, in _source, role, path order; a node without stableId cannot be keyed and is an error by name
const shapeExploreEntryList = (outgoingResult, incomingResult) => {
	const incomingByStableId = {};
	incomingResult.records.forEach((rec) => {
		incomingByStableId[rec.get('nodeStableId')] = rec.get('incoming').filter((incomingEdge) => incomingEdge !== null);
	});
	const unkeyedRecord = outgoingResult.records.find((rec) => !rec.get('nodeStableId'));
	if (unkeyedRecord) {
		return { unkeyedNodeText: String(unkeyedRecord.get('node')._id), entryList: [] };
	}
	const entryList = outgoingResult.records
		.map((rec) => {
			const node = Object.assign({}, rec.get('node'));
			delete node.embedding;
			const outgoingEdgeList = rec.get('outgoing').filter((outgoingEdge) => outgoingEdge !== null);
			const incomingEdgeList = incomingByStableId[rec.get('nodeStableId')] || [];
			return {
				stableId: rec.get('nodeStableId'),
				node: serializeValue(node),
				outgoingTotal: outgoingEdgeList.length,
				outgoing: outgoingEdgeList.slice(0, EXPLORE_EDGE_CAP).map(exploreEdgeOf),
				incomingTotal: incomingEdgeList.length,
				incoming: incomingEdgeList.slice(0, EXPLORE_EDGE_CAP).map(exploreEdgeOf),
				edgesTruncated: outgoingEdgeList.length > EXPLORE_EDGE_CAP || incomingEdgeList.length > EXPLORE_EDGE_CAP,
			};
		})
		.sort((entryA, entryB) => [entryA.node._source, entryA.node.role, entryA.node.path, entryA.stableId].join('\u0000')
			.localeCompare([entryB.node._source, entryB.node.role, entryB.node.path, entryB.stableId].join('\u0000')));
	return { unkeyedNodeText: '', entryList };
};

// ⟪campaign P2, V2-C04⟫ dme_history answers THE passport — one row, read by contract through passportReader. It is not an
// event log (no load/embed/bridge history is recorded anywhere); until P2 it read nine retired passport names and turned
// every null into 0, so it reported 'nodeCount 0' for a graph of 243,796 nodes.
// ⟪lane zbE, E2-10⟫ structuralVersion (graph contract D0, required) rides with the graph's name
const HISTORY_PASSPORT_FIELD_NAME_LIST = Object.freeze(['graphName', 'structuralVersion', 'scratchGraphName', 'manifestRefId', 'builtAt', 'standardsIncluded', 'contentNodeCount', 'contentEdgeCount', 'trustworthyForMeaning', 'trustBasis', 'recipeName', 'recipeHash', 'engineVersions']);
const historyEvents = (session, params, callback) => {
	readPassport({ session, verbName: 'history' }, (err, passportRead) => {
		if (err) {
			callback(err);
			return;
		}
		if (passportRead.refusal) {
			callback('', passportRead.refusal);
			return;
		}
		const passportRow = HISTORY_PASSPORT_FIELD_NAME_LIST.reduce((soFar, fieldName) => (passportRead.passport[fieldName] === undefined ? soFar : { ...soFar, [fieldName]: passportRead.passport[fieldName] }), {});
		callback('', listEnvelopeFor('history', [passportRow], 1));
	});
};

const rawCypher = (session, query, callback) => {
	const emptyQueryRefusal = emptyArgumentRefusal(query, '-rawCypher'); // L8
	if (emptyQueryRefusal) {
		callback('', refusalFor('rawCypher', 'emptyQuery', emptyQueryRefusal));
		return;
	}
	const readOnlyVerdict = validateReadOnly(query);
	if (!readOnlyVerdict.valid) {
		callback('', refusalFor('rawCypher', 'notReadOnly', `-rawCypher runs read-only Cypher only: ${readOnlyVerdict.reason}`));
		return;
	}
	runCypherQuery(session, query, {}, (err, result) => {
		if (err) {
			callback(err);
			return;
		}
		// L7: deep serialization (nested Integers -> numbers, embeddings dropped) and a row
		// cap — truncation is REPORTED, never silent.
		const totalRecords = result.records.length;
		const records = result.records.slice(0, RAW_CYPHER_ROW_CAP).map(rec => {
			const obj = {};
			rec.keys.forEach((columnName) => {
				obj[columnName] = serializeValue(rec.get(columnName));
			});
			return obj;
		});
		callback('', {
			recordCount: records.length,
			totalRecordCount: totalRecords,
			truncated: totalRecords > records.length,
			records,
		});
	});
};

// =====================================================================
// GREP — the shape of a name, not its meaning (lane GREP, 2026-10-11)
// =====================================================================
//
// dme_search finds an element by meaning (vector) or by its exact words (BM25). It cannot answer "every SIF element whose
// name ends in RefId" or "names like BrithDate". dme_grep can: regex mode reads EVERY content node in scope (a scan, not a
// window, so totalRowCount is exact) and matches a JavaScript regex anywhere in the chosen field; fuzzy mode ranks every
// content name in scope by its similarity to the given name. The population is :ForgedNode content, never :GraphMeta — the
// nodes carrying the field, which includes the SIF Fields and PESC occurrences (DmeInstance) the vector index does not hold.
// Every input is a refusal by name before the graph is read; the pattern and the name reach Cypher only as parameters.

const GREP_FIELD_TEXT_CYPHER = `
	MATCH (node:ForgedNode)
	WHERE NOT node:GraphMeta AND ${notLayerNodeText('node')} AND ($sourceList IS NULL OR node._source IN $sourceList)
		AND any(propertyName IN $propertyNameList WHERE node[propertyName] IS NOT NULL)
	RETURN node.stableId AS stableId, node.name AS name, node._source AS standard, [propertyName IN $propertyNameList | node[propertyName]] AS fieldTextList`;
// the function names are declared constants (toolPayloadContract), never input, so they are written into the text
const GREP_FUZZY_CYPHER = `
	WITH ${GREP_FUZZY_NORMALISER_FUNCTION_NAME}($pattern) AS normalisedPattern
	MATCH (node:ForgedNode)
	WHERE NOT node:GraphMeta AND ${notLayerNodeText('node')} AND node.name IS NOT NULL AND ($sourceList IS NULL OR node._source IN $sourceList)
	WITH node, ${GREP_FUZZY_SIMILARITY_FUNCTION_NAME}(${GREP_FUZZY_NORMALISER_FUNCTION_NAME}(node.name), normalisedPattern) AS similarityScore
	RETURN count(node) AS scannedNodeCount,
		collect(CASE WHEN similarityScore >= $minimumSimilarity THEN { stableId: node.stableId, name: node.name, standard: node._source, similarityScore: similarityScore } END) AS matchedRowList`;
const GREP_FUZZY_FUNCTION_NAME_LIST = Object.freeze([GREP_FUZZY_SIMILARITY_FUNCTION_NAME, GREP_FUZZY_NORMALISER_FUNCTION_NAME]);
const GREP_LOADED_FUNCTION_CYPHER = 'SHOW FUNCTIONS YIELD name WHERE name IN $functionNameList RETURN collect(name) AS loadedFunctionNameList';
const GREP_PAGE_DETAIL_CYPHER = `
	UNWIND $stableIdList AS pageStableId
	MATCH (node:ForgedNode {stableId: pageStableId})
	RETURN node.stableId AS stableId, node._id AS id, node.role AS role, labels(node) AS labels, node.description AS description`;
const LETTER_OR_DIGIT_PATTERN = /[\p{L}\p{N}]/u;

// grepInputRefusalFor — the refusal for the first input that cannot run, '' when all can (no graph read yet)
const grepInputRefusalFor = (params) => {
	if (typeof params.pattern !== 'string' || params.pattern === '') {
		return refusalFor('grep', 'emptyPattern', 'grep needs --pattern: a regex (mode regex) or a name (mode fuzzy). An empty pattern would match every node.');
	}
	if (params.pattern.length > GREP_PATTERN_LENGTH_CAP) {
		return refusalFor('grep', 'patternTooLong', `grep pattern is ${params.pattern.length} characters; the cap is ${GREP_PATTERN_LENGTH_CAP}.`);
	}
	if (GREP_MODE_LIST.indexOf(params.mode) === -1) {
		return refusalFor('grep', 'invalidGrepMode', `grep mode '${params.mode}' is not one of ${GREP_MODE_LIST.join(', ')}: regex matches a pattern anywhere in a field, fuzzy ranks names by spelling similarity.`, GREP_MODE_LIST);
	}
	const defaultByFlag = VERB_FLAG_DEFAULT_BY_VERB.grep;
	const unreadFlagName = Object.keys(defaultByFlag).find((flagName) => GREP_FLAG_LIST_BY_MODE[params.mode].indexOf(flagName) === -1 && flagName !== 'mode' && params[flagName] !== defaultByFlag[flagName]);
	if (unreadFlagName) {
		return refusalFor('grep', 'flagNotForGrepMode', `grep mode ${params.mode} does not read --${unreadFlagName} (got '${params[unreadFlagName]}'); it reads ${GREP_FLAG_LIST_BY_MODE[params.mode].map((flagName) => `--${flagName}`).join(', ')}. Fuzzy mode compares names only, ignoring case.`, GREP_FLAG_LIST_BY_MODE[params.mode]);
	}
	if (!GREP_FIELD_PROPERTY_NAME_LIST_BY_FIELD[params.field]) {
		return refusalFor('grep', 'invalidGrepField', `grep field '${params.field}' is not one of ${Object.keys(GREP_FIELD_PROPERTY_NAME_LIST_BY_FIELD).join(', ')}.`, Object.keys(GREP_FIELD_PROPERTY_NAME_LIST_BY_FIELD));
	}
	if (GREP_CASE_SENSITIVE_VALUE_LIST.indexOf(params.caseSensitive) === -1) {
		return refusalFor('grep', 'invalidCaseSensitive', `grep caseSensitive '${params.caseSensitive}' is not one of ${GREP_CASE_SENSITIVE_VALUE_LIST.join(', ')}.`, GREP_CASE_SENSITIVE_VALUE_LIST);
	}
	if (params.mode === 'fuzzy' && !LETTER_OR_DIGIT_PATTERN.test(params.pattern)) {
		return refusalFor('grep', 'emptyPattern', `grep fuzzy compares names by their letters and digits; '${params.pattern}' has none.`);
	}
	return '';
};

const grepTimeoutRefusalFor = (stageText) => refusalFor('grep', 'grepTimeout', `grep stopped: ${stageText} did not finish within the time limit of ${GREP_TIME_LIMIT_MILLISECONDS} ms (each stage has its own). A pattern that backtracks heavily (nested quantifiers such as (\\w+\\s?)* ) can take that long on one long text; simplify it, narrow --field to name, or name a --standard.`);

// GREP_MATCHER_BY_MODE — one matcher per mode. THE MATCHER INTERFACE: matcher({ session, params, sourceList }, callback(errorText,
// { refusal } | { scannedNodeCount, matchedRowList })) where matchedRowList is in the order the rows are shown, each
// { stableId, name, standard, matchedFieldList, similarityScore? }; a time limit reached is { refusal: grepTimeout }.
const GREP_MATCHER_BY_MODE = Object.freeze({
	regex: ({ session, params, sourceList }, callback) => {
		const propertyNameList = GREP_FIELD_PROPERTY_NAME_LIST_BY_FIELD[params.field];
		const flagText = params.caseSensitive === 'true' ? '' : 'i';
		const taskList = new taskListPlus();
		// compile first, against no rows, so a pattern that does not compile never reads the graph
		taskList.push((args, next) => matchRowsByRegex({ patternText: params.pattern, flagText, rowFieldTextListList: [], timeLimitMilliseconds: GREP_TIME_LIMIT_MILLISECONDS }, (compileError, compileOutcome) => {
			if (compileError) {
				next(compileError, args);
				return;
			}
			next('', compileOutcome.compileErrorText ? { ...args, refusal: refusalFor('grep', 'invalidRegex', `grep pattern is not a valid ${GREP_REGEX_FLAVOUR_TEXT.split(',')[0]}: ${compileOutcome.compileErrorText}`) } : args);
		}));
		taskList.push((args, next) => {
			if (args.refusal) {
				next('', args);
				return;
			}
			runCypherQueryWithinTimeLimit(session, GREP_FIELD_TEXT_CYPHER, { sourceList, propertyNameList }, GREP_TIME_LIMIT_MILLISECONDS, (readError, readOutcome) => {
				if (readError) {
					next(`grep reading the field texts failed: ${readError}`, args);
					return;
				}
				next('', readOutcome.timedOut ? { ...args, refusal: grepTimeoutRefusalFor('reading the field texts from the graph') } : { ...args, fieldRowList: readOutcome.queryResult.records.map((oneRecord) => oneRecord.toObject()) });
			});
		});
		taskList.push((args, next) => {
			if (args.refusal) {
				next('', args);
				return;
			}
			matchRowsByRegex({ patternText: params.pattern, flagText, rowFieldTextListList: args.fieldRowList.map((oneRow) => oneRow.fieldTextList), timeLimitMilliseconds: GREP_TIME_LIMIT_MILLISECONDS }, (matchError, matchOutcome) => {
				if (matchError) {
					next(matchError, args);
					return;
				}
				next('', matchOutcome.timedOut ? { ...args, refusal: grepTimeoutRefusalFor(`matching the pattern against ${args.fieldRowList.length} nodes`) } : { ...args, matchList: matchOutcome.matchList });
			});
		});
		pipeRunner(taskList.getList(), {}, (err, args) => {
			if (err) {
				callback(err);
				return;
			}
			if (args.refusal) {
				callback('', { refusal: args.refusal });
				return;
			}
			const lowerCaseNameOf = (oneRow) => `${oneRow.name === null ? '' : oneRow.name}`.toLowerCase();
			const matchedRowList = args.matchList
				.map(([rowIndex, matchedFieldIndexList]) => {
					const { stableId, name, standard } = args.fieldRowList[rowIndex];
					return { stableId, name, standard, matchedFieldList: matchedFieldIndexList.map((fieldIndex) => propertyNameList[fieldIndex]) };
				})
				.sort((rowA, rowB) => (lowerCaseNameOf(rowA) < lowerCaseNameOf(rowB) ? -1 : lowerCaseNameOf(rowA) > lowerCaseNameOf(rowB) ? 1 : 0) || (rowA.standard < rowB.standard ? -1 : rowA.standard > rowB.standard ? 1 : 0) || (rowA.stableId < rowB.stableId ? -1 : 1));
			callback('', { scannedNodeCount: args.fieldRowList.length, matchedRowList });
		});
	},
	fuzzy: ({ session, params, sourceList }, callback) => {
		runCypherQuery(session, GREP_LOADED_FUNCTION_CYPHER, { functionNameList: GREP_FUZZY_FUNCTION_NAME_LIST }, (functionError, functionResult) => {
			if (functionError) {
				callback(`grep listing the graph's functions failed: ${functionError}`);
				return;
			}
			const loadedFunctionNameList = functionResult.records[0].get('loadedFunctionNameList');
			const absentFunctionNameList = GREP_FUZZY_FUNCTION_NAME_LIST.filter((functionName) => loadedFunctionNameList.indexOf(functionName) === -1);
			if (absentFunctionNameList.length > 0) {
				callback('', { refusal: refusalFor('grep', 'apocTextUnavailable', `this graph does not load ${absentFunctionNameList.join(', ')} (a graph launched before educoreForge fca4246e allows no apoc.text function), so fuzzy mode cannot run on it; mode regex can.`, GREP_MODE_LIST) });
				return;
			}
			runCypherQueryWithinTimeLimit(session, GREP_FUZZY_CYPHER, { pattern: params.pattern, sourceList, minimumSimilarity: GREP_FUZZY_MINIMUM_SIMILARITY }, GREP_TIME_LIMIT_MILLISECONDS, (fuzzyError, fuzzyOutcome) => {
				if (fuzzyError) {
					callback(`grep fuzzy scoring failed: ${fuzzyError}`);
					return;
				}
				if (fuzzyOutcome.timedOut) {
					callback('', { refusal: grepTimeoutRefusalFor('scoring every name in scope') });
					return;
				}
				const fuzzyRecord = fuzzyOutcome.queryResult.records[0];
				const matchedRowList = fuzzyRecord.get('matchedRowList')
					.map((oneRow) => ({ ...oneRow, matchedFieldList: ['name'] }))
					.sort((rowA, rowB) => rowB.similarityScore - rowA.similarityScore || (rowA.name < rowB.name ? -1 : rowA.name > rowB.name ? 1 : 0) || (rowA.standard < rowB.standard ? -1 : rowA.standard > rowB.standard ? 1 : 0) || (rowA.stableId < rowB.stableId ? -1 : 1));
				callback('', { scannedNodeCount: toNumber(fuzzyRecord.get('scannedNodeCount')), matchedRowList });
			});
		});
	},
});

// the names among the matched rows, in the rows' order, with how many matched nodes bear each (the first CAP of them)
const matchedNameSummaryOf = (matchedRowList) => {
	const summaryRowByName = {};
	const summaryRowList = [];
	matchedRowList.forEach((oneRow) => {
		if (!summaryRowByName[oneRow.name]) {
			summaryRowByName[oneRow.name] = { name: oneRow.name, nodeCount: 0, ...(oneRow.similarityScore === undefined ? {} : { similarityScore: oneRow.similarityScore }) };
			summaryRowList.push(summaryRowByName[oneRow.name]);
		}
		summaryRowByName[oneRow.name].nodeCount += 1;
	});
	return { distinctMatchedNameCount: summaryRowList.length, matchedNameSummaryList: summaryRowList.slice(0, GREP_MATCHED_NAME_SUMMARY_CAP) };
};

const grep = (session, params, callback) => {
	const inputRefusal = grepInputRefusalFor(params);
	if (inputRefusal) {
		callback('', inputRefusal);
		return;
	}
	const taskList = new taskListPlus();
	taskList.push((args, next) => resolveStandardFilter(session, 'grep', params.standard, (filterError, standardFilter) => (filterError ? next(filterError, args) : next('', { ...args, standardFilter, refusal: standardFilter.refusal }))));
	taskList.push((args, next) => {
		if (args.refusal) {
			next('', args);
			return;
		}
		GREP_MATCHER_BY_MODE[params.mode]({ session, params, sourceList: args.standardFilter.sourceList }, (matchError, matchOutcome) => (matchError ? next(matchError, args) : next('', { ...args, refusal: matchOutcome.refusal, matchOutcome })));
	});
	taskList.push((args, next) => {
		if (args.refusal) {
			next('', args);
			return;
		}
		const stableIdList = pageRowsOf(args.matchOutcome.matchedRowList, params, GREP_PAGE_SIZE).map((oneRow) => oneRow.stableId);
		runCypherQuery(session, GREP_PAGE_DETAIL_CYPHER, { stableIdList }, (detailError, detailResult) => {
			if (detailError) {
				next(`grep reading the page's nodes failed: ${detailError}`, args);
				return;
			}
			const detailRowByStableId = {};
			detailResult.records.forEach((oneRecord) => { detailRowByStableId[oneRecord.get('stableId')] = oneRecord.toObject(); });
			next('', { ...args, detailRowByStableId });
		});
	});
	pipeRunner(taskList.getList(), {}, (err, args) => {
		if (err) {
			callback(err);
			return;
		}
		if (args.refusal) {
			callback('', args.refusal);
			return;
		}
		const { scannedNodeCount, matchedRowList } = args.matchOutcome;
		const resultList = pageRowsOf(matchedRowList, params, GREP_PAGE_SIZE).map((oneRow) => {
			const detailRow = args.detailRowByStableId[oneRow.stableId];
			return {
				standard: oneRow.standard,
				id: serializeValue(detailRow.id),
				stableId: oneRow.stableId,
				role: detailRow.role,
				labels: detailRow.labels.filter((labelName) => labelName !== 'ForgedNode' && labelName !== 'golden'),
				name: oneRow.name,
				description: serializeValue(detailRow.description),
				matchedFieldList: oneRow.matchedFieldList,
				...(oneRow.similarityScore === undefined ? {} : { similarityScore: oneRow.similarityScore }),
			};
		});
		const matchedNodeCountByStandard = {};
		matchedRowList.forEach((oneRow) => { matchedNodeCountByStandard[oneRow.standard] = (matchedNodeCountByStandard[oneRow.standard] || 0) + 1; });
		const grepPayload = {
			...listEnvelopeFor('grep', resultList, matchedRowList.length),
			grepMode: params.mode,
			pattern: params.pattern,
			...(params.mode === 'regex' ? { field: params.field, caseSensitive: params.caseSensitive === 'true', regexFlavour: GREP_REGEX_FLAVOUR_TEXT } : { similarityFunctionName: GREP_FUZZY_SIMILARITY_FUNCTION_NAME, normaliserFunctionName: GREP_FUZZY_NORMALISER_FUNCTION_NAME, minimumSimilarity: GREP_FUZZY_MINIMUM_SIMILARITY }),
			scannedNodeCount,
			matchedNodeCountByStandard,
			...matchedNameSummaryOf(matchedRowList),
			scoreUnitByField: GREP_SCORE_UNIT_BY_FIELD,
			timeLimitMilliseconds: GREP_TIME_LIMIT_MILLISECONDS,
			...familyExpansionFieldsFor(args.standardFilter),
		};
		if (resultList.length < GREP_PAGE_SIZE) {
			grepPayload.shortPageNote = `all ${resultList.length} matching node(s) are shown: grep reads every content node in scope (${scannedNodeCount} scanned), so a short page is the whole answer, not a window`;
		}
		callback('', grepPayload);
	});
};

// =====================================================================
// GRAPH RETRIEVER (the hybrid search, then traversal.cypher)
// =====================================================================

// Ruling C (TQ, 2026-10-05): the retriever answers a real error by name, never with an empty or degraded list; when
// traversal.cypher is absent it returns the search hits flat and its result says so (retrievalMode 'flat'). The
// never-built 'dynamic' traversal mode was deleted, and with it traversalMode: supplying it is refused by name.
// limit and searchMode carry their declared CLI defaults (-help); a bad one is refused by name. ⟪lane BM25⟫ The hits are
// the same fused search dme_search runs (lib/hybridRetrieval.js), the top `limit` of it; traversal.cypher walks from them.
const graphRetriever = (session, query, config, params, callback) => {
	const { retrieve } = require('./lib/vectorCypherRetriever');

	const emptyQueryRefusal = emptyArgumentRefusal(query, '-graphRetriever');
	if (emptyQueryRefusal) {
		callback('', refusalFor('graphRetriever', 'emptyQuery', emptyQueryRefusal));
		return;
	}
	if (params.traversalMode !== undefined) {
		callback('', refusalFor('graphRetriever', 'traversalModeRemoved', `graphRetriever traversalMode was removed (got '${params.traversalMode}'): the 'dynamic' mode was never built, and graphRetriever always runs traversal.cypher.`));
		return;
	}
	// limit and searchMode are INPUT, so a bad one is a refusal on stdout here (ruling C)
	const limitNumber = Number(params.limit);
	if (!Number.isInteger(limitNumber) || limitNumber < 1) {
		callback('', refusalFor('graphRetriever', 'invalidLimit', `graphRetriever limit must be a positive integer; got ${params.limit}.`));
		return;
	}
	const modeRefusal = searchModeRefusalFor('graphRetriever', params.searchMode);
	if (modeRefusal) {
		callback('', modeRefusal);
		return;
	}
	const embedderError = embedderErrorFor(params.searchMode, config);
	if (embedderError) {
		callback(embedderError);
		return;
	}

	const taskList = new taskListPlus();
	taskList.push((args, next) => resolveSearchIndexes({ session, verbName: 'graphRetriever', searchMode: params.searchMode }, (indexError, searchIndexes) => (indexError ? next(indexError, args) : next('', { ...args, searchIndexes }))));
	// ⟪ctdlHub P7⟫ traversal.cypher's incoming arm reads every hub's slot edges, so it is told the graph's hubs
	taskList.push((args, next) => {
		if (args.searchIndexes.refusal) {
			next('', args);
			return;
		}
		resolveHubList(session, mergeArgs(args, next, 'hubInventory'));
	});
	// ⟪EDUcoreDmeOntology finish, S2 (c)⟫ graphRetriever names no standard, so an ontology standard is never among its seeds
	taskList.push((args, next) => {
		if (args.searchIndexes.refusal) {
			next('', args);
			return;
		}
		resolveOntologySourceList(session, mergeArgs(args, next, 'ontologySourceList'));
	});
	taskList.push((args, next) => {
		if (args.searchIndexes.refusal) {
			next('', args);
			return;
		}
		searchAndFuse({ session, queryText: query, embedder: config.embedder, searchMode: params.searchMode, legWindowSize: Math.max(SEARCH_LEG_WINDOW_SIZE, limitNumber), sourceList: null, excludedSourceList: searchExcludedSourceListFor({ namedSourceList: null, ontologySourceList: args.ontologySourceList }), vectorIndexName: args.searchIndexes.vectorIndexName, fulltextIndexName: args.searchIndexes.fulltextIndexName, embedTextIndexName: args.searchIndexes.embedTextIndexName }, (searchError, searchResult) =>
			searchError ? next(searchError, args) : next('', { ...args, searchResult }));
	});
	taskList.push((args, next) => {
		if (args.searchIndexes.refusal) {
			next('', args);
			return;
		}
		const traversalParameterByName = { hubIncomingSlotEdgeTypeList: allHubDecompositionEdgeTypeList(args.hubInventory.hubList.map((hubRow) => hubRow.hubName)) };
		retrieve({ neo4jSession: session, hitList: args.searchResult.fusedRowList.slice(0, limitNumber), traversalFilePath: path.join(__dirname, 'traversal.cypher'), traversalParameterByName }, (retrieveError, retrievedResult) =>
			retrieveError ? next(retrieveError, args) : next('', { ...args, retrievedResult }));
	});
	pipeRunner(taskList.getList(), {}, (err, args) => {
		if (err) {
			callback(err);
			return;
		}
		if (args.searchIndexes.refusal) {
			callback('', args.searchIndexes.refusal);
			return;
		}
		callback('', { ...args.retrievedResult, searchMode: params.searchMode, legHitCountByName: args.searchResult.legHitCountByName, rrfConstant: SEARCH_RRF_CONSTANT, scoreUnitByField: searchScoreUnitByFieldFor(Object.keys(args.searchResult.legHitCountByName)) });
	});
};

// =====================================================================
// CALCULATE (A14, campaign P1) — arithmetic the model must not do itself
// =====================================================================
//
// The model is bad at arithmetic (askMilo said "six PESC documents" and listed seven). Every number it states comes
// from a tool result, a Cypher count, or this verb over numbers it already holds. Pure: no graph session. The operation
// names and arities are declared in toolPayloadContract.CALCULATE_OPERATION_ARITY_BY_NAME; the arithmetic is here, one
// function per name, and the two lists must agree (checked at load).

const CALCULATION_BY_OPERATION_NAME = Object.freeze({
	count: (numberList) => numberList.length,
	sum: (numberList) => numberList.reduce((runningTotal, oneNumber) => runningTotal + oneNumber, 0),
	average: (numberList) => numberList.reduce((runningTotal, oneNumber) => runningTotal + oneNumber, 0) / numberList.length,
	minimum: (numberList) => Math.min(...numberList),
	maximum: (numberList) => Math.max(...numberList),
	difference: ([minuend, subtrahend]) => minuend - subtrahend,
	ratio: ([numerator, denominator]) => numerator / denominator,
	percent: ([part, whole]) => (part / whole) * 100,
});
const DIVIDING_OPERATION_NAME_LIST = Object.freeze(['ratio', 'percent']);
if (Object.keys(CALCULATION_BY_OPERATION_NAME).sort().join() !== Object.keys(CALCULATE_OPERATION_ARITY_BY_NAME).sort().join()) {
	throw new Error('dataModelExplorerSearch: CALCULATION_BY_OPERATION_NAME and CALCULATE_OPERATION_ARITY_BY_NAME name different operations');
}
const PLAIN_NUMBER_PATTERN = /^-?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;

const calculate = (params, callback) => {
	const operationName = params.operation;
	const operationArity = CALCULATE_OPERATION_ARITY_BY_NAME[operationName];
	if (!operationArity) {
		callback('', refusalFor('calculate', 'unknownOperation', `calculate operation must be one of ${Object.keys(CALCULATE_OPERATION_ARITY_BY_NAME).join(', ')}; got '${operationName}'.`, Object.keys(CALCULATE_OPERATION_ARITY_BY_NAME)));
		return;
	}
	if (typeof params.numberList !== 'string' || params.numberList.trim() === '') {
		callback('', refusalFor('calculate', 'emptyNumberList', `calculate ${operationName} needs numberList: plain numbers, comma separated (no thousands separators).`));
		return;
	}
	const numberTextList = params.numberList.split(',').map((numberText) => numberText.trim());
	const badNumberTextList = numberTextList.filter((numberText) => !PLAIN_NUMBER_PATTERN.test(numberText));
	if (badNumberTextList.length > 0) {
		callback('', refusalFor('calculate', 'invalidNumberList', `calculate numberList holds ${badNumberTextList.length} item(s) that are not plain numbers: ${badNumberTextList.slice(0, 5).map((numberText) => `'${numberText}'`).join(', ')} (no thousands separators, units or percent signs).`));
		return;
	}
	const numberList = numberTextList.map(Number);
	const countRefusalText = operationArity.exactNumberCount !== undefined && numberList.length !== operationArity.exactNumberCount
		? `exactly ${operationArity.exactNumberCount}`
		: (operationArity.minimumNumberCount !== undefined && numberList.length < operationArity.minimumNumberCount ? `at least ${operationArity.minimumNumberCount}` : '');
	if (countRefusalText) {
		callback('', refusalFor('calculate', 'invalidNumberList', `calculate ${operationName} takes ${countRefusalText} number(s); got ${numberList.length}.`));
		return;
	}
	if (DIVIDING_OPERATION_NAME_LIST.indexOf(operationName) !== -1 && numberList[1] === 0) {
		callback('', refusalFor('calculate', 'divisionByZero', `calculate ${operationName}: the second number (the denominator) is 0.`));
		return;
	}
	const result = CALCULATION_BY_OPERATION_NAME[operationName](numberList);
	callback('', { operation: operationName, numberList, result, resultRoundedToTwoDecimals: Math.round(result * 100) / 100 });
};

// =====================================================================
// SEARCH API (module interface)
// =====================================================================

// queryType -> handler. Every handler is (session, params, config, callback).
const QUERY_HANDLER_BY_QUERY_TYPE = {
	search: (session, params, config, callback) => searchAllStandards(session, params.query, config, params, callback),
	graphRetriever: (session, params, config, callback) => graphRetriever(session, params.query, config, params, callback),
	findMappings: (session, params, config, callback) => findMappings(session, params.name, params.reportMatchedStableIdList, params.admitScan, callback),
	compareCodesets: (session, params, config, callback) => compareCodesets(session, params.name, params.reportRowStableIdList, callback),
	unmappedFields: (session, params, config, callback) => unmappedFields(session, params, callback),
	stats: (session, params, config, callback) => getStats(session, callback),
	listStandards: (session, params, config, callback) => getListStandards(session, callback),
	rawCypher: (session, params, config, callback) => rawCypher(session, params.query, callback),
	explore: (session, params, config, callback) => exploreNode(session, params, callback),
	history: (session, params, config, callback) => historyEvents(session, params, callback),
	describeGraph: (session, params, config, callback) => require('./lib/describeGraph').describeGraph(session, params, callback),
	grep: (session, params, config, callback) => grep(session, params, callback),
	// ⟪lane DES; lane UNDES⟫ CEDS's Conceptual Model (Guide V14 concepts of classes and event-date properties); lib/structure.js
	structure: (session, params, config, callback) => require('./lib/structure').runStructure({ session, params, runCypherQuery, refusalFor, listEnvelopeFor, toNumber }, callback),
};

// W-E-10 (X2, campaign P0, 2026-10-06): READ is the default and WRITE the exception that must be declared BY NAME. The
// DME CLI has no write verb, so the list is empty and every verb's session refuses writes at Neo4j itself, whatever a
// filter upstream let through. (Until 2026-10-06 the inverse list held only describeGraph, and ten verbs opened write
// sessions on the golden graph — rawCypher among them; measured on a scratch graph: all ten wrote.)
const WRITE_CAPABLE_QUERY_TYPE_LIST = Object.freeze([]);
const sessionAccessModeFor = (queryType) => (WRITE_CAPABLE_QUERY_TYPE_LIST.indexOf(queryType) === -1 ? neo4j.session.READ : neo4j.session.WRITE);

// a verb that needs no graph runs without config or a session
const GRAPHLESS_HANDLER_BY_QUERY_TYPE = Object.freeze({
	calculate: (params, callback) => calculate(params, callback),
});

const search = (queryType, params, callback) => {
	if (GRAPHLESS_HANDLER_BY_QUERY_TYPE[queryType]) {
		GRAPHLESS_HANDLER_BY_QUERY_TYPE[queryType](params, callback);
		return;
	}
	loadConfig((configError, config) => {
		if (configError) {
			callback(`Config error: ${configError}`);
			return;
		}
		const queryHandler = QUERY_HANDLER_BY_QUERY_TYPE[queryType];
		withNeo4jSession(config, { accessMode: sessionAccessModeFor(queryType) }, (session, sessionCallback) => {
			if (!queryHandler) {
				// an unknown type is answered by name as the result, as it always was
				sessionCallback('', { error: `Unknown query type: ${queryType}` });
				return;
			}
			queryHandler(session, params, config, sessionCallback);
		}, (queryError, result) => {
			if (queryError) {
				callback(`Query failed: ${queryError}`);
				return;
			}
			callback(null, result);
		});
	});
};

// ⟪standardsQueryService P1⟫ THE SESSION SEAM is QUERY_HANDLER_BY_QUERY_TYPE, exported below: a handler takes any session and config, so the API runs a verb in process on its golden
// handle's READ session with no docker inspect and no new driver. Paging (pageNumber), the matched nodes below and loadModuleConfig serve it too; the CLI path above is unchanged.
// What the core needs of the nodes findMappings matched, by stableId. It hands the verb reportMatchedStableIdList, so the verb's one scan serves these too.
const FIND_MAPPINGS_MATCHED_NODE_CAP = 200;
const findMappingsMatchedNodeDetailList = (session, matchedStableIdList, callback) => {
	runCypherQuery(session, `MATCH (n:ForgedNode) WHERE ${matchedNodeByStableIdPredicateFor('n')}
		RETURN n.stableId AS stableId, n._source AS standardName, n.name AS elementName, n.role AS role, 'HubReference' IN labels(n) AS isHubCard ORDER BY stableId LIMIT $nodeCap`,
		{ matchedStableIdList, nodeCap: neo4j.int(FIND_MAPPINGS_MATCHED_NODE_CAP) }, (nodeError, nodeResult) => (nodeError ? callback(nodeError) : callback('', nodeResult.records.map((oneRecord) => oneRecord.toObject()))));
};

// the same, for a caller that has not run the verb (the pair operation): one resolve, then the details
const findMappingsMatchedNodeList = (session, nameOrId, admitScan, callback) => {
	runCypherQuery(session, NATIVE_IDENTIFIER_DECLARATION_CYPHER, {}, (declarationError, declarationResult) => {
		if (declarationError) {
			callback(declarationError);
			return;
		}
		const verdict = nativeIdentifierDeclarationVerdictFor(declarationResult.records.map((oneRecord) => ({ sourceKey: oneRecord.get('sourceKey'), nativeIdentifierPropertyName: oneRecord.get('nativeIdentifierPropertyName') })));
		if (verdict.refusalName) {
			callback(verdict.reason);
			return;
		}
		// the same scan as the verb's, so the same ontology scope (S2 c): the pair operation and findMappings never disagree on what a name matched
		resolveOntologySourceList(session, (ontologyError, ontologySourceList) => {
			if (ontologyError) {
				callback(ontologyError);
				return;
			}
			resolveMatchedNodes(session, nameOrId, findMappingsIdentifierFieldListFor(verdict.declarationList), ontologySourceList, admitScan, (resolveError, matched) => (resolveError ? callback(resolveError) : findMappingsMatchedNodeDetailList(session, matched.matchedStableIdList, callback)));
		});
	});
};

// Which hubs any matched node reaches by a match edge, itself or through an instance. Over EVERY matched node, where the detail list stops at its cap, and outgoing only: the verb's
// totalRowCountByHub also counts rows INTO a hub's own card, which would call CEDS's own Birthdate mapped to CEDS.
const findMappingsMappedHubNameList = (session, matchedStableIdList, callback) => {
	runCypherQuery(session, `MATCH (n:ForgedNode) WHERE ${matchedNodeByStableIdPredicateFor('n')}
		MATCH (n)-[:HAS_INSTANCE*0..1]->(edgeOwner:ForgedNode)-[:${MATCH_EDGE_PATTERN}]->(card:HubReference)
		RETURN DISTINCT card.hubName AS hubName`, { matchedStableIdList }, (hubError, hubResult) => (hubError ? callback(hubError) : callback('', hubResult.records.map((oneRecord) => oneRecord.get('hubName')))));
};
// hubGeneration phase 0b (WORLDLY_CARAFE, 2026-12-04): the hub standards a matched node or one of its instances reaches by a declared node
// identity, read over every matched node: the MCP core's past-the-cap status reads declared identities as it reads match edges above
const findMappingsDeclaredHubSourceList = (session, matchedStableIdList, hubSourceList, callback) => {
	runCypherQuery(session, `MATCH (n:ForgedNode) WHERE ${matchedNodeByStableIdPredicateFor('n')}
		MATCH (n)-[:HAS_INSTANCE*0..1]->(:ForgedNode)-[declaredEdge:${DECLARED_CORRESPONDENCE_EDGE_TYPE}]->(declaredTarget:ForgedNode) WHERE ${declaredNodeIdentityPredicateTextFor('declaredEdge', 'declaredTarget')}
		RETURN DISTINCT declaredTarget._source AS hubSource`, { matchedStableIdList, hubSourceList, declaredNodeIdentityMatchBasis: DECLARED_NODE_IDENTITY_MATCH_BASIS },
	(declaredError, declaredResult) => (declaredError ? callback(declaredError) : callback('', declaredResult.records.map((oneRecord) => oneRecord.get('hubSource')))));
};

// =====================================================================
// CLI ENTRY POINT
// =====================================================================

// W-D-20 (campaign P1): the command line is read through VERB_INPUT_CONTRACT — the one registry provider.json is held
// to — instead of an if/else chain that silently ignored any flag a verb did not read. A flag, switch or argument the
// verb does not take is REFUSED by name (stdout JSON, exit 0, no graph session); a declared integer flag is refused when
// it is not a positive integer. A flag given with no value ('--query=') arrives as the boolean true, and the verb's own
// empty-argument refusal answers it.
const parseCommandLine = (argumentList) => {
	const switchNameList = [];
	const flagValueByName = {};
	const positionalArgumentList = [];
	argumentList.forEach((argumentText) => {
		if (argumentText.startsWith('--')) {
			const [flagName, ...valuePartList] = argumentText.slice(2).split('=');
			flagValueByName[flagName] = valuePartList.join('=') || true;
		} else if (argumentText.startsWith('-')) {
			switchNameList.push(argumentText.slice(1));
		} else {
			positionalArgumentList.push(argumentText);
		}
	});
	return { switchNameList, flagValueByName, positionalArgumentList };
};

const POSITIVE_INTEGER_PATTERN = /^[1-9][0-9]*$/;
const INTEGER_FLAG_REFUSAL_NAME_BY_FLAG = Object.freeze({ limit: 'invalidLimit' });

// answers { queryType, params } or { refusal }; the verb is the one switch VERB_INPUT_CONTRACT names
const resolveVerbInvocation = ({ switchNameList, flagValueByName, positionalArgumentList }) => {
	const verbNameList = switchNameList.filter((switchName) => VERB_INPUT_CONTRACT[switchName]);
	const queryType = verbNameList[0];
	const inputRow = VERB_INPUT_CONTRACT[queryType];
	const takesText = `it takes: ${[...inputRow.positionalList.map((positionalName) => `<${positionalName}>`), ...inputRow.flagList.map((flagName) => `--${flagName}=`)].join(' ') || 'nothing'}`;
	const strayText = [
		...switchNameList.filter((switchName) => switchName !== queryType).map((switchName) => `-${switchName}`),
		...Object.keys(flagValueByName).filter((flagName) => inputRow.flagList.indexOf(flagName) === -1 && !(inputRow.retiredFlagRefusalByName || {})[flagName]).map((flagName) => `--${flagName}`),
		...positionalArgumentList.slice(inputRow.positionalList.length).map((argumentText) => `'${argumentText}'`),
	];
	const retiredFlagName = Object.keys(flagValueByName).find((flagName) => (inputRow.retiredFlagRefusalByName || {})[flagName]);
	if (retiredFlagName) {
		const { refusalName, reasonText } = inputRow.retiredFlagRefusalByName[retiredFlagName];
		return { refusal: refusalFor(queryType, refusalName, `${queryType} --${retiredFlagName} was removed (got '${flagValueByName[retiredFlagName]}'): ${reasonText}.`) };
	}
	if (strayText.length > 0) {
		return { refusal: refusalFor(queryType, 'unknownFlag', `-${queryType} does not take ${strayText.join(', ')}; ${takesText}.`) };
	}
	const params = { ...(VERB_FLAG_DEFAULT_BY_VERB[queryType] || {}) };
	inputRow.positionalList.forEach((positionalName, positionalIndex) => {
		params[positionalName] = positionalArgumentList[positionalIndex] === undefined ? '' : positionalArgumentList[positionalIndex];
	});
	inputRow.flagList.forEach((flagName) => {
		if (flagValueByName[flagName] !== undefined) params[flagName] = flagValueByName[flagName];
	});
	const badIntegerFlagName = (inputRow.integerFlagList || []).find((flagName) => params[flagName] !== undefined && !POSITIVE_INTEGER_PATTERN.test(String(params[flagName])));
	if (badIntegerFlagName) {
		return { refusal: refusalFor(queryType, INTEGER_FLAG_REFUSAL_NAME_BY_FLAG[badIntegerFlagName], `${queryType} ${badIntegerFlagName} must be a positive integer; got ${params[badIntegerFlagName]}.`) };
	}
	return { queryType, params };
};

const usageText = () => Object.keys(VERB_INPUT_CONTRACT).map((verbName) => {
	const inputRow = VERB_INPUT_CONTRACT[verbName];
	const defaultByFlag = VERB_FLAG_DEFAULT_BY_VERB[verbName] || {};
	return `  ${moduleName} -${verbName} ${[
		...inputRow.positionalList.map((positionalName) => `"<${positionalName}>"`),
		...inputRow.flagList.map((flagName) => `[--${flagName}=${defaultByFlag[flagName] !== undefined ? defaultByFlag[flagName] : `<${flagName}>`}]`),
	].join(' ')}`;
}).join('\n');

if (require.main === module) {
	const commandLine = parseCommandLine(process.argv.slice(2));
	if (commandLine.switchNameList.indexOf('help') !== -1) {
		process.stderr.write(`Usage (a standard is a _source value from -listStandards; -describeGraph is the graph card):\n${usageText()}\n`);
		process.exit(0);
	}
	if (!commandLine.switchNameList.some((switchName) => VERB_INPUT_CONTRACT[switchName])) {
		process.stderr.write(`${moduleName}: No action specified. Use -help for usage.\n`);
		process.exit(1);
	}
	const invocation = resolveVerbInvocation(commandLine);
	if (invocation.refusal) {
		console.log(JSON.stringify(invocation.refusal, null, 2));
		process.exit(0);
	}
	search(invocation.queryType, invocation.params, (err, results) => {
		if (err) {
			process.stderr.write(`Error: ${err}\n`);
			process.exit(1);
		}
		console.log(JSON.stringify(results, null, 2));
	});
}

module.exports = { search, SCAN_NOT_ADMITTED_TEXT, findMappingsMatchedNodeList, findMappingsMatchedNodeDetailList, findMappingsMappedHubNameList, findMappingsDeclaredHubSourceList, resolveVerbInvocation, loadModuleConfig, VERB_INPUT_CONTRACT, withNeo4jSession, sessionAccessModeFor, QUERY_HANDLER_BY_QUERY_TYPE, WRITE_CAPABLE_QUERY_TYPE_LIST };
