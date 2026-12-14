'use strict';
// ws-ticket-store.js — the short-lived, single-use tickets that open a browser's WebSocket (BRIEF-askMiloSocketAuth-121326).
//
// An HTTP request cannot carry its Authorization header into a browser WebSocket, and a login token in the socket URL
// would sit in proxy logs for its whole life. So the logged-in page asks POST /api/wsTicket for a ticket (that request
// IS authenticated), and presents the ticket in the socket URL within ticketLifetimeSeconds. A ticket opens one
// connection only: redeeming it removes it, whether or not it was still good, so a ticket read from a log is worthless.
//
//   wsTicketStoreOf({ ticketLifetimeSeconds, pruneAtTicketCount }) -> { issueTicket, redeemTicket, liveTicketCount }
//   issueTicket({ userRefId, userRoleName }, nowMilliseconds) -> { ticketText, expiresAtMilliseconds } or { refusalText }
//   redeemTicket(ticketText, nowMilliseconds) -> { ticketClaims: { userRefId, userRoleName } } or { refusalText }
//
// In memory, in this one API process: a restart forgets every ticket, which costs a page one reconnect.

const crypto = require('crypto');

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const MILLISECONDS_PER_SECOND = 1000;
const TICKET_BYTE_COUNT = 32;

const wsTicketStoreOf = ({ ticketLifetimeSeconds, pruneAtTicketCount }) => {
	if (!Number.isInteger(ticketLifetimeSeconds) || ticketLifetimeSeconds < 1 || !Number.isInteger(pruneAtTicketCount) || pruneAtTicketCount < 1) {
		throw new Error(`[${moduleName}] ticketLifetimeSeconds and pruneAtTicketCount must be positive whole numbers, got ${JSON.stringify({ ticketLifetimeSeconds, pruneAtTicketCount })}`);
	}
	const ticketLifetimeMilliseconds = ticketLifetimeSeconds * MILLISECONDS_PER_SECOND;
	const ticketClaimsByTicketText = new Map();

	const pruneExpired = (nowMilliseconds) =>
		[...ticketClaimsByTicketText.keys()].forEach((ticketText) => {
			if (ticketClaimsByTicketText.get(ticketText).expiresAtMilliseconds <= nowMilliseconds) {
				ticketClaimsByTicketText.delete(ticketText);
			}
		});

	const issueTicket = ({ userRefId, userRoleName }, nowMilliseconds = Date.now()) => {
		if (!userRefId || typeof userRefId !== 'string') {
			return { refusalText: 'a ticket needs the userRefId of a logged-in user' };
		}
		if (!userRoleName || typeof userRoleName !== 'string' || userRoleName === 'public') {
			return { refusalText: `a ticket needs a logged-in role, got ${JSON.stringify(userRoleName)}` };
		}
		if (ticketClaimsByTicketText.size >= pruneAtTicketCount) {
			pruneExpired(nowMilliseconds);
		}
		const ticketText = crypto.randomBytes(TICKET_BYTE_COUNT).toString('base64url');
		const expiresAtMilliseconds = nowMilliseconds + ticketLifetimeMilliseconds;
		ticketClaimsByTicketText.set(ticketText, { userRefId, userRoleName, expiresAtMilliseconds });
		return { ticketText, expiresAtMilliseconds };
	};

	const redeemTicket = (ticketText, nowMilliseconds = Date.now()) => {
		if (!ticketText || typeof ticketText !== 'string') {
			return { refusalText: 'no ticket' };
		}
		const storedClaims = ticketClaimsByTicketText.get(ticketText);
		if (!storedClaims) {
			return { refusalText: 'unknown or already used ticket' };
		}
		ticketClaimsByTicketText.delete(ticketText);
		if (storedClaims.expiresAtMilliseconds <= nowMilliseconds) {
			return { refusalText: 'expired ticket' };
		}
		return { ticketClaims: { userRefId: storedClaims.userRefId, userRoleName: storedClaims.userRoleName } };
	};

	const liveTicketCount = () => ticketClaimsByTicketText.size;

	return { issueTicket, redeemTicket, liveTicketCount };
};

module.exports = { wsTicketStoreOf };
