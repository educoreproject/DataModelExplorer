#!/usr/bin/env node
'use strict';

// addressAdapter — the website's door to the address file (uriContract.sqlite) and the edc: resolver, all of it the website's own code in
// addressReader/ (dmeOffOldForge-121626; until then this was forgeAdapter.js, which required educoreForge's tree). It opens the file once,
// read-only, with the website's better-sqlite3, and routes each address to the API process or a child.
//
//   loadAddressResolver({ uriContractFilePath }) → { error } | { resolveEdcUri, edcIriFor, edcUri, stubResolver, registry, uriContractReader, Database }
//       used by the API (through openAddressAdapter) and by the children (resolveOneUri.js, streamOneBlock.js)
//   openAddressAdapter({ configValues, ontologyRegistryFilePath }) → { refusalText } | { routeFor, resolveInProcess, edcIriFor, edcUri, baseIri, startupLine, openStoreReadHandle, ontologyLibrary, ...configured values }
//       ontologyLibrary (ontologyAddresses-121526): the published ontologies, opened with the Turtle reader and address scheme → ontologyLibrary.js's own answer,
//           or { refusalText }; { isAbsent: true, refusalText } for a caller that answers no addresses (the standards query core) and so gives no ontologyRegistryFilePath
//       ontology kinds route to 'ontologyAddress'; they read no store
//       openStoreReadHandle() → { storeHandle } | { error }: one more read-only handle on the store (the standards query core's reads; never a write)
//       routeFor(edcRequestPath) → { routeName: 'inProcess' | 'wholeBlockChild' | 'directBlock' | 'overCap', kind, byteSize }: a block over wholeBlockMaxBytes is sent as the store holds it by streamOneBlock.js, up to directBlockMaxBytes
//
// The store opens once, read-only, at startup. An open handle keeps the old inode, so REPLACING THE STORE FILE IS AN API RESTART. So is any change to
// the licence hold list (addressReader/licenceHoldList.json), which stubResolver.js freezes at require time.
// Nothing Rosetta needs opens here: a fault in Rosetta cannot turn an address into a 503.
// THE try BLOCK IS THE BOUNDARY: better-sqlite3 throws, and a thrown read becomes an error string here, because the API must start and keep serving.
// No flow of this module is steered by an exception of its own.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const fs = require('fs');
const path = require('path');
const { openOntologyLibrary } = require('./ontologyLibrary');
const { ONTOLOGY_KIND_LIST } = require('./ontologyDelivery');
const Database = require('better-sqlite3');
const { uriContractReaderFor } = require('./addressReader/uriContract');
const stubResolver = require('./addressReader/stubResolver');
const edcUri = require('./addressReader/edcUri');
const { readTurtleText } = require('./addressReader/turtleReader');

const RELATIONSHIP_BLOCK_KIND = 'relationship';
const REQUIRED_TEXT_CONFIG_NAME_LIST = ['uriContractFilePath', 'publicPathPrefix', 'directBlockSqliteCommandPath', 'sizeRefusalContactAddress'];
const REQUIRED_POSITIVE_INTEGER_CONFIG_NAME_LIST = ['wholeBlockMaxBytes', 'wholeBlockMaxOldSpaceMegabytes', 'wholeBlockTimeoutMilliseconds', 'directBlockMaxBytes', 'directBlockTimeoutMilliseconds'];

