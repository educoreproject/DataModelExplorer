'use strict';

// edcHttpHarness — the /edc/ route over real HTTP, for its tests: a server tree's own endpoint and access point, the address store, and no graph.
//   startEdcServer({ serverPath, uriContractFilePath, extraConfigValues? }, callback(errString, { ask, stop, accessPointByName }))
//       extraConfigValues: more [edc-resolver] values, for an OLDER server tree whose resolver needs them (a baseline to compare against)
//       ask({ edcPath, method, acceptText }, callback({ httpStatus, headerByName, bodyBytes }))   never follows a redirect; sends no Accept header unless given one
//       accessPointLibrary, given in place of the two paths: stand-ins by name, for what the endpoint does by itself (no store)
// It sets process.global, as the API's start does. A route served at /api/edc/ is public at /edc/ (nginx), so Locations begin /edc/.

const http = require('http');
const path = require('path');

const ROUTING_PREFIX = '/api/';
const EDC_CONFIG_VALUES = Object.freeze({ publicPathPrefix: '/edc/', directBlockSqliteCommandPath: '/usr/bin/sqlite3', sizeRefusalContactAddress: 'contact@edcHttpHarness.example', wholeBlockMaxBytes: '67108864', wholeBlockMaxOldSpaceMegabytes: '768', wholeBlockTimeoutMilliseconds: '60000', directBlockMaxBytes: '536870912', directBlockTimeoutMilliseconds: '600000' });

const startEdcServer = ({ serverPath, uriContractFilePath, extraConfigValues = {}, accessPointLibrary }, callback) => {
	const errorTextList = [];
	const statusTextList = [];
	process.global = {
		getConfig: () => ({ ...EDC_CONFIG_VALUES, ...extraConfigValues, uriContractFilePath }),
		xLog: { status: (text) => statusTextList.push(text), error: (text) => errorTextList.push(text), verbose: () => {}, result: () => {} },
		rawConfig: {},
		commandLineParameters: { switches: {}, values: {} },
	};
	const express = require(path.join(serverPath, 'node_modules', 'express'));
	const expressApp = express();
	expressApp.use((xReq, xRes, next) => {
		xReq.appValueGetter = () => ({ noToken: true, user: { role: 'public' } });
		next();
	});
	const accessPointByName = accessPointLibrary || {};
	if (accessPointLibrary === undefined) {
		require(path.join(serverPath, 'data-model', 'access-points-dot-d', 'accessPoints.d', 'edc-resolver'))({ dotD: { library: { add: (accessPointName, serviceFunction) => { accessPointByName[accessPointName] = serviceFunction; } } }, passThroughParameters: {} });
	}
	require(path.join(serverPath, 'endpoints-dot-d', 'qtDotLib.d', 'edc-resolve'))({
		dotD: { logList: [] },
		passThroughParameters: { expressApp, accessPointsDotD: accessPointByName, routingPrefix: ROUTING_PREFIX, accessTokenHeaderTools: { getValidator: () => (authclaims, done) => done(''), declareTokenTolerantPathPrefix: () => {} } },
	});
	const httpServer = http.createServer(expressApp);
	httpServer.on('error', (listenError) => callback(listenError.message));
	httpServer.listen(0, '127.0.0.1', () => {
		const { port } = httpServer.address();
		const ask = ({ edcPath, method = 'GET', acceptText }, done) => {
			const request = http.request({ host: '127.0.0.1', port, method, path: `${ROUTING_PREFIX}edc/${edcPath}`, agent: false, headers: acceptText === undefined ? {} : { Accept: acceptText } }, (response) => {
				const chunkList = [];
				response.on('data', (oneChunk) => chunkList.push(oneChunk));
				response.on('end', () => done({ httpStatus: response.statusCode, headerByName: response.headers, bodyBytes: Buffer.concat(chunkList) }));
			});
			request.on('error', (requestError) => done({ httpStatus: 0, headerByName: {}, bodyBytes: Buffer.from(requestError.message) }));
			request.end();
		};
		callback('', { ask, stop: (done) => httpServer.close(done), accessPointByName, errorTextList, statusTextList });
	});
};

module.exports = { startEdcServer };
