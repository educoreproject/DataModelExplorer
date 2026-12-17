'use strict';
// standardsQueryLiveHarness — the live standards-query gates' harness with Rosetta OFF BY NAME, as the access point builds it since dmeOffOldForge-121626:
// the real golden, the real address file through the website's own reader (addressAdapter), and a core whose Rosetta operations answer the refusal in
// lib/standards-query/rosettaOffSwitch.json (stand-ins from lib/standards-query/rosettaOffStandIns.js). The address and standards-query gates run on it;
// only gates that exercise Rosetta itself stay on rosettaLiveHarness, skipped by name until Rosetta lives in the website.
//   openHarness({ limitOverrideValues?, doorOverrideValues? }, done(err | 'noGraph' | '', { core, edcConfigValues, goldenHandle, addressAdapter, dmeModuleConfig, logLineList, errorLineList, usageCountList, close }))
//   answers 'noGraph' through done when no graph is reachable, for the caller to skip by name.

const path = require('path');

process.global = process.global || { xLog: { status() {}, error() {}, verbose() {}, result() {}, color: {} }, getConfig: () => ({}), rawConfig: {}, commandLineParameters: { switches: {}, values: {} } };

const configFileProcessor = require('qtools-config-file-processor');
const dmeSearchModule = require('../../../cli/lib.d/data-model-explorer/dataModelExplorerSearch');
const { resolveContainerConnection } = require('../../data-model/lib/user-graph/container-connection-resolver');
const neo4jInstanceFactory = require('../../data-model/lib/neo4j-instance/neo4j-instance');
const { createGoldenGraphHandle, GOLDEN_RETRY_DELAY_MS_LIST } = require('../../data-model/lib/neo4j-instance/golden-graph-handle');
const { openAddressAdapter } = require('../../lib/edc-resolver/addressAdapter');
const { createStandardsQueryCore } = require('../../lib/standards-query/standardsQueryCore');
const { rosettaFuseValuesOf } = require('../../lib/standards-query/rosetta/rosettaRetrieval');
const { rosettaOffStandInsFor } = require('../../lib/standards-query/rosettaOffStandIns');
const registry = require('../../lib/standards-query/standardsQueryOperations.json');

const CONFIG_DIR_PATH = path.join(__dirname, '..', '..', '..', '..', 'configs', 'instanceSpecific', 'qbook');
// the same fixed values rosettaLiveHarness gave these gates, so a gate moved here sees the core it saw there
const DIRECT_BLOCK_CONFIG_VALUES = Object.freeze({ directBlockMaxBytes: 536870912, directBlockTimeoutMilliseconds: 600000, directBlockSqliteCommandPath: '/usr/bin/sqlite3', sizeRefusalContactAddress: 'contact@harness.example' });
const LIVE_LIMIT_VALUES = Object.freeze({ publicInstanceName: 'liveTest', usageUriRowCap: 1000, usageUriRetentionDays: 90, requestsPerMinute: 60, burstPerSecond: 20, inFlightMax: 20, maxQueryChars: 500, maxPatternChars: 200, dailyEmbeddingTokenCeiling: 2000000 });
const GATE_WAIT_MILLISECONDS = 200;
const GATE_WAIT_LIMIT = 300;

const openHarness = ({ limitOverrideValues = {}, doorOverrideValues = {} } = {}, done) => {
	const qbookConfig = configFileProcessor.getConfig('startApiServer.ini', CONFIG_DIR_PATH, { resolve: true });
	const edcConfigValues = { ...DIRECT_BLOCK_CONFIG_VALUES, ...qbookConfig['edc-resolver'] };
	const qbookFuseValues = qbookConfig['rosetta-fuse'] || {};
	dmeSearchModule.loadModuleConfig((configError, dmeModuleConfig) => {
		if (configError) {
			done(`config: ${configError}`);
			return;
		}
		const connection = resolveContainerConnection(dmeModuleConfig.goldenContainerName);
		if (connection.error) {
			done('noGraph');
			return;
		}
		const addressAdapter = openAddressAdapter({ configValues: edcConfigValues });
		if (addressAdapter.refusalText) {
			done(`address adapter: ${addressAdapter.refusalText}`);
			return;
		}
		const goldenHandle = createGoldenGraphHandle({ goldenContainerName: dmeModuleConfig.goldenContainerName, queryTimeoutMs: 30000, retryDelayMsList: GOLDEN_RETRY_DELAY_MS_LIST, resolveConnectionFresh: (containerName, callback) => callback('', resolveContainerConnection(containerName)), neo4jGen: neo4jInstanceFactory({ unused: true }) });
		const logLineList = [];
		const errorLineList = [];
		const usageCountList = [];
		const xLog = { status: (statusText) => logLineList.push(String(statusText)), error: (errorText) => errorLineList.push(String(errorText)), verbose() {} };
		const core = createStandardsQueryCore({
			registry,
			limitConfigValues: { ...LIVE_LIMIT_VALUES, ...limitOverrideValues },
			// as the access point: [rosetta-fuse] is still read, for the about document's limits; nothing of Rosetta is built
			doorLimitValues: { sessionCapPerSub: 10, sessionIdleTtlSeconds: 1800, edcPublicPathPrefix: '/edc/', rosettaFuseValues: rosettaFuseValuesOf(qbookFuseValues).fuseValues, rosettaJudgedValues: undefined, sizeRefusalContactAddress: edcConfigValues.sizeRefusalContactAddress, ...doorOverrideValues },
			goldenHandle,
			addressAdapter,
			dmeSearchModule,
			dmeModuleConfig,
			usageCounter: { countAnswer: (oneCount) => usageCountList.push(oneCount), readCounts: (callback) => callback('', []) },
			xLog,
			nowDate: () => new Date(),
			...rosettaOffStandInsFor({ registry }),
		});
		let waitCount = 0;
		const waitForGate = () => {
			if (core.serviceState().isServing) {
				done('', { core, edcConfigValues, goldenHandle, addressAdapter, dmeModuleConfig, logLineList, errorLineList, usageCountList, close: (closed) => closed() });
				return;
			}
			waitCount += 1;
			if (waitCount > GATE_WAIT_LIMIT) {
				done('noGraph');
				return;
			}
			setTimeout(waitForGate, GATE_WAIT_MILLISECONDS);
		};
		waitForGate();
	});
};

module.exports = { openHarness };