// the kinds that run in the child, never in the API. Whole block text (briefing section 4), where a size rule means the byte size is read first and capped
// without spawning; and the manifest, standard, hub and element listings, which the brief expected to be cheap: measured on the server each holds a
// synchronous read for 0.6 to 17 seconds, which is that long with the API's event loop stopped. A listing takes a query, so a query does not keep it in process.
const LISTING_RULE = Object.freeze({ takesQuery: true });
// An element answers its whole sibling list, minted URI by URI: under this many siblings it takes under 50 ms on the server and stays in process; a family
// of 13,006 took 0.8 seconds warm and 2.3 cold. The count is read with a LIMIT, so reading it costs next to nothing whatever the family's size.
const ELEMENT_SIBLING_COUNT_IN_PROCESS = 200;
const WHOLE_BLOCK_RULE_BY_KIND = Object.freeze({
	element: {
		siblingCountSql: `WITH thisElement AS (SELECT schemaBlockRefId, parentStableId FROM derivedElementIndex WHERE standardName = ? AND standardVersion = ? AND elementStableId = ? ORDER BY rowid LIMIT 1)
			SELECT count(*) AS siblingCount FROM (SELECT 1 FROM derivedElementIndex sibling, thisElement WHERE sibling.schemaBlockRefId = thisElement.schemaBlockRefId AND sibling.parentStableId = thisElement.parentStableId LIMIT ${ELEMENT_SIBLING_COUNT_IN_PROCESS + 1})`,
	},
	manifest: {},
	manifestByContent: {},
	manifestStandardList: {},
	manifestStandardListByContent: {},
	manifestHubList: {},
	manifestHubListByContent: {},
	manifestElementList: LISTING_RULE,
	manifestElementListByContent: LISTING_RULE,
	hubDomainList: LISTING_RULE,
	hubDomainListByContent: LISTING_RULE,
	hubDomainCardList: LISTING_RULE,
	hubDomainCardListByContent: LISTING_RULE,
	schemaBlock: { byteSizeSql: 'SELECT octet_length(text) AS byteSize FROM schemaBlocks WHERE refId = ?', blockIdentityPartName: 'schemaBlockRefId' },
	decisionSchemaBlock: { byteSizeSql: 'SELECT octet_length(frozenText) AS byteSize FROM decisionSchemaBlocks WHERE decisionSchemaBlockHash = ?', blockIdentityPartName: 'decisionBlockHash' },
	question: { readsRelationshipBlocksOnly: true },
	questionForHub: { readsRelationshipBlocksOnly: true },
	questionByContent: { readsRelationshipBlocksOnly: true },
	questionForHubByContent: { readsRelationshipBlocksOnly: true },
});

// a thrown exception from better-sqlite3 or a resolver read becomes { error }
const attemptAddressCall = (addressCall, whatFailed) => {
	try {
		return { result: addressCall() };
	} catch (thrownException) {
		return { error: `${moduleName}: ${whatFailed}: ${thrownException.message}` };
	}
};

const loadAddressResolver = ({ uriContractFilePath }) => {
	if (!fs.existsSync(uriContractFilePath)) {
		return { error: `${moduleName}: uriContractFilePath ${uriContractFilePath} does not exist` };
	}
	const opened = attemptAddressCall(() => {
		const openedContract = uriContractReaderFor({ uriContractFilePath, Database });
		return openedContract.error ? openedContract : { ...openedContract, registryLoad: openedContract.uriContract.loadRegistry() };
	}, `opening ${uriContractFilePath}`);
	if (opened.error || opened.result.error) {
		return { error: opened.error || `${moduleName}: ${opened.result.error}` };
	}
	if (opened.result.registryLoad.error) {
		return { error: `${moduleName}: ${opened.result.registryLoad.error}` };
	}
	return {
		resolveEdcUri: stubResolver.resolveEdcUri,
		edcIriFor: stubResolver.edcIriFor,
		edcUri,
		stubResolver,
		registry: opened.result.registryLoad.registry,
		uriContractReader: opened.result.uriContractReader,
		Database,
	};
};

// readerForRequest — a question reads EVERY member block of its manifest, verifying and holding each in memory for as long as the whole answer is
// being built, and then ignores all but the relationship blocks: the 476 MB CEDS base among them took a child past a 768 MB heap (measured, G2 run 1).
// For those kinds the blocks it would ignore are answered with their kind alone, so the answer is byte-identical and a question costs what it uses.
const readerForRequest = ({ addressResolver, uriOrPath, uriContractFilePath }) => {
	const parsed = addressResolver.edcUri.parse(addressResolver.edcIriFor(uriOrPath));
	const wholeBlockRule = parsed.error ? undefined : WHOLE_BLOCK_RULE_BY_KIND[parsed.kind];
	if (wholeBlockRule === undefined || wholeBlockRule.readsRelationshipBlocksOnly !== true) {
		return addressResolver.uriContractReader;
	}
	const blockKindStatement = new addressResolver.Database(uriContractFilePath, { readonly: true, fileMustExist: true }).prepare('SELECT kind FROM schemaBlocks WHERE refId = ?');
	return {
		...addressResolver.uriContractReader,
		schemaBlockFor: (schemaBlockRefId, done) => {
			const blockKindRow = blockKindStatement.get(schemaBlockRefId);
			if (blockKindRow !== undefined && blockKindRow.kind !== RELATIONSHIP_BLOCK_KIND) {
				done('', { schemaBlockRefId, blockKind: blockKindRow.kind, subject: null, version: null, text: '' });
				return;
			}
			addressResolver.uriContractReader.schemaBlockFor(schemaBlockRefId, done);
		},
	};
};

