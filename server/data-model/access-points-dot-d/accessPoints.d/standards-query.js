#!/usr/bin/env node
'use strict';
// @concept: [[AccessPointPattern]]
// @concept: [[DataModelExplorer]]

// standards-query — the one door-independent entry to the standards query service (DESIGN-standardsQueryService-110326 section 1.8). Input { operationName, input, principal };
// output { httpStatus, bodyText, cachePolicy, retryAfterSeconds }. Every refusal is an ANSWER with a status, never a pipe error. It dispatches by the registry in
// lib/standards-query/standardsQueryOperations.json; no operation has code here. The core is built once, here, at startup, and proves the URI promise at every graph connection.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const path = require('path');
const { openAddressAdapter } = require('../../../lib/edc-resolver/addressAdapter');
const { createStandardsQueryCore } = require('../../../lib/standards-query/standardsQueryCore');
const { createUsageCounter } = require('../../../lib/standards-query/usageCounts');
const registry = require('../../../lib/standards-query/standardsQueryOperations.json');
const { createRosettaRetrieval, rosettaFuseValuesOf } = require('../../../lib/standards-query/rosetta/rosettaRetrieval');
const { createStrangerVectorStore } = require('../../../lib/standards-query/rosetta/strangerVectorStore');
const { assembleRosettaJudged } = require('../../../lib/standards-query/rosetta/assembleRosettaJudged');
const { buildRosettaInterpreter } = require('../../../lib/standards-query/rosetta/rosettaInterpreter');
const { buildRosettaSearchDescriber } = require('../../../lib/standards-query/rosetta/rosettaSearchDescriber');
const { openRosettaJudgeModules } = require('../../../lib/standards-query/rosetta/rosettaJudgeModules');
const { runCypherQuery } = require('../../../../cli/lib.d/data-model-explorer/lib/runCypherQuery');
const { checkGraphEmbeddingContract } = require('../../../../cli/lib.d/data-model-explorer/lib/graphEmbeddingContract');
const neo4jDriver = require('neo4j-driver');
const { URI_MINTER_ACCESS_POINT_NAME } = require('../../lib/explorer-uri-fields');

const DME_SEARCH_MODULE_PATH = path.join(__dirname, '..', '..', '..', '..', 'cli', 'lib.d', 'data-model-explorer', 'dataModelExplorerSearch');
const LIMIT_CONFIG_SECTION_NAME = 'standards-query-limits';
const EDC_CONFIG_SECTION_NAME = 'edc-resolver';
const MCP_CONFIG_SECTION_NAME = 'mcp-server';
const ROSETTA_CONFIG_SECTION_NAME = 'rosetta-fuse';
const ROSETTA_JUDGE_CONFIG_SECTION_NAME = 'rosetta-judge';
const USAGE_FLUSH_MILLISECONDS = 5000;
const URI_SERVICE_NOT_READY_NAME = 'uriServiceNotReady';
const SWEEP_MILLISECONDS = 86400000;
const { GRAPH_TIER_ACCESS_POINT_NAME } = require('../../../lib/standards-query/graphTier'); // read by accessPoints.d/health.js

//START OF moduleFunction() ============================================================

