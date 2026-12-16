#!/usr/bin/env node
'use strict';
// @concept: [[AccessPointPattern]]

// edc-resolver — answers one edc: request path (edcResolverEndpoint-110226). Input { edcRequestPath, answerFormat, whenClientGone }; output { httpStatus, contentType,
// bodyText, extraHeaderByName } or, for a whole-block child, { httpStatus, contentType, deliverTo }. Dispatch by addressAdapter.routeFor: the single-row kinds
// resolve in this process; the whole-block kinds and the slow listings in a spawned child, one at a time; a block over wholeBlockMaxBytes is sent as the store holds it, by a child reading it with sqlite3; over directBlockMaxBytes it answers 413 without spawning. Every
// refusal the resolver or this module makes is an ANSWER, never a pipe error: its status and its words are the contract.
// The store and the address reader load once, here, at startup. A failure is logged once and every request answers 503 with the same cause until a restart;
// nothing retries. Replacing the store file or changing the licence hold list means an API restart (see addressAdapter.js).
// An html answer for an element or a meaning is a human page (WORKORDER-edcHumanPages-110926): its graph facts are read here, before the answer, and handed to the page,
// in this process or in the child's input. A json answer reads no facts, so its bytes are the resolver's alone.
// ⟪ontologyAddresses-121526⟫ An ontology address is resolved like any other, so it exists or is refused by name first; then its form is the JSON, a published file's bytes or a
// 303 (ontologyDelivery.js). A second function here, edc-answer-forms { edcRequestPath } → { answerFormatList, allowedMethodList }, tells the endpoint what a kind answers,
// before it negotiates: only the ontology kinds have a Turtle form and take HEAD.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const { pipeRunner, taskListPlus } = new require('qtools-asynchronous-pipe-plus')();
const { openAddressAdapter } = require('../../../lib/edc-resolver/addressAdapter');
const { wholeBlockRunnerFor } = require('../../../lib/edc-resolver/wholeBlockRunner');
const { PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH } = require('../../../lib/edc-resolver/ontologyLibrary');
const { answerFormsFor, ontologyDeliveryFor, PLAIN_ANSWER_FORMS } = require('../../../lib/edc-resolver/ontologyDelivery');
const { answerTextFor, CONTENT_TYPE_BY_FORMAT, HUMAN_PAGE_KIND_LIST } = require('../../../lib/edc-resolver/htmlAnswer');
const { humanPageFactsFor } = require('../../../lib/edc-resolver/humanPageFacts');
const { sizeRefusalContactFor } = require('../../../lib/standards-query/sizeRefusalContact');
const standardsQueryRegistry = require('../../../lib/standards-query/standardsQueryOperations.json');
const { meaningRangeListFieldsFor, withMeaningRangeList } = require('../../../lib/edc-resolver/meaningRangeList');
const { uriMinterFor } = require('../../../lib/standards-query/uriMinter');
const { runCypherQuery } = require('../../../../cli/lib.d/data-model-explorer/lib/runCypherQuery');

const WHOLE_BLOCK_BUSY_RETRY_SECONDS = 5;
// ⟪TQ Q39⟫ the bytes of a direct block reach the client unchecked: the client holds the hash and checks it, as the block's own name promises it can
const DIRECT_BLOCK_CONTENT_TYPE = 'text/plain; charset=utf-8';
const MEANING_KIND = 'meaning';
const HUMAN_PAGE_FORMAT = 'html';
const REFUSAL_FORMAT = 'json';
const ANSWER_FORMS_NAME = 'edc-answer-forms';
const DIRECT_BLOCK_VERIFICATION_TEXT = 'This block is read directly from the store and is not checked before it is sent: check that the sha256 of these bytes equals X-Edc-Expected-Sha256, which is also the name in its URI.';

//START OF moduleFunction() ============================================================