// resolveThroughReader — one resolution; a thrown exception answers 500 by name instead of reaching the API's event loop
const resolveThroughReader = ({ addressResolver, uriOrPath, uriContractReader, ontologyReader }, callback) => {
	const { resolveEdcUri, registry } = addressResolver;
	const attempted = attemptAddressCall(() => resolveEdcUri({ uriOrPath, registry, uriContractReader, ontologyReader }, (resolveError, resolved) => callback(resolveError ? { httpStatus: 500, body: { error: resolveError } } : resolved)), 'resolving');
	if (attempted.error) {
		callback({ httpStatus: 500, body: { error: attempted.error } });
	}
};

// the published ontologies, read with the website's Turtle reader; a caller that answers no addresses gives no registry
const ontologyLibraryFor = ({ addressResolver, ontologyRegistryFilePath }) => {
	if (ontologyRegistryFilePath === undefined) {
		return { isAbsent: true, refusalText: `${moduleName}: this adapter was opened with no ontology registry` };
	}
	const opened = attemptAddressCall(() => openOntologyLibrary({ ontologyRegistryFilePath, readTurtleText, edcUri: addressResolver.edcUri }), 'opening the published ontologies');
	return opened.error ? { refusalText: opened.error } : opened.result;
};

const configRefusalFor = (configValues) => {
	const absentNameList = REQUIRED_TEXT_CONFIG_NAME_LIST.concat(REQUIRED_POSITIVE_INTEGER_CONFIG_NAME_LIST).filter((configName) => !configValues[configName]);
	if (absentNameList.length) {
		return `${moduleName}: this instance's [edc-resolver] config section does not give ${absentNameList.join(', ')}; the resolver is off here`;
	}
	const badNumberNameList = REQUIRED_POSITIVE_INTEGER_CONFIG_NAME_LIST.filter((configName) => !/^[1-9][0-9]*$/.test(String(configValues[configName])));
	return badNumberNameList.length ? `${moduleName}: [edc-resolver] ${badNumberNameList.join(', ')} must be positive integers` : '';
};