const moduleFunction = function ({ dotD, passThroughParameters }) {
	const { xLog, getConfig } = process.global;
	const { neo4jDb, sqlDb } = passThroughParameters;
	const dmeSearchModule = require(DME_SEARCH_MODULE_PATH);
	const nowDate = () => new Date();

	// a second store handle beside the resolver's: a read-only open of the same address file, through the website's own reader
	const addressAdapter = openAddressAdapter({ configValues: getConfig(EDC_CONFIG_SECTION_NAME) });
	const limitConfigValues = getConfig(LIMIT_CONFIG_SECTION_NAME);
	const usageCounter = createUsageCounter({ sqlDb, xLog, flushMilliseconds: USAGE_FLUSH_MILLISECONDS, nowDate, uriRowCap: Number(limitConfigValues.usageUriRowCap), uriRetentionDays: Number(limitConfigValues.usageUriRetentionDays) });

	let standardsQueryCore = null;

	// ⟪dmeOffOldForge-121626⟫ Rosetta's judged step is the website's own: its judge, renderer, answer reader, vote rule and spend ledger live in lib/standards-query/rosetta,
	// and a hub's identifiers are read from the golden graph at every connection. Nothing here loads educoreForge.
	const rosettaJudgeModules = openRosettaJudgeModules({ goldenHandle: neo4jDb, runCypher: runCypherQuery, xLog });

	// Rosetta retrieval needs its fuse, its own store and an embedder; any one absent refuses that one operation by name and every other operation runs as before
	const withRosettaRetrieval = ({ dmeModuleConfig }, done) => {
		const fuseRead = rosettaFuseValuesOf(getConfig(ROSETTA_CONFIG_SECTION_NAME) || {});
		if (fuseRead.refusalText || !dmeModuleConfig || !dmeModuleConfig.embedder) {
			xLog.error(`${moduleName}: rosetta retrieval is off: ${fuseRead.refusalText || 'this instance has no embedder'}`);
			done({ fuseValues: fuseRead.fuseValues });
			return;
		}
		const { fuseValues } = fuseRead;
		createStrangerVectorStore({ storeFilePath: fuseValues.rosettaStoreFilePath, maxRows: fuseValues.strangerVectorCacheMaxRows, retentionDays: fuseValues.strangerVectorRetentionDays, nowDate, xLog }, (storeError, strangerVectorStore) => {
			if (storeError) {
				xLog.error(`${moduleName}: rosetta retrieval is off: ${storeError}`);
				done({ fuseValues });
				return;
			}
			// a store nobody submits to still ages out: sweep at start and daily
			const sweepAndLog = () => strangerVectorStore.sweepNow((sweepError) => (sweepError ? xLog.error(`${moduleName}: the rosetta sweep failed: ${sweepError}`) : undefined));
			sweepAndLog();
			setInterval(sweepAndLog, SWEEP_MILLISECONDS).unref();
			// ⟪rosettaSearchDescription⟫ the search describer, from [rosetta-judge]'s searchDescriber keys: always one, and off or unbuildable it names why for each bare field
			buildRosettaSearchDescriber({ judgeConfigValues: getConfig(ROSETTA_JUDGE_CONFIG_SECTION_NAME) || {}, fuseConfigValues: getConfig(ROSETTA_CONFIG_SECTION_NAME) || {}, storeHandle: strangerVectorStore.storeHandle, rosettaJudgeModules, nowMs: Date.now, xLog }, ({ searchDescriber }) => {
				const rosettaRetrieval = createRosettaRetrieval({ fuseValues, strangerVectorStore, embedder: dmeModuleConfig.embedder, searchDescriber, runCypher: runCypherQuery, checkGraphEmbeddingContract, neo4jIntegerOf: neo4jDriver.int, nowDate, xLog });
				// the judged step is built beside retrieval: with no judge configured it still answers, refusing submissions by name. An absent or bad judged setting turns off that step alone, by name in the log.
				assembleRosettaJudged({ fuseConfigValues: getConfig(ROSETTA_CONFIG_SECTION_NAME), judgeConfigValues: getConfig(ROSETTA_JUDGE_CONFIG_SECTION_NAME) || {}, fuseValues, strangerVectorStore, rosettaRetrieval, rosettaJudgeModules, goldenHandle: neo4jDb, runCypher: runCypherQuery, nowDate, xLog }, (assembleError, rosettaJudged) => {
					if (assembleError) {
						xLog.error(`${moduleName}: the rosetta judged step is off: ${assembleError}`);
					}
					done({ fuseValues, rosettaRetrieval, rosettaJudged: assembleError ? undefined : rosettaJudged });
				});
			});
		});
	};

	dmeSearchModule.loadModuleConfig((configError, dmeModuleConfig) => {
		if (configError) {
			xLog.error(`${moduleName}: the DME config could not be read: ${configError}`);
		}
		withRosettaRetrieval({ dmeModuleConfig: configError ? undefined : dmeModuleConfig }, ({ fuseValues, rosettaRetrieval, rosettaJudged }) => buildRosettaInterpreter({ judgeConfigValues: getConfig(ROSETTA_JUDGE_CONFIG_SECTION_NAME) || {}, rosettaJudgeModules, nowMs: Date.now, xLog }, (interpreterBuilt) => {
			// the free-text interpreter (rosetta/interpret) is built beside the judge and from its section; off, it says why in the log and refuses that one route by name
			if (interpreterBuilt.refusalText) {
				xLog.error(`${moduleName}: rosetta/interpret is off: ${interpreterBuilt.refusalText}`);
			}
			standardsQueryCore = createStandardsQueryCore({
				registry,
				limitConfigValues,
				doorLimitValues: {
					sessionCapPerSub: Number((getConfig(MCP_CONFIG_SECTION_NAME) || {}).sessionCapPerSub),
					sessionIdleTtlSeconds: Number((getConfig(MCP_CONFIG_SECTION_NAME) || {}).sessionIdleTtlSeconds),
					edcPublicPathPrefix: (getConfig(EDC_CONFIG_SECTION_NAME) || {}).publicPathPrefix,
					sizeRefusalContactAddress: (getConfig(EDC_CONFIG_SECTION_NAME) || {}).sizeRefusalContactAddress,
					rosettaFuseValues: fuseValues,
					rosettaJudgedValues: rosettaJudged ? rosettaJudged.judgedValues : undefined,
				},
				goldenHandle: neo4jDb,
				addressAdapter,
				dmeSearchModule,
				dmeModuleConfig: configError ? undefined : dmeModuleConfig,
				usageCounter,
				xLog,
				nowDate,
				rosettaRetrieval,
				rosettaJobService: rosettaJudged ? rosettaJudged.rosettaJobService : undefined,
				rosettaInterpreter: interpreterBuilt.rosettaInterpreter || { refusalText: interpreterBuilt.refusalText },
			});
			if (rosettaJudged) {
				rosettaJudged.startRunner({ getServiceFacts: standardsQueryCore.serviceFactsForGate, runOperation: standardsQueryCore.runOperation });
			}
		}));
	});

	const serviceFunction = ({ operationName, input, principal }, callback) => {
		if (!standardsQueryCore) {
			callback('', { httpStatus: 503, bodyText: JSON.stringify({ answer: { refusedByName: operationName, refusalName: 'serviceNotConfigured', reason: 'the standards query service is still starting' } }), cachePolicy: 'noStore', retryAfterSeconds: 2, isRefusal: true });
			return;
		}
		standardsQueryCore.runOperation({ operationName, input, principal }, callback);
	};

	// ⟪explorerUris, ROMANTIC_PARASOL ruling 2026-11-09⟫ the core's PROVED minter, for the pages that show what the answers cite (the Standards Explorer, the use
	// cases): { uriMinter } once the URI promise gate has passed on this graph, else { uriAbsentName: 'uriServiceNotReady' }. Read at each request, so a new golden's gate is seen.
	const uriMinterService = (unusedQuery, callback) => {
		const serviceFacts = standardsQueryCore ? standardsQueryCore.serviceFactsForGate() : null;
		callback('', serviceFacts ? { uriMinter: serviceFacts.uriMinter } : { uriAbsentName: URI_SERVICE_NOT_READY_NAME });
	};

	// ⟪odite P6⟫ the served graph's tier, for /api/health and the page banner: { graphTierFacts: { graphName, graphTier, tierLabel, goldCertified } } once the gate
	// has passed on this graph, else { graphTierAbsentName: 'uriServiceNotReady' }. Read at each request, so a new golden's gate is seen.
	const graphTierService = (unusedQuery, callback) => {
		const serviceFacts = standardsQueryCore ? standardsQueryCore.serviceFactsForGate() : null;
		callback('', serviceFacts ? { graphTierFacts: { graphName: serviceFacts.passport.graphName, ...serviceFacts.graphTierFacts } } : { graphTierAbsentName: URI_SERVICE_NOT_READY_NAME });
	};

	// ================================================================================
	// ACCESS POINT REGISTRATION

	dotD.logList.push(moduleName);
	dotD.library.add(moduleName, serviceFunction);
	dotD.library.add(URI_MINTER_ACCESS_POINT_NAME, uriMinterService);
	dotD.library.add(GRAPH_TIER_ACCESS_POINT_NAME, graphTierService);
	return {};
};

//END OF moduleFunction() ============================================================

module.exports = moduleFunction;
