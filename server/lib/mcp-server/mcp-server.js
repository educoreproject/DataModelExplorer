#!/usr/bin/env node
'use strict';
// @concept: [[ModelContextProtocol]]
// @concept: [[StreamableHTTP]]
// @concept: [[DualInterfaceArchitecture]]
// @concept: [[SecurityFirstPattern]]

// ============================================================================
// mcp-server.js — MCP Server for AI agent access to the EDUcore knowledge graph
//
// Exposes getSchema and cypherQuery via Streamable HTTP transport, both delegating to the
// shared dme-cypher-query access point, and one standards_<operation> tool per row of the
// standards query registry (standardsQueryTools.js), each delegating to the standards-query
// access point.
// Mounted on the existing Express app alongside REST endpoints and WebSocket.
//
// ACCESS (dmeMcpOAuth Phase 3.1): the mount is guarded by a COMPOSED gate —
// a request is allowed if EITHER of two independent paths admits it:
//   1. the SEC-2 loopback-secret path (x-dme-internal-secret + loopback origin
//      + no forwarding header) — local .mcp.json clients, unchanged; or
//   2. a valid OAuth bearer token (oauth-bearer-gate.js): the audience-bound
//      RS256 verifier PLUS per-request revocation checks (user.disabled,
//      iat >= max(user, grant).accessRevokedAfter, AccessToken/Grant rows
//      still present in the store).
// A request failing both paths gets 401 with
// WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource".
//
// IDENTITY THREADING (Phase 3.2): the admitting path attaches xReq.mcpAuth;
// each MCP session keeps a live auth-context holder (updated on every gated
// request), and every tool invocation writes an `mcp_tool_call` audit event
// (user, client, tool — never query payloads or secrets).
//
// SESSIONS (standardsQueryService P2): a session lives in this process's memory, so each account
// may hold sessionCapPerSub of them and an unused one goes after sessionIdleTtlSeconds
// (mcpSessionKeeper.js). Neither has a default: an instance whose [mcp-server] lacks them refuses
// every new session by name. A client whose session has gone gets the 404 below and starts again.
// ============================================================================

const { randomUUID } = require('node:crypto');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { isInitializeRequest } = require('@modelcontextprotocol/sdk/types.js');
const z = require('zod');
const standardsQueryRegistry = require('../standards-query/standardsQueryOperations.json');
const dmeProvider = require('../../../cli/lib.d/data-model-explorer/provider.json');
const { toolFactsFromRegistry, registerStandardsQueryTools } = require('./standardsQueryTools');
const { createMcpSessionKeeper } = require('./mcpSessionKeeper');

const POSITIVE_INTEGER_PATTERN = /^[1-9][0-9]*$/;
const SESSION_LIMIT_NAME_LIST = Object.freeze(['sessionCapPerSub', 'sessionIdleTtlSeconds']);
const MILLISECONDS_PER_SECOND = 1000;
const SWEEP_MILLISECONDS_MAX = 60000;