const openAddressAdapter = ({ configValues, ontologyRegistryFilePath }) => {
	const configRefusal = configRefusalFor(configValues);
	if (configRefusal) {
		return { refusalText: configRefusal };
	}
	const { uriContractFilePath, publicPathPrefix } = configValues;
	const addressResolver = loadAddressResolver({ uriContractFilePath });
	if (addressResolver.error) {
		return { refusalText: addressResolver.error };
	}
	// the routing statements are prepared here so a store or an SQLite that cannot run them is a startup refusal, not a fault on a visitor's request
	const routingStatementsPrepared = attemptAddressCall(() => {
		const routingHandle = new addressResolver.Database(uriContractFilePath, { readonly: true, fileMustExist: true });
		return Object.keys(WHOLE_BLOCK_RULE_BY_KIND).filter((oneKind) => WHOLE_BLOCK_RULE_BY_KIND[oneKind].byteSizeSql !== undefined || WHOLE_BLOCK_RULE_BY_KIND[oneKind].siblingCountSql !== undefined).reduce((soFar, oneKind) => ({ ...soFar, [oneKind]: routingHandle.prepare(WHOLE_BLOCK_RULE_BY_KIND[oneKind].byteSizeSql || WHOLE_BLOCK_RULE_BY_KIND[oneKind].siblingCountSql) }), {});
	}, `preparing the routing reads on ${uriContractFilePath}`);
	if (routingStatementsPrepared.error) {
		return { refusalText: routingStatementsPrepared.error };
	}
	const routingStatementByKind = routingStatementsPrepared.result;
	const wholeBlockMaxBytes = Number(configValues.wholeBlockMaxBytes);
	const directBlockMaxBytes = Number(configValues.directBlockMaxBytes);
	const { layerRegistry, agentRegistry } = addressResolver.registry;
	const ontologyLibrary = ontologyLibraryFor({ addressResolver, ontologyRegistryFilePath });

	// routeFor(edcRequestPath) → { routeName: 'inProcess' | 'wholeBlockChild' | 'directBlock' | 'overCap' | 'ontologyAddress', kind, byteSize }
	// A query on a kind that takes none is refused before any read, and an absent block reads nothing, so both resolve in process.
	const routeFor = (edcRequestPath) => {
		const parsed = addressResolver.edcUri.parse(addressResolver.edcIriFor(edcRequestPath));
		if (parsed.error) {
			return { routeName: 'inProcess' };
		}
		if (ONTOLOGY_KIND_LIST.includes(parsed.kind)) {
			return { routeName: 'ontologyAddress', kind: parsed.kind, partByName: parsed.partByName };
		}
		const wholeBlockRule = WHOLE_BLOCK_RULE_BY_KIND[parsed.kind];
		if (wholeBlockRule === undefined || (edcRequestPath.indexOf('?') !== -1 && wholeBlockRule.takesQuery !== true)) {
			return { routeName: 'inProcess', kind: parsed.kind };
		}
		if (wholeBlockRule.siblingCountSql !== undefined) {
			const { standardName, standardVersion, elementStableId } = parsed.partByName;
			const { siblingCount } = routingStatementByKind[parsed.kind].get(standardName, standardVersion, elementStableId);
			return { routeName: siblingCount > ELEMENT_SIBLING_COUNT_IN_PROCESS ? 'wholeBlockChild' : 'inProcess', kind: parsed.kind };
		}
		if (wholeBlockRule.byteSizeSql === undefined) {
			return { routeName: 'wholeBlockChild', kind: parsed.kind };
		}
		const sizeRow = routingStatementByKind[parsed.kind].get(parsed.partByName[wholeBlockRule.blockIdentityPartName]);
		if (sizeRow === undefined) {
			return { routeName: 'inProcess', kind: parsed.kind };
		}
		if (sizeRow.byteSize <= wholeBlockMaxBytes) {
			return { routeName: 'wholeBlockChild', kind: parsed.kind };
		}
		return { routeName: sizeRow.byteSize <= directBlockMaxBytes ? 'directBlock' : 'overCap', kind: parsed.kind, byteSize: sizeRow.byteSize, blockIdentity: parsed.partByName[wholeBlockRule.blockIdentityPartName] };
	};

	return {
		routeFor,
		resolveInProcess: (edcRequestPath, callback) => resolveThroughReader({ addressResolver, uriOrPath: edcRequestPath, uriContractReader: addressResolver.uriContractReader, ontologyReader: ontologyLibrary.ontologyReader }, callback),
		ontologyLibrary,
		edcIriFor: addressResolver.edcIriFor,
		edcUri: addressResolver.edcUri,
		openStoreReadHandle: () => {
			const opened = attemptAddressCall(() => new addressResolver.Database(uriContractFilePath, { readonly: true, fileMustExist: true }), `opening ${uriContractFilePath} read-only`);
			return opened.error ? { error: opened.error } : { storeHandle: opened.result };
		},
		baseIri: addressResolver.edcUri.URI_SCHEME.baseIri,
		publicPathPrefix,
		uriContractFilePath,
		wholeBlockMaxBytes,
		directBlockMaxBytes,
		directBlockTimeoutMilliseconds: Number(configValues.directBlockTimeoutMilliseconds),
		directBlockSqliteCommandPath: configValues.directBlockSqliteCommandPath,
		sizeRefusalContactAddress: configValues.sizeRefusalContactAddress,
		wholeBlockMaxOldSpaceMegabytes: Number(configValues.wholeBlockMaxOldSpaceMegabytes),
		wholeBlockTimeoutMilliseconds: Number(configValues.wholeBlockTimeoutMilliseconds),
		startupLine: `${moduleName}: resolver open; store ${uriContractFilePath} (read-only); registry ${layerRegistry.layerList.length} layers, ${agentRegistry.agentList.length} agents; ontologies ${ontologyLibrary.refusalText === undefined ? ontologyLibrary.summaryText : 'none'}`,
	};
};

module.exports = { openAddressAdapter, loadAddressResolver, readerForRequest, resolveThroughReader, moduleName };
