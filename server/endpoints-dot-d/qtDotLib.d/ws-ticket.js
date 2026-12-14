#!/usr/bin/env node
'use strict';
// @concept: [[WebSocketGraphTool]]
// ws-ticket.js — POST /api/wsTicket: a logged-in page asks for a single-use ticket just before it opens its askMilo
// WebSocket (BRIEF-askMiloSocketAuth-121326). This request carries the login token, so the ticket is bound to the user
// and role the token names; the socket presents the ticket (lib/ws-ticket-store.js, lib/ws-connection-gate.js).
// Answers [{ ticketText, expiresAtIso }]. No database: the tickets live in the API process's memory.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const qt = require('qtools-functional-library');
const { pipeRunner, taskListPlus, mergeArgs, forwardArgs } = new require(
	'qtools-asynchronous-pipe-plus',
)();

//START OF moduleFunction() ============================================================

const moduleFunction = function ({
	dotD: endpointsDotD,
	passThroughParameters,
}) {
	// ================================================================================
	// INITIALIZATION

	const { xLog } = process.global;

	const {
		expressApp,
		accessTokenHeaderTools,
		wsTicketStore,
		routingPrefix,
	} = passThroughParameters;

	if (!wsTicketStore) {
		throw new Error(`[${moduleName}] wsTicketStore was not passed through (startApiServer.js makes it)`);
	}

	// ================================================================================
	// SERVICE FUNCTION

	const serviceFunction = (permissionValidator) => (xReq, xRes, next) => {
		const taskList = new taskListPlus();

		// --------------------------------------------------------------------------------
		// PERMISSION VALIDATION

		taskList.push((args, next) =>
			args.permissionValidator(
				xReq.appValueGetter('authclaims'),
				forwardArgs({ next, args }),
			),
		);

		// --------------------------------------------------------------------------------
		// ISSUE THE TICKET

		taskList.push((args, next) => {
			const authClaims = xReq.appValueGetter('authclaims');
			const userRefId = authClaims.qtGetSurePath('user.refId', '');
			const userRoleName = authClaims.qtGetSurePath('user.role', '');
			const issuedTicket = wsTicketStore.issueTicket({ userRefId, userRoleName });
			if (issuedTicket.refusalText) {
				next(issuedTicket.refusalText, args);
				return;
			}
			next('', { ...args, result: { ticketText: issuedTicket.ticketText, expiresAtIso: new Date(issuedTicket.expiresAtMilliseconds).toISOString() } });
		});

		// --------------------------------------------------------------------------------
		// INIT AND EXECUTE THE PIPELINE

		const initialData = { permissionValidator };
		pipeRunner(taskList.getList(), initialData, (err, args) => {
			if (err) {
				xLog.error(`[${moduleName}] ticket refused: ${err}`);
				xRes.status(401).send(`${err.toString()}`);
				return;
			}
			xRes.send([args.result]);
		});
	};

	// ================================================================================
	// Do the constructing

	const thisEndpointName = 'wsTicket';
	const routePath = `${routingPrefix}${thisEndpointName}`;

	// any logged-in role may ask; whether the role may then use a given socket is the socket's gate's decision
	const permissionValidator = accessTokenHeaderTools.getValidator([
		'user',
		'client',
		'admin',
		'super',
	]);

	expressApp.post(routePath, serviceFunction(permissionValidator));
	endpointsDotD.logList.push(routePath);

	return {};
};

//END OF moduleFunction() ============================================================

module.exports = moduleFunction;