const moduleFunction = ({ expressApp, accessPointsDotD }) => {
	const { xLog, getConfig } = process.global;

	const mcpConfig = getConfig('mcp-server') || {};

	if (!mcpConfig.enabled || mcpConfig.enabled === 'false') {
		xLog.status('MCP server: disabled by configuration');
		return;
	}

	const mcpPath = mcpConfig.mcpPath || '/mcp';

	const { toolSpecList, instructionLineList } = toolFactsFromRegistry({ registry: standardsQueryRegistry, providerToolList: dmeProvider.tools });

	// oauth-server.js mounts AFTER this module and stashes its exports on the
	// app; read LAZILY per request so mount order never matters.
	const getOauthContext = () => expressApp.get && expressApp.get('oauthServer');

	// ================================================================================
	// TOOL-CALL AUDIT (Phase 3.2)
	//
	// One row per tool invocation: WHO (sub/username), WHAT client, WHICH tool.
	// NEVER the query text, params, or results — those may carry user data.
	// When the AS (and its audit writer) is absent, the event still lands in the
	// server log via xLog so loopback-only deployments keep a trace.

	const logToolCall = (toolName, mcpAuth) => {
		const auth = mcpAuth || { mode: 'unknown', sub: '', username: '', clientId: '' };
		const oauthContext = getOauthContext();
		if (oauthContext && oauthContext.audit) {
			oauthContext.audit.write({
				event: 'mcp_tool_call',
				sub: auth.sub || '',
				username: auth.username || '',
				clientId: auth.clientId || '',
				detail: { tool: toolName, mode: auth.mode },
			});
			return;
		}
		xLog.status(`MCP tool call: ${toolName} (${auth.mode}:${auth.username || 'anonymous'})`);
	};

	// ================================================================================
	// MCP SERVER FACTORY
	//
	// Creates a new McpServer instance with tool registrations.
	// Called once per session (each connecting client gets its own server instance).
	// getAuth() returns the session's CURRENT auth context (refreshed per request).

	const createMcpServer = (getAuth) => {
		const server = new McpServer(
			{
				name: 'educore-standards',
				version: '1.0.0',
			},
			{
				capabilities: {},
				instructions: [
					'You are connected to the EDUcore Education Standards Knowledge Graph.',
					'It contains structured representations of education data standards,',
					'anchored on one or more HUB standards (each a :HubDefinition; getSchema',
					'names them and their versions): elements map to hub tuples',
					'(:HubReference cards, each carrying its hub in hubName) through four',
					'match edges, one per SKOS relation (EXACT_MATCH, CLOSE_MATCH,',
					'BROAD_MATCH, NARROW_MATCH). Every match edge carries its own',
					'confidence and source (mappingConfidence, mappingKind, mappingSource);',
					'where the authority lies is matchBasis, never the edge type - never',
					'present a derived edge as authoritative fact. Hubs are peers: two',
					'elements correspond only through ONE card, never across hubs, so name',
					'the hub of every mapping you report.',
					'',
					'Which standards are loaded varies by build: call getSchema for the',
					'current inventory and the full graph structure (node labels,',
					'relationships, match-edge properties, example queries).',
					'',
					'Use cypherQuery to execute read-only Cypher queries against the graph.',
					'Always use parameterized queries ($param syntax) when filtering by',
					'user-provided values.',
					'',
					// ⟪EDUcoreDmeOntology finish, S2 (a); descriptive wording 2026-12-13⟫ says what a judgment is before pointing at getSchema, so a
					// client that reads no further still knows that an edge count overstates what was decided
					"EDUcore relates standards through hubs. A hub standard supplies shared ideas",
					"(meanings; HubReference nodes), and a judge decides how one element of a",
					"standard relates to one meaning (judgeIdentity names the judge; mappingKind",
					"says whether a judge inferred the claim or a publisher authored it). That",
					"decision is a judgment. One judgment is often written on many edges, so an",
					"edge count overstates what was decided. getSchema's section 'Reading this",
					"graph' says what may be trusted and how to count; read it before you report",
					"a mapping count or an equivalence. The graph may also hold EDUcore's own",
					"ontology: the written definition of this model, its terms and its rules, and",
					"not education data. When it does, getSchema says so and how to query it.",
					'',
					...instructionLineList,
				].join('\n'),
			},
		);

		// --- Tool: getSchema ---
		server.registerTool(
			'getSchema',
			{
				description:
					'Returns the knowledge graph schema: node labels, relationships, properties, and example Cypher queries.',
				inputSchema: {},
			},
			async () => {
				logToolCall('getSchema', getAuth());
				const result = await new Promise((resolve, reject) => {
					accessPointsDotD['dme-cypher-query'](
						{ action: 'schema' },
						(err, result) => {
							if (err) {
								reject(err);
								return;
							}
							resolve(result);
						},
					);
				});

				const schemaText =
					result && result[0] && result[0].schema
						? result[0].schema
						: JSON.stringify(result, null, 2);

				return {
					content: [{ type: 'text', text: schemaText }],
				};
			},
		);

		// --- Tool: cypherQuery ---
		server.registerTool(
			'cypherQuery',
			{
				description:
					'Execute a read-only Cypher query against the education standards knowledge graph. Returns results as JSON.',
				inputSchema: {
					query: z.string().describe('A Cypher query string'),
					params: z
						.record(z.string(), z.any())
						.optional()
						.describe(
							'Named parameters for the query (e.g., { nodeId: "001234" })',
						),
				},
			},
			async ({ query, params }) => {
				logToolCall('cypherQuery', getAuth());
				const queryData = {
					action: 'query',
					query,
					params: params || {},
				};

				const result = await new Promise((resolve, reject) => {
					accessPointsDotD['dme-cypher-query'](
						queryData,
						(err, result) => {
							if (err) {
								reject(err);
								return;
							}
							resolve(result);
						},
					);
				}).catch((err) => {
					return { _error: err.toString ? err.toString() : String(err) };
				});

				if (result && result._error) {
					return {
						content: [{ type: 'text', text: result._error }],
						isError: true,
					};
				}

				return {
					content: [
						{ type: 'text', text: JSON.stringify(result, null, 2) },
					],
				};
			},
		);

		registerStandardsQueryTools({ server, toolSpecList, getAuth, accessPointsDotD, logToolCall, xLog });

		return server;
	};

	// ================================================================================
	// TRANSPORT SESSION MANAGEMENT
	//
	// authContexts[sessionId] is a HOLDER ({ current }) so the closure handed to
	// createMcpServer always reads the latest gated request's identity — a
	// session's later requests re-authenticate at the gate and refresh it.

	const transports = {};
	const authContexts = {};

	const closeSessionByRefId = (sessionRefId) => {
		if (transports[sessionRefId]) {
			transports[sessionRefId].close().catch((closeError) => xLog.error(`MCP session ${sessionRefId} would not close: ${closeError}`));
		}
	};

	const absentSessionLimitNameList = SESSION_LIMIT_NAME_LIST.filter((limitName) => !POSITIVE_INTEGER_PATTERN.test(String(mcpConfig[limitName])));
	const sessionKeeper = absentSessionLimitNameList.length > 0 ? null : createMcpSessionKeeper({
		sessionCapPerSub: Number(mcpConfig.sessionCapPerSub),
		sessionIdleTtlMilliseconds: Number(mcpConfig.sessionIdleTtlSeconds) * MILLISECONDS_PER_SECOND,
		nowMs: Date.now,
		closeSessionByRefId,
	});
	if (sessionKeeper) {
		setInterval(sessionKeeper.sweepIdleSessions, Math.min(SWEEP_MILLISECONDS_MAX, Math.ceil(Number(mcpConfig.sessionIdleTtlSeconds) * MILLISECONDS_PER_SECOND / 2))).unref();
	} else {
		xLog.error(`MCP server: [mcp-server] must give positive integers ${SESSION_LIMIT_NAME_LIST.join(', ')}; absent or bad: ${absentSessionLimitNameList.join(', ')}. Every new session is refused by name.`);
	}

	const refuseNewSession = (req, res, { httpStatus, refusalName, reason, retryAfterSeconds }) => {
		if (retryAfterSeconds) {
			res.set('Retry-After', String(retryAfterSeconds));
		}
		res.status(httpStatus).json({
			jsonrpc: '2.0',
			error: { code: -32000, message: `${refusalName}: ${reason}`, data: { refusalName, reason, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) } },
			id: req.body.id === undefined ? null : req.body.id,
		});
	};

	const refreshSessionAuth = (sessionId, mcpAuth) => {
		if (sessionId && authContexts[sessionId] && mcpAuth) {
			authContexts[sessionId].current = mcpAuth;
			sessionKeeper.touchSession(sessionId);
		}
	};

	// --- POST handler ---
	const mcpPostHandler = async (req, res) => {
		const sessionId = req.headers['mcp-session-id'];

		let transport;

		if (sessionId && transports[sessionId]) {
			refreshSessionAuth(sessionId, req.mcpAuth);
			transport = transports[sessionId];
		} else if (!sessionId && isInitializeRequest(req.body)) {
			if (!sessionKeeper) {
				refuseNewSession(req, res, { httpStatus: 503, refusalName: 'sessionLimitsNotConfigured', reason: `this instance's [mcp-server] must give ${absentSessionLimitNameList.join(', ')}` });
				return;
			}
			const sessionReservation = sessionKeeper.reserveSession(req.mcpAuth.sub);
			if (!sessionReservation.isAdmitted) {
				xLog.status(`MCP session refused: ${req.mcpAuth.username} holds ${mcpConfig.sessionCapPerSub}`);
				refuseNewSession(req, res, {
					httpStatus: 429,
					refusalName: 'sessionCapReached',
					reason: `this account holds ${mcpConfig.sessionCapPerSub} open sessions, the most one account may hold; one that is not used goes after ${mcpConfig.sessionIdleTtlSeconds} seconds`,
					retryAfterSeconds: sessionReservation.retryAfterSeconds,
				});
				return;
			}
			const authHolder = { current: req.mcpAuth };
			transport = new StreamableHTTPServerTransport({
				sessionIdGenerator: () => randomUUID(),
				onsessioninitialized: (sid) => {
					transports[sid] = transport;
					authContexts[sid] = authHolder;
					sessionReservation.sessionOpened(sid);
				},
			});

			transport.onclose = () => {
				const sid = transport.sessionId;
				if (sid && transports[sid]) {
					delete transports[sid];
					delete authContexts[sid];
					sessionKeeper.sessionClosed(sid);
				}
			};

			const server = createMcpServer(() => authHolder.current);
			await server.connect(transport);
			await transport.handleRequest(req, res, req.body).finally(sessionReservation.release);
			return;
		} else if (sessionId) {
			// Unknown session (sessions live in memory, so every restart drops
			// them). The MCP spec requires 404 here; a client that gets 404
			// starts a new session itself, where a 400 just surfaces as an error.
			res.status(404).json({
				jsonrpc: '2.0',
				error: {
					code: -32001,
					message: 'Session not found',
				},
				id: null,
			});
			return;
		} else {
			res.status(400).json({
				jsonrpc: '2.0',
				error: {
					code: -32000,
					message: 'Bad Request: No valid session ID provided',
				},
				id: null,
			});
			return;
		}

		await transport.handleRequest(req, res, req.body);
	};

	// --- GET handler (SSE streams) ---
	const mcpGetHandler = async (req, res) => {
		const sessionId = req.headers['mcp-session-id'];
		if (!sessionId) {
			res.status(400).send('Missing session ID');
			return;
		}
		if (!transports[sessionId]) {
			res.status(404).send('Session not found');
			return;
		}
		refreshSessionAuth(sessionId, req.mcpAuth);
		await transports[sessionId].handleRequest(req, res);
	};

	// --- DELETE handler (session termination) ---
	const mcpDeleteHandler = async (req, res) => {
		const sessionId = req.headers['mcp-session-id'];
		if (!sessionId) {
			res.status(400).send('Missing session ID');
			return;
		}
		if (!transports[sessionId]) {
			res.status(404).send('Session not found');
			return;
		}
		refreshSessionAuth(sessionId, req.mcpAuth);
		await transports[sessionId].handleRequest(req, res);
	};

	// ================================================================================
	// COMPOSED GATE (SEC-2 loopback + Phase-3 OAuth bearer)
	//
	// Path 1 — SEC-2 (2026-07-13, DME/Slack plan v3 task 1.9, DAWN_RIVER ruling):
	// x-dme-internal-secret header + loopback origin + no forwarding header
	// (dme-internal-auth.js). Local MCP clients (.mcp.json →
	// http://localhost:<apiPort>/mcp) add the header; anything arriving through
	// nginx carries forwarding headers and falls through to path 2.
	//
	// Path 2 — OAuth bearer (dmeMcpOAuth Phase 3.1, oauth-bearer-gate.js):
	// audience-bound RS256 verify + per-request revocation checks. Fails closed
	// when the Authorization Server is not mounted.

	const { resolveInternalAuth } = require('../dme-internal-auth');
	const makeBearerGate = require('../oauth-bearer-gate');
	const { checkBearer, rejectWith } = makeBearerGate({ getOauthContext });

	const composedGate = (handler) => (req, res) => {
		const { internalAuthSecret } =
			getConfig('dmeUserGraphInternalAuth') || {};
		const authDecision = resolveInternalAuth({
			xReq: req,
			configuredSecret: internalAuthSecret,
		});
		if (authDecision.internal) {
			req.mcpAuth = {
				mode: 'loopback',
				sub: '',
				username: 'loopback-internal',
				role: 'internal',
				clientId: '',
			};
			handler(req, res);
			return;
		}

		checkBearer(req, (rejectReason, { mcpAuth } = {}) => {
			if (rejectReason || !mcpAuth) {
				xLog.error(`MCP gate reject (loopback: ${authDecision.reason}; bearer: ${rejectReason})`);
				const oauthContext = getOauthContext();
				if (oauthContext && oauthContext.audit) {
					oauthContext.audit.write({
						event: 'mcp_auth_rejected',
						ip: req.ip || '',
						detail: { reason: String(rejectReason || 'no bearer verdict') },
					});
				}
				rejectWith(res);
				return;
			}
			req.mcpAuth = mcpAuth;
			handler(req, res);
		});
	};

	// ================================================================================
	// MOUNT ON EXPRESS

	expressApp.post(mcpPath, composedGate(mcpPostHandler));
	expressApp.get(mcpPath, composedGate(mcpGetHandler));
	expressApp.delete(mcpPath, composedGate(mcpDeleteHandler));

	xLog.status(`MCP server: mounted at ${mcpPath} (Streamable HTTP; loopback OR OAuth bearer)`);
};

module.exports = moduleFunction;
