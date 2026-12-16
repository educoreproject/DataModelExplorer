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
const { rosettaFuseValuesOf } = require('../../../lib/standards-query/rosetta/rosettaRetrieval');
const { rosettaOffStandInsFor } = require('../../../lib/standards-query/rosettaOffStandIns');
const { URI_MINTER_ACCESS_POINT_NAME } = require('../../lib/explorer-uri-fields');

const DME_SEARCH_MODULE_PATH = path.join(__dirname, '..', '..', '..', '..', 'cli', 'lib.d', 'data-model-explorer', 'dataModelExplorerSearch');
const LIMIT_CONFIG_SECTION_NAME = 'standards-query-limits';
const EDC_CONFIG_SECTION_NAME = 'edc-resolver';
const MCP_CONFIG_SECTION_NAME = 'mcp-server';
const ROSETTA_CONFIG_SECTION_NAME = 'rosetta-fuse';
const USAGE_FLUSH_MILLISECONDS = 5000;
const URI_SERVICE_NOT_READY_NAME = 'uriServiceNotReady';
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

	// ROSETTA IS OFF BY NAME (lib/standards-query/rosettaOffSwitch.json, stand-ins built in rosettaOffStandIns.js): nothing of Rosetta is built, and every
	// Rosetta operation answers its refusal through the core's own injection points, so each door shapes it as it shapes any refusal. Its [rosetta-fuse] values are still read, for the about document's limits.
	const rosettaOffStandIns = rosettaOffStandInsFor({ registry });

	dmeSearchModule.loadModuleConfig((configError, dmeModuleConfig) => {
		if (configError) {
			xLog.error(`${moduleName}: the DME config could not be read: ${configError}`);
		}
		standardsQueryCore = createStandardsQueryCore({
			registry,
			limitConfigValues,
			doorLimitValues: {
				sessionCapPerSub: Number((getConfig(MCP_CONFIG_SECTION_NAME) || {}).sessionCapPerSub),
				sessionIdleTtlSeconds: Number((getConfig(MCP_CONFIG_SECTION_NAME) || {}).sessionIdleTtlSeconds),
				edcPublicPathPrefix: (getConfig(EDC_CONFIG_SECTION_NAME) || {}).publicPathPrefix,
				sizeRefusalContactAddress: (getConfig(EDC_CONFIG_SECTION_NAME) || {}).sizeRefusalContactAddress,
				rosettaFuseValues: rosettaFuseValuesOf(getConfig(ROSETTA_CONFIG_SECTION_NAME) || {}).fuseValues,
				rosettaJudgedValues: undefined,
			},
			goldenHandle: neo4jDb,
			addressAdapter,
			dmeSearchModule,
			dmeModuleConfig: configError ? undefined : dmeModuleConfig,
			usageCounter,
			xLog,
			nowDate,
			...rosettaOffStandIns,
		});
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
