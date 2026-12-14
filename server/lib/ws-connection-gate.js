'use strict';
// ws-connection-gate.js — every WebSocket upgrade on the API server passes here (BRIEF-askMiloSocketAuth-121326).
//
// HTTP auth middleware never sees an upgrade, so until 2026-12-13 /ws/explorer opened for anyone and ran askMilo on the
// server's Anthropic key. Now each socket path has an admission rule, and an upgrade it does not admit never reaches a
// WebSocketServer:
//   /ws/explorer           a ticket from POST /api/wsTicket (lib/ws-ticket-store.js), for a role [explorerToolsByRole] names
//   the service door path  the service key (lib/ws-service-door.js); its path is an instance setting, not in this code
//   anything else          closed, as before
// An admitted connection is handed on with its connectionIdentity { doorName, userRefId, userRoleName, clientAddressText,
// promptAdmission }, so the socket's handler decides from the server's own record of who it is, never from the browser.
//
//   wsConnectionGateOf({ wsTicketStore, wsServiceDoor, explorerWebSocketServer, explorerRoleNameList, gateSettings })
//     -> { routeUpgrade(request, socket, head) }

const { clientAddressOf } = require('./ws-service-door');

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const TICKET_DOOR_NAME = 'ticket';
const httpStatusTextByCode = { 401: 'Unauthorized', 403: 'Forbidden' };

// a logged-in page's prompts are limited as they were before tickets: this gate adds who, not how much
const unlimitedPromptAdmission = Object.freeze({
	admitPrompt: () => ({ refusalText: '' }),
	recordPromptEnd: () => {},
});

const refuseWithStatus = (socket, httpStatusCode, refusalText) => {
	const bodyText = `${refusalText}\n`;
	socket.write(`HTTP/1.1 ${httpStatusCode} ${httpStatusTextByCode[httpStatusCode]}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(bodyText)}\r\n\r\n${bodyText}`);
	socket.destroy();
};

const wsConnectionGateOf = ({ wsTicketStore, wsServiceDoor, explorerWebSocketServer, explorerRoleNameList, gateSettings }) => {
	const { xLog } = process.global;
	const { ticketQueryParameterName, explorerWebSocketPath } = gateSettings;

	const ticketAdmissionOf = (request, requestUrl) => {
		const clientAddressText = clientAddressOf(request);
		const redemption = wsTicketStore.redeemTicket(requestUrl.searchParams.get(ticketQueryParameterName));
		if (redemption.refusalText) {
			return { refusalText: redemption.refusalText, httpStatusCode: 401, clientAddressText };
		}
		const { userRefId, userRoleName } = redemption.ticketClaims;
		if (!explorerRoleNameList.includes(userRoleName)) {
			return { refusalText: `role ${JSON.stringify(userRoleName)} may not use the explorer's askMilo`, httpStatusCode: 403, clientAddressText };
		}
		return { connectionIdentity: { doorName: TICKET_DOOR_NAME, userRefId, userRoleName, clientAddressText, promptAdmission: unlimitedPromptAdmission } };
	};

	// the registry: path -> { admissionOf, webSocketServer, isRefusalAnswered }. The service door's refusal is NOT
	// answered (the socket is just closed, as for a path that does not exist), so a prober cannot tell it is a door.
	const socketRouteByPath = {
		[explorerWebSocketPath]: { admissionOf: ticketAdmissionOf, webSocketServer: explorerWebSocketServer, isRefusalAnswered: true },
	};
	if (wsServiceDoor.isOpen) {
		socketRouteByPath[wsServiceDoor.webSocketPath] = { admissionOf: (request) => wsServiceDoor.connectionAdmissionOf(request), webSocketServer: explorerWebSocketServer, isRefusalAnswered: false };
	} else {
		xLog.status(`[${moduleName}] ${wsServiceDoor.closedReasonText}`);
	}

	const routeUpgrade = (request, socket, head) => {
		const requestUrl = new URL(request.url, 'http://upgrade.invalid');
		const socketRoute = socketRouteByPath[requestUrl.pathname];
		if (!socketRoute) {
			socket.destroy();
			return;
		}
		const admission = socketRoute.admissionOf(request, requestUrl);
		if (!admission.connectionIdentity) {
			// the path only, never the query: a ticket is spent, but it is still nobody's business
			xLog.error(`[${moduleName}] UPGRADE REFUSED ${requestUrl.pathname} from ${admission.clientAddressText}: ${admission.refusalText}`);
			if (socketRoute.isRefusalAnswered) {
				refuseWithStatus(socket, admission.httpStatusCode, admission.refusalText);
			} else {
				socket.destroy();
			}
			return;
		}
		const { connectionIdentity } = admission;
		xLog.status(`[${moduleName}] UPGRADE admitted ${connectionIdentity.doorName} user=${connectionIdentity.userRefId} role=${connectionIdentity.userRoleName} from ${connectionIdentity.clientAddressText}`);
		socketRoute.webSocketServer.handleUpgrade(request, socket, head, (ws) => {
			socketRoute.webSocketServer.emit('connection', ws, request, connectionIdentity);
		});
	};

	return { routeUpgrade };
};

module.exports = { wsConnectionGateOf };
