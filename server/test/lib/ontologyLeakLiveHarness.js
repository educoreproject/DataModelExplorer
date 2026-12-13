'use strict';

// ontologyLeakLiveHarness.js — TEST SUPPORT (EDUcoreDmeOntology finish S3, the fifth callers). The four server paths that read
// standards content in one statement (the Spec Viewer's field and semantic searches, Slack's /dme, the equivalents panel) leave
// an ontology standard's nodes out by ontologyScope.notOntologyNodeInStatementTextFor. Their live tests share this:
//   - the bench golden graph (READ session) and whether it holds an ontology card;
//   - an endpoint run in process (its route handler captured from a fake express app; the graph reached through a
//     dme-cypher-query double over the live handle), compiled by moduleWithStubs so a test can run the module as written and
//     its PLAIN twin (the ontology line removed) side by side;
//   - the one judgment every test makes of a (plain, scoped) answer pair, compareScopedRowList.
//
// The judgment. On a graph holding an ontology card: the plain answer must hold an ontology row (else the case proves
// nothing), the scoped answer none, and every plain non-ontology row must be in the scoped answer in the same order (leaving
// the ontology out only frees places). On a graph with no ontology card the scoped answer must be BYTE-IDENTICAL to the plain.

process.global = process.global || { xLog: { status: () => {}, error: () => {}, verbose: () => {} }, getConfig: () => ({}) };

const path = require('path');
const { loadWithStubs } = require('./moduleWithStubs');
const { resolveContainerConnection } = require('../../data-model/lib/user-graph/container-connection-resolver');
const { readGoldenContainerName } = require('./goldenContainerName');
const neo4jGen = require('../../data-model/lib/neo4j-instance/neo4j-instance')({ unused: true });

const ONTOLOGY_CARD_SOURCE_CYPHER = "MATCH (card:StandardDefinition {standardKind: 'ontology'}) RETURN collect(card.sourceKey) AS ontologySourceList";
const SERVER_DIRECTORY_PATH = path.join(__dirname, '../..');

const connectLiveGraph = (callback) => {
	const goldenContainerName = readGoldenContainerName();
	const connection = resolveContainerConnection(goldenContainerName);
	neo4jGen.initDatabaseInstance({ neo4jBoltUri: connection.boltUri, neo4jUser: connection.user, neo4jPassword: connection.password, readOnly: true, queryTimeoutMs: 60000 }, (initError, neo4jDb) => {
		if (initError) {
			callback(`ontologyLeakLiveHarness: cannot connect to ${goldenContainerName}: ${initError}`);
			return;
		}
		neo4jDb.runQuery(ONTOLOGY_CARD_SOURCE_CYPHER, {}, (cardError, cardRowList) => {
			if (cardError) {
				callback(`ontologyLeakLiveHarness: reading the ontology cards failed: ${cardError}`);
				return;
			}
			callback('', { goldenContainerName, neo4jDb, ontologySourceList: cardRowList[0].ontologySourceList });
		});
	});
};

// the access point every endpoint reaches the graph through, over the live handle
const accessPointsDotDFor = (neo4jDb) => ({ 'dme-cypher-query': ({ query, params }, callback) => neo4jDb.runQuery(query, params, callback) });

// an endpoint module compiled with its stubs (and, for the plain twin, its mutations), mounted, and run on one query
const runEndpointOnce = ({ modulePath, mutationList, stubByRequestPath, neo4jDb, queryObject }, callback) => {
	let routeHandler = null;
	const expressApp = { get: (routePath, serviceHandler) => { routeHandler = serviceHandler; } };
	const accessTokenHeaderTools = { getValidator: () => (authClaims, permissionCallback) => permissionCallback('') };
	const endpointModuleFunction = loadWithStubs({ modulePath, mutationList, stubByRequestPath });
	endpointModuleFunction({ dotD: { logList: [] }, passThroughParameters: { expressApp, accessTokenHeaderTools, accessPointsDotD: accessPointsDotDFor(neo4jDb), routingPrefix: '/api/' } });
	if (!routeHandler) {
		callback(`ontologyLeakLiveHarness: ${path.basename(modulePath)} registered no GET route`);
		return;
	}
	const xReq = { qtGetSurePath: (pathText, defaultValue) => (pathText === 'query' ? queryObject : defaultValue), appValueGetter: () => ({}) };
	const xRes = {
		setHeader: () => {},
		status: (statusCode) => ({ send: (bodyText) => callback(`status ${statusCode}: ${bodyText}`) }),
		send: (responseBody) => callback('', responseBody),
	};
	routeHandler(xReq, xRes, () => {});
};

const sourceOfRow = (oneRow) => oneRow.source;

// the judgment; assert(name, condition) is the test's own. rankFieldName names the score a statement orders by when it breaks
// no ties (the Spec Viewer searches: identical embeddings across releases tie exactly, measured, and two plans may order a tie
// differently); then a plain data row must be kept when it ranks strictly above the plain answer's lowest score, and the
// scoped answer must still be in score order. Without rankFieldName the statement orders totally and the rows are kept in order.
const compareScopedRowList = ({ caseName, plainRowList, scopedRowList, ontologySourceList, assert, rankFieldName }) => {
	if (ontologySourceList.length === 0) {
		assert(`${caseName}: no ontology card, so the answer is byte-identical to the plain one (${plainRowList.length} rows)`, JSON.stringify(scopedRowList) === JSON.stringify(plainRowList));
		return;
	}
	const isOntologyRow = (oneRow) => ontologySourceList.includes(sourceOfRow(oneRow));
	const plainOntologyRowCount = plainRowList.filter(isOntologyRow).length;
	const plainDataStableIdList = plainRowList.filter((oneRow) => !isOntologyRow(oneRow)).map((oneRow) => oneRow.stableId);
	const scopedStableIdList = scopedRowList.map((oneRow) => oneRow.stableId);
	assert(`${caseName}: precondition, the plain answer holds ontology rows (${plainOntologyRowCount} of ${plainRowList.length})`, plainOntologyRowCount > 0);
	assert(`${caseName}: no ontology row (${scopedRowList.filter(isOntologyRow).length} of ${scopedRowList.length})`, scopedRowList.filter(isOntologyRow).length === 0);
	if (!rankFieldName) {
		const keptInOrderList = scopedStableIdList.filter((stableId) => plainDataStableIdList.includes(stableId));
		assert(`${caseName}: every plain data row is kept, in order (${plainDataStableIdList.length})`, JSON.stringify(keptInOrderList) === JSON.stringify(plainDataStableIdList));
		return;
	}
	const lowestPlainRank = Math.min(...plainRowList.map((oneRow) => oneRow[rankFieldName]));
	const requiredStableIdList = plainRowList.filter((oneRow) => !isOntologyRow(oneRow) && oneRow[rankFieldName] > lowestPlainRank).map((oneRow) => oneRow.stableId);
	const scopedRankList = scopedRowList.map((oneRow) => oneRow[rankFieldName]);
	assert(`${caseName}: every plain data row ranked above the plain answer's lowest ${rankFieldName} is kept (${requiredStableIdList.length})`, requiredStableIdList.every((stableId) => scopedStableIdList.includes(stableId)));
	assert(`${caseName}: the answer is still in ${rankFieldName} order`, scopedRankList.every((rankValue, rankIndex) => rankIndex === 0 || scopedRankList[rankIndex - 1] >= rankValue));
};

module.exports = Object.freeze({ SERVER_DIRECTORY_PATH, connectLiveGraph, accessPointsDotDFor, runEndpointOnce, compareScopedRowList });