const moduleFunction = function ({ dotD, passThroughParameters }) {
	const { xLog, getConfig } = process.global;
	const { neo4jDb } = passThroughParameters; // the golden graph handle, as standards-query has it: the meaning answer's ranges are read from it (P7a Addendum 1)

	const addressAdapter = openAddressAdapter({ configValues: getConfig(moduleName), ontologyRegistryFilePath: PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH });
	if (addressAdapter.refusalText) {
		xLog.error(addressAdapter.refusalText);
	} else {
		xLog.status(addressAdapter.startupLine);
		if (addressAdapter.ontologyLibrary.refusalText !== undefined) {
			xLog[addressAdapter.ontologyLibrary.isAbsent ? 'status' : 'error'](addressAdapter.ontologyLibrary.refusalText);
		}
	}
	const wholeBlockRunner = addressAdapter.refusalText ? null : wholeBlockRunnerFor({ ...addressAdapter, xLog });
	const sizeRefusalContact = addressAdapter.refusalText ? null : sizeRefusalContactFor({ registry: standardsQueryRegistry, contactAddress: addressAdapter.sizeRefusalContactAddress });

	// ⟪P7a Addendum 1, TQ Q65⟫ a card's meaning answer lists its ranges. Element uris are minted at the card's own hub version, through the store, as every answer mints them.
	const meaningStoreOpened = addressAdapter.refusalText ? { error: addressAdapter.refusalText } : addressAdapter.openStoreReadHandle();
	if (meaningStoreOpened.error) {
		xLog.error(`${moduleName}: meaning answers will name no ranges: ${meaningStoreOpened.error}`);
	}
	// one minter per hub release, made on first use (a hub has a handful of releases, so this stays small)
	const uriForElementByHubRelease = new Map();
	const uriForElementFor = ({ hubName, hubVersion }) => {
		const hubReleaseName = `${hubName}\u0000${hubVersion}`;
		if (!uriForElementByHubRelease.has(hubReleaseName)) {
			uriForElementByHubRelease.set(hubReleaseName, uriMinterFor({ edcUri: addressAdapter.edcUri, storeHandle: meaningStoreOpened.storeHandle, manifestLabel: '', standardVersionByName: { [hubName]: hubVersion } }).uriForNode);
		}
		return uriForElementByHubRelease.get(hubReleaseName);
	};
	// a standard's element minted at one release: the same minter, named for what it is asked here
	const uriForElementInRelease = ({ standardName, standardVersion }) => uriForElementFor({ hubName: standardName, hubVersion: standardVersion });

	// null when the request is not a human page (json, or a kind with none); else the facts, absent by name when the graph cannot say
	const humanPageFactsWhenPageFor = ({ edcRequestPath, answerFormat }, done) => {
		const edcIri = addressAdapter.edcIriFor(edcRequestPath);
		const parsed = addressAdapter.edcUri.parse(edcIri);
		if (answerFormat !== HUMAN_PAGE_FORMAT || !HUMAN_PAGE_KIND_LIST.includes(parsed.kind)) {
			done(null);
			return;
		}
		humanPageFactsFor({ kind: parsed.kind, partByName: parsed.partByName, edcIri, withReadSession: neo4jDb ? neo4jDb.withReadSession : null, runCypher: runCypherQuery, uriForElementInRelease, storeIsOpen: !meaningStoreOpened.error, xLog }, done);
	};

	const withRangesWhenMeaning = ({ httpStatus, body }, done) => {
		if (httpStatus !== 200 || !body || body.kind !== MEANING_KIND || meaningStoreOpened.error) {
			done({ httpStatus, body });
			return;
		}
		meaningRangeListFieldsFor({ withReadSession: neo4jDb ? neo4jDb.withReadSession : null, runCypher: runCypherQuery, uriForElementFor, meaningBody: body, xLog }, (rangeFields) => done({ httpStatus, body: withMeaningRangeList(body, rangeFields) }));
	};

	// humanPageFacts: what humanPageFactsWhenPageFor read, or null for an answer that is no human page (every refusal this module makes)
	const textAnswerFor = ({ edcRequestPath, answerFormat, httpStatus, answerBody, humanPageFacts, extraHeaderByName = {} }) => ({
		httpStatus,
		contentType: CONTENT_TYPE_BY_FORMAT[answerFormat],
		extraHeaderByName,
		bodyText: answerTextFor({
			answerFormat,
			httpStatus,
			answerBody,
			edcIri: addressAdapter.refusalText ? edcRequestPath : addressAdapter.edcIriFor(edcRequestPath),
			publicPathPrefix: addressAdapter.publicPathPrefix,
			baseIri: addressAdapter.baseIri,
			requestPath: edcRequestPath,
			humanPageFacts,
		}),
	});

	// one answer per route (DATA, no branch); each calls done(answer)
	const ANSWER_BY_ROUTE_NAME = Object.freeze({
		ontologyAddress: ({ edcRequestPath, answerFormat, overrideFormat, route }, done) => {
			// a refusal has no Turtle form: it is said in JSON
			const textAnswerFormat = CONTENT_TYPE_BY_FORMAT[answerFormat] === undefined ? REFUSAL_FORMAT : answerFormat;
			const { ontologyLibrary } = addressAdapter;
			if (ontologyLibrary.refusalText !== undefined) {
				done(textAnswerFor({ edcRequestPath, answerFormat: textAnswerFormat, humanPageFacts: null, httpStatus: 503, answerBody: { kind: route.kind, error: ontologyLibrary.refusalText } }));
				return;
			}
			addressAdapter.resolveInProcess(edcRequestPath, ({ httpStatus, body }) => {
				const delivery = httpStatus === 200 ? ontologyDeliveryFor({ answerFormat, overrideFormat, partByName: route.partByName, answerBody: body, publicPathPrefix: addressAdapter.publicPathPrefix, ontologyLibrary }) : undefined;
				done(delivery === undefined ? textAnswerFor({ edcRequestPath, answerFormat: textAnswerFormat, humanPageFacts: null, httpStatus, answerBody: body }) : delivery);
			});
		},
		inProcess: ({ edcRequestPath, answerFormat, humanPageFacts }, done) =>
			addressAdapter.resolveInProcess(edcRequestPath, (resolved) => withRangesWhenMeaning(resolved, ({ httpStatus, body }) => done(textAnswerFor({ edcRequestPath, answerFormat, httpStatus, answerBody: body, humanPageFacts })))),
		overCap: ({ edcRequestPath, answerFormat, route }, done) =>
			done(textAnswerFor({
				edcRequestPath,
				answerFormat,
				humanPageFacts: null,
				httpStatus: 413,
				answerBody: { kind: route.kind, blockIdentity: route.blockIdentity, byteSize: route.byteSize, wholeBlockMaxBytes: addressAdapter.wholeBlockMaxBytes, contact: sizeRefusalContact.contact, error: `${route.kind} ${route.blockIdentity} is ${route.byteSize} bytes, over this instance's cap of ${addressAdapter.directBlockMaxBytes}; it is not served here. ${sizeRefusalContact.sentence}` },
			})),
		directBlock: ({ edcRequestPath, answerFormat, whenClientGone, route }, done) => {
			if (wholeBlockRunner.isBusy()) {
				done(textAnswerFor({ edcRequestPath, answerFormat, humanPageFacts: null, httpStatus: 503, extraHeaderByName: { 'Retry-After': String(WHOLE_BLOCK_BUSY_RETRY_SECONDS) }, answerBody: { kind: route.kind, error: `another long read is running; this instance runs one at a time. Retry after ${WHOLE_BLOCK_BUSY_RETRY_SECONDS} seconds` } }));
				return;
			}
			const { uriContractFilePath, publicPathPrefix, directBlockSqliteCommandPath } = addressAdapter;
			wholeBlockRunner.runOneChild({ childPlanName: 'directBlock', whenClientGone, childInput: { uriContractFilePath, sqliteCommandPath: directBlockSqliteCommandPath, kind: route.kind, blockIdentity: route.blockIdentity, answerFormat, publicPathPrefix } }, (childFault, childAnswer) => {
				if (childFault) {
					xLog.error(childFault.errorText);
					done(textAnswerFor({ edcRequestPath, answerFormat, humanPageFacts: null, httpStatus: childFault.httpStatus, answerBody: { kind: route.kind, error: childFault.errorText } }));
					return;
				}
				if (childAnswer.httpStatus !== 200) {
					done({ httpStatus: childAnswer.httpStatus, contentType: CONTENT_TYPE_BY_FORMAT[answerFormat], extraHeaderByName: {}, deliverTo: childAnswer.deliverTo });
					return;
				}
				done({ httpStatus: 200, contentType: DIRECT_BLOCK_CONTENT_TYPE, extraHeaderByName: { 'Content-Length': String(route.byteSize), 'X-Edc-Expected-Sha256': route.blockIdentity, 'X-Edc-Verification': DIRECT_BLOCK_VERIFICATION_TEXT }, deliverTo: childAnswer.deliverTo });
			});
		},
		wholeBlockChild: ({ edcRequestPath, answerFormat, whenClientGone, route, humanPageFacts }, done) => {
			if (wholeBlockRunner.isBusy()) {
				done(textAnswerFor({ edcRequestPath, answerFormat, humanPageFacts: null, httpStatus: 503, extraHeaderByName: { 'Retry-After': String(WHOLE_BLOCK_BUSY_RETRY_SECONDS) }, answerBody: { kind: route.kind, error: `another long read is running; this instance runs one at a time. Retry in ${WHOLE_BLOCK_BUSY_RETRY_SECONDS} seconds` } }));
				return;
			}
			const { uriContractFilePath, publicPathPrefix } = addressAdapter;
			wholeBlockRunner.runOneChild({ childPlanName: 'wholeBlock', whenClientGone, childInput: { uriContractFilePath, uriOrPath: edcRequestPath, answerFormat, publicPathPrefix, humanPageFacts } }, (childFault, childAnswer) => {
				if (childFault) {
					xLog.error(childFault.errorText);
					done(textAnswerFor({ edcRequestPath, answerFormat, humanPageFacts: null, httpStatus: childFault.httpStatus, answerBody: { kind: route.kind, error: childFault.errorText } }));
					return;
				}
				done({ httpStatus: childAnswer.httpStatus, contentType: CONTENT_TYPE_BY_FORMAT[answerFormat], extraHeaderByName: {}, deliverTo: childAnswer.deliverTo });
			});
		},
	});

	// ================================================================================
	// SERVICE FUNCTION

	const serviceFunction = ({ edcRequestPath, answerFormat, overrideFormat, whenClientGone }, callback) => {
		const taskList = new taskListPlus();

		// the store is not open: the same cause the startup log gave
		taskList.push((args, next) => {
			if (addressAdapter.refusalText) {
				next('skipRestOfPipe', { ...args, resolverAnswer: textAnswerFor({ edcRequestPath, answerFormat, humanPageFacts: null, httpStatus: 503, answerBody: { error: addressAdapter.refusalText } }) });
				return;
			}
			next('', args);
		});

		taskList.push((args, next) => next('', { ...args, route: addressAdapter.routeFor(edcRequestPath) }));

		taskList.push((args, next) => humanPageFactsWhenPageFor({ edcRequestPath, answerFormat }, (humanPageFacts) => next('', { ...args, humanPageFacts })));

		taskList.push((args, next) => {
			ANSWER_BY_ROUTE_NAME[args.route.routeName]({ edcRequestPath, answerFormat, overrideFormat, whenClientGone, route: args.route, humanPageFacts: args.humanPageFacts }, (resolverAnswer) => next('', { ...args, resolverAnswer }));
		});

		pipeRunner(taskList.getList(), {}, (pipeError, args) => {
			if (pipeError && pipeError !== 'skipRestOfPipe') {
				callback(`${moduleName}: ${pipeError}`);
				return;
			}
			callback('', args.resolverAnswer);
		});
	};

	// with the resolver closed, or an address of no kind, the answer is a refusal in the forms every address has
	const answerFormsFunction = ({ edcRequestPath }, callback) => {
		if (addressAdapter.refusalText) {
			callback('', PLAIN_ANSWER_FORMS);
			return;
		}
		callback('', answerFormsFor(addressAdapter.edcUri.parse(addressAdapter.edcIriFor(edcRequestPath)).kind));
	};

	// ================================================================================
	// REGISTRATION

	dotD.library.add(moduleName, serviceFunction);
	dotD.library.add(ANSWER_FORMS_NAME, answerFormsFunction);
	return {};
};

//END OF moduleFunction() ============================================================

module.exports = moduleFunction;
