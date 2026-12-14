'use strict';
// ws-connection-gate.test.js — the askMilo WebSocket gate (BRIEF-askMiloSocketAuth-121326). Before 2026-12-13
// wss://<host>/ws/explorer opened for anyone and ran askMilo on the server's Anthropic key.
//
// REAL pieces: the user-account harness (real login endpoint, real token middleware, real sqlite users), the real
// POST /api/wsTicket endpoint, the real ticket store, service door, connection gate and lib/ws-graphinator.js. Only
// child_process.spawn is replaced by a recorder, so no askMilo runs and no money is spent.
//
//   G1  no ticket, a made-up ticket: refused 401, and askMilo is never started
//   G2  POST /api/wsTicket with no login is refused; with a login it answers a ticket
//   G3  a good ticket opens the socket, the prompt runs, and the role's withheld tools are suppressed server-side
//   G4  the same ticket a second time: refused 401
//   G5  an expired ticket: refused 401
//   G6  a ticket for a role [explorerToolsByRole] does not name: refused 403
//   G7  service door: no key, wrong key: closed without an answer (like a path that does not exist); right key: opens
//   G8  service door limits: concurrency, prompts per hour, daily spend from askMilo's Cost line
//   G9  service door: absent section = no door; faulty section = no door, by name; isServiceKeyRequired=false admits keyless
//   G10 a connection that did not come through the gate is closed by ws-graphinator itself
//   G11 an unknown /ws/ path is closed, as before
// Run: node server/test/ws-connection-gate.test.js

const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const { EventEmitter } = require('events');
const childProcess = require('child_process');

const serverPath = path.join(__dirname, '..');
const WebSocket = require(require.resolve('ws', { paths: [serverPath] }));
const { bootUserAccountServer, httpPost } = require('./lib/userAccountHarness');

const resultList = [];
const check = (label, passed, detail = '') => {
	resultList.push(passed);
	console.log(`  ${passed ? 'PASS' : 'FAIL'}: ${label}${passed || !detail ? '' : ` — ${detail}`}`);
};

// ---- the recorder: getDefaults answers at once with two tools; prompt runs are left for the test to drive
const OFFERED_TOOL_LIST = ['DataModelExplorer', 'SifSearch'];
const spawnList = [];
childProcess.spawn = () => {
	const fakeChild = new EventEmitter();
	fakeChild.pid = 999999;
	fakeChild.stdout = new EventEmitter();
	fakeChild.stderr = new EventEmitter();
	fakeChild.stdin = new EventEmitter();
	fakeChild.kill = () => {};
	let stdinText = '';
	fakeChild.stdin.write = (text) => {
		stdinText += text;
	};
	fakeChild.stdin.end = () => {
		fakeChild.askMiloInput = JSON.parse(stdinText);
		if (fakeChild.askMiloInput.switches.getDefaults) {
			setTimeout(() => {
				fakeChild.stdout.emit('data', Buffer.from(JSON.stringify({ availableTools: OFFERED_TOOL_LIST, availablePrompts: [] })));
				fakeChild.emit('close', 0);
			}, 10);
		}
	};
	spawnList.push(fakeChild);
	return fakeChild;
};
const isPromptRun = (child) => child.askMiloInput && !child.askMiloInput.switches.getDefaults;
const promptRunCount = () => spawnList.filter(isPromptRun).length;

const PASSWORD_TEXT = 'gate-test-password-1';
const seedUserList = [
	{ username: 'alice', password: PASSWORD_TEXT, first: 'Alice', last: 'Able', emailAdr: 'alice@example.org', phone: '', source: 'test', role: 'user', disabled: '' },
	{ username: 'clint', password: PASSWORD_TEXT, first: 'Clint', last: 'Client', emailAdr: 'clint@example.org', phone: '', source: 'test', role: 'client', disabled: '' },
];
const SERVICE_KEY_TEXT = 'sk'.repeat(24);
const SERVICE_DOOR_PATH = '/ws/testDoorPath';
const gateSettings = require('../lib/ws-connection-gate-settings.json');
const { wsTicketStoreOf } = require('../lib/ws-ticket-store');
const { wsServiceDoorOf } = require('../lib/ws-service-door');
const { wsConnectionGateOf } = require('../lib/ws-connection-gate');

const serviceDoorSettingsOf = (overrideByName = {}) => ({
	webSocketPath: SERVICE_DOOR_PATH,
	serviceDoorSecret: SERVICE_KEY_TEXT,
	isServiceKeyRequired: 'true',
	serviceRoleName: 'user',
	maxConcurrentPromptCount: '1',
	maxPromptCountPerHour: '3',
	maxDailySpendUsd: '1.00',
	...overrideByName,
});

// ---- one socket attempt: resolves to { statusCode, isOpen, receivedList, closeCode, ws }
const attemptSocket = ({ port, socketPath, headerByName = {}, keepOpen = false }, callback) => {
	const ws = new WebSocket(`ws://127.0.0.1:${port}${socketPath}`, { headers: headerByName });
	const outcome = { statusCode: null, bodyText: '', isOpen: false, receivedList: [], closeCode: null, errorText: '', ws };
	let isReported = false;
	const report = () => {
		if (isReported) return;
		isReported = true;
		callback(outcome);
	};
	ws.on('unexpected-response', (request, response) => {
		outcome.statusCode = response.statusCode;
		response.on('data', (chunk) => {
			outcome.bodyText += chunk.toString();
		});
		response.on('end', () => setTimeout(report, 20));
	});
	ws.on('open', () => {
		outcome.isOpen = true;
		if (!keepOpen) setTimeout(report, 200);
	});
	ws.on('message', (raw) => {
		const received = JSON.parse(raw.toString());
		outcome.receivedList.push(received);
		if (keepOpen && received.channel === 'config') report();
	});
	ws.on('close', (closeCode) => {
		outcome.closeCode = closeCode;
		setTimeout(report, 50);
	});
	ws.on('error', (socketError) => {
		outcome.errorText = socketError.message;
		setTimeout(report, 50);
	});
	setTimeout(report, 2000);
};

const promptMessage = (text = 'what is CEDS?') => JSON.stringify({ type: 'prompt', text, settings: { newSession: true, aiToolsSuppressed: [], graphMode: 'standard' } });

// sends one prompt on an open socket and calls back with the prompt child (or null) and what came back within waitMs
const sendPrompt = (ws, waitMs, callback) => {
	const countBefore = promptRunCount();
	const receivedList = [];
	const listener = (raw) => receivedList.push(JSON.parse(raw.toString()));
	ws.on('message', listener);
	ws.send(promptMessage());
	setTimeout(() => {
		ws.off('message', listener);
		const newChild = spawnList.filter(isPromptRun)[countBefore] || null;
		callback({ promptChild: newChild, receivedList });
	}, waitMs);
};
const textOf = (receivedList) => receivedList.map((received) => received.delta || '').join(' ');

const scratchDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'wsGate-'));
// ONE store, given to the real /api/wsTicket endpoint and to the gate, as startApiServer.js wires them
const endpointTicketStore = wsTicketStoreOf(gateSettings);

bootUserAccountServer({ serverPath, scratchDirPath, seedUserList, extraEndpointFileNameList: ['ws-ticket.js'], extraPassThroughByName: { wsTicketStore: endpointTicketStore } }, (bootError, harness) => {
	if (bootError) {
		check('the harness booted', false, bootError);
		process.exit(1);
	}
	// the harness's process.global, plus the sections the socket pieces read
	const harnessGetConfig = process.global.getConfig;
	const extraConfigBySection = {
		dmeResumeProof: { secret: 'c3'.repeat(32) },
		explorerToolsByRole: { user: { available: 'DataModelExplorer', default: 'DataModelExplorer' }, super: { available: 'getAllFromAskMilo', default: 'DataModelExplorer' } },
	};
	const logList = [];
	process.global.getConfig = (sectionName) => extraConfigBySection[sectionName] || harnessGetConfig(sectionName);
	process.global.xLog = { ...process.global.xLog, status: (logText) => logList.push(String(logText)), error: (logText) => logList.push(String(logText)) };

	const wssExplorer = require('../lib/ws-graphinator')({ server: null });
	const explorerRoleNameList = Object.keys(require('../lib/explorer-tools-by-role').explorerToolsByRoleOf({ getConfig: process.global.getConfig }));

	const upgradeServerOf = ({ wsTicketStore, serviceDoorSettings }) => {
		const wsServiceDoor = wsServiceDoorOf({ serviceDoorSettings, explorerRoleNameList, serviceKeyHeaderName: gateSettings.serviceKeyHeaderName, explorerWebSocketPath: gateSettings.explorerWebSocketPath });
		const gate = wsConnectionGateOf({ wsTicketStore, wsServiceDoor, explorerWebSocketServer: wssExplorer, explorerRoleNameList, gateSettings });
		const upgradeServer = http.createServer();
		upgradeServer.on('upgrade', (request, socket, head) => gate.routeUpgrade(request, socket, head));
		return { upgradeServer, wsServiceDoor };
	};

	const sharedTicketStore = wsTicketStoreOf(gateSettings);
	const loginAs = (username, callback) => httpPost({ baseUrl: harness.baseUrl, routePath: '/api/login', requestBody: { username, password: PASSWORD_TEXT } }, (errText, response) => callback((response && response.authtoken) || ''));
	const ticketFor = (authtoken, callback) => httpPost({ baseUrl: harness.baseUrl, routePath: '/api/wsTicket', requestBody: {}, authtoken }, (errText, response) => callback(response || {}));

	const stepList = [];
	const step = (stepFunction) => stepList.push(stepFunction);
	const state = {};

	step((next) => {
		const { upgradeServer } = upgradeServerOf({ wsTicketStore: endpointTicketStore, serviceDoorSettings: serviceDoorSettingsOf() });
		state.mainServer = upgradeServer;
		upgradeServer.listen(0, '127.0.0.1', () => {
			state.port = upgradeServer.address().port;
			next();
		});
	});

	// G2
	step((next) =>
		ticketFor('', (anonymousResponse) => {
			check('G2 POST /api/wsTicket with no login is refused (401) and answers no ticket', anonymousResponse.statusCode === 401 && !/ticketText/.test(anonymousResponse.bodyText || ''), `${anonymousResponse.statusCode} ${anonymousResponse.bodyText}`);
			loginAs('alice', (aliceToken) => {
				state.aliceToken = aliceToken;
				ticketFor(aliceToken, (ticketResponse) => {
					const answered = ticketResponse.bodyJson && ticketResponse.bodyJson[0];
					check('G2 with a login it answers [{ ticketText, expiresAtIso }]', ticketResponse.statusCode === 200 && answered && typeof answered.ticketText === 'string' && answered.ticketText.length >= 40 && !Number.isNaN(Date.parse(answered.expiresAtIso)), `${ticketResponse.statusCode} ${ticketResponse.bodyText}`);
					state.aliceTicket = answered && answered.ticketText;
					next();
				});
			});
		}),
	);

	// G1
	step((next) => {
		const runCountBefore = spawnList.length;
		attemptSocket({ port: state.port, socketPath: '/ws/explorer' }, (noTicketOutcome) => {
			check('G1 /ws/explorer with no ticket is refused 401 and never opens', noTicketOutcome.statusCode === 401 && !noTicketOutcome.isOpen, JSON.stringify({ statusCode: noTicketOutcome.statusCode, isOpen: noTicketOutcome.isOpen }));
			attemptSocket({ port: state.port, socketPath: '/ws/explorer?ticket=madeUpTicketText' }, (madeUpOutcome) => {
				check('G1 a made-up ticket is refused 401', madeUpOutcome.statusCode === 401 && !madeUpOutcome.isOpen, String(madeUpOutcome.statusCode));
				check('G1 askMilo was never started for a refused upgrade (not even -getDefaults)', spawnList.length === runCountBefore, `${spawnList.length - runCountBefore} spawns`);
				check('G1 each refusal is logged, by path, without the query', logList.filter((logText) => /UPGRADE REFUSED \/ws\/explorer from/.test(logText)).length >= 2 && !logList.some((logText) => /madeUpTicketText/.test(logText)), logList.slice(-3).join(' | '));
				next();
			});
		});
	});

	// G3, G4
	step((next) =>
		attemptSocket({ port: state.port, socketPath: `/ws/explorer?ticket=${encodeURIComponent(state.aliceTicket)}`, keepOpen: true }, (goodOutcome) => {
			check('G3 a good ticket opens /ws/explorer and the server sends its config', goodOutcome.isOpen && goodOutcome.receivedList.some((received) => received.channel === 'config'), JSON.stringify({ isOpen: goodOutcome.isOpen, statusCode: goodOutcome.statusCode, errorText: goodOutcome.errorText }));
			if (!goodOutcome.isOpen) {
				next();
				return;
			}
			sendPrompt(goodOutcome.ws, 150, ({ promptChild }) => {
				const suppressedText = promptChild ? String((promptChild.askMiloInput.values.aiToolsSuppressed || [''])[0]) : '';
				check('G3 the prompt runs askMilo', !!promptChild);
				check('G3 the role "user" is not given SifSearch, so the SERVER suppresses it although the message asked for nothing', /SifSearch/.test(suppressedText) && !/DataModelExplorer/.test(suppressedText), suppressedText);
				if (promptChild) promptChild.emit('close', 0);
				goodOutcome.ws.close();
				attemptSocket({ port: state.port, socketPath: `/ws/explorer?ticket=${encodeURIComponent(state.aliceTicket)}` }, (reusedOutcome) => {
					check('G4 the same ticket a second time is refused 401', reusedOutcome.statusCode === 401 && !reusedOutcome.isOpen && /already used/.test(reusedOutcome.bodyText), `${reusedOutcome.statusCode} ${reusedOutcome.bodyText}`);
					next();
				});
			});
		}),
	);

	// G5
	step((next) => {
		const shortTicketStore = wsTicketStoreOf({ ...gateSettings, ticketLifetimeSeconds: 1 });
		const { upgradeServer } = upgradeServerOf({ wsTicketStore: shortTicketStore, serviceDoorSettings: {} });
		upgradeServer.listen(0, '127.0.0.1', () => {
			const { ticketText } = shortTicketStore.issueTicket({ userRefId: 'alice-ref', userRoleName: 'user' });
			setTimeout(() => {
				attemptSocket({ port: upgradeServer.address().port, socketPath: `/ws/explorer?ticket=${ticketText}` }, (expiredOutcome) => {
					check('G5 an expired ticket is refused 401', expiredOutcome.statusCode === 401 && !expiredOutcome.isOpen && /expired/.test(expiredOutcome.bodyText), `${expiredOutcome.statusCode} ${expiredOutcome.bodyText}`);
					upgradeServer.close();
					next();
				});
			}, 1100);
		});
	});

	// G6
	step((next) =>
		loginAs('clint', (clintToken) =>
			ticketFor(clintToken, (ticketResponse) => {
				const clintTicket = ticketResponse.bodyJson && ticketResponse.bodyJson[0] && ticketResponse.bodyJson[0].ticketText;
				attemptSocket({ port: state.port, socketPath: `/ws/explorer?ticket=${encodeURIComponent(clintTicket)}` }, (clientOutcome) => {
					check('G6 a ticket for role "client" ([explorerToolsByRole] does not name it) is refused 403', clientOutcome.statusCode === 403 && !clientOutcome.isOpen, `${clientOutcome.statusCode} ${clientOutcome.bodyText}`);
					next();
				});
			}),
		),
	);

	// G7
	step((next) =>
		attemptSocket({ port: state.port, socketPath: SERVICE_DOOR_PATH }, (noKeyOutcome) => {
			check('G7 service door with no key: not opened, and NOT answered (no HTTP status, like an unknown path)', !noKeyOutcome.isOpen && noKeyOutcome.statusCode === null && !!noKeyOutcome.errorText, JSON.stringify({ statusCode: noKeyOutcome.statusCode, errorText: noKeyOutcome.errorText }));
			attemptSocket({ port: state.port, socketPath: SERVICE_DOOR_PATH, headerByName: { [gateSettings.serviceKeyHeaderName]: `${SERVICE_KEY_TEXT}x` } }, (wrongKeyOutcome) => {
				check('G7 service door with a wrong key: not opened, not answered', !wrongKeyOutcome.isOpen && wrongKeyOutcome.statusCode === null, String(wrongKeyOutcome.statusCode));
				check('G7 the refusals are logged, and the key is never in the log', logList.some((logText) => /service door: no service key/.test(logText)) && logList.some((logText) => /service door: wrong service key/.test(logText)) && !logList.some((logText) => logText.includes(SERVICE_KEY_TEXT)), '');
				attemptSocket({ port: state.port, socketPath: SERVICE_DOOR_PATH, headerByName: { [gateSettings.serviceKeyHeaderName]: SERVICE_KEY_TEXT }, keepOpen: true }, (rightKeyOutcome) => {
					check('G7 service door with the right key opens and sends config', rightKeyOutcome.isOpen && rightKeyOutcome.receivedList.some((received) => received.channel === 'config'), JSON.stringify({ isOpen: rightKeyOutcome.isOpen, errorText: rightKeyOutcome.errorText }));
					state.doorSocket = rightKeyOutcome.ws;
					next();
				});
			});
		}),
	);

	// G8 (limits: 1 at a time, 3 an hour, $1.00 a day)
	step((next) => {
		const doorSocket = state.doorSocket;
		if (!doorSocket) {
			check('G8 needs the open service-door socket from G7', false);
			next();
			return;
		}
		sendPrompt(doorSocket, 150, ({ promptChild: firstChild }) => {
			check('G8 the service door runs a prompt', !!firstChild && /SifSearch/.test(String((firstChild.askMiloInput.values.aiToolsSuppressed || [''])[0])), firstChild ? JSON.stringify(firstChild.askMiloInput.values.aiToolsSuppressed) : 'no child');
			// a second socket, while the first prompt still runs: refused by the concurrency limit
			attemptSocket({ port: state.port, socketPath: SERVICE_DOOR_PATH, headerByName: { [gateSettings.serviceKeyHeaderName]: SERVICE_KEY_TEXT }, keepOpen: true }, (secondOutcome) => {
				sendPrompt(secondOutcome.ws, 150, ({ promptChild: concurrentChild, receivedList: concurrentReceivedList }) => {
					check('G8 a second prompt while one runs is refused by the concurrency limit, by name', !concurrentChild && /prompts running \(limit 1\)/.test(textOf(concurrentReceivedList)), textOf(concurrentReceivedList));
					if (firstChild) {
						firstChild.stderr.emit('data', Buffer.from('[Expand] Cost: $9.0000\nCost: $0.6000  (100 input / 50 output)  Model: opus  Elapsed: 1.0s\n'));
						firstChild.emit('close', 0);
					}
					setTimeout(() => {
						check('G8 the ended prompt is logged with its cost (the last Cost line, not an [Expand] line)', logList.some((logText) => /PROMPT ended .*exit 0, \$0\.6000, door total today \$0\.6000/.test(logText)), logList.filter((logText) => /PROMPT ended/.test(logText)).join(' | '));
						sendPrompt(doorSocket, 150, ({ promptChild: secondChild }) => {
							check('G8 after it ended, the next prompt is admitted', !!secondChild);
							if (secondChild) {
								secondChild.stderr.emit('data', Buffer.from('Cost: $0.5000  (100 input / 50 output)  Model: opus  Elapsed: 1.0s\n'));
								secondChild.emit('close', 0);
							}
							setTimeout(() => {
								sendPrompt(doorSocket, 150, ({ promptChild: overSpendChild, receivedList: overSpendReceivedList }) => {
									check('G8 at $1.10 spent today (limit $1.00) the next prompt is refused by the daily spend limit, by name', !overSpendChild && /daily limit of \$1/.test(textOf(overSpendReceivedList)), textOf(overSpendReceivedList));
									secondOutcome.ws.close();
									doorSocket.close();
									next();
								});
							}, 50);
						});
					}, 50);
				});
			});
		});
	});

	// G8 hourly limit, on a door with a generous spend limit
	step((next) => {
		const { upgradeServer } = upgradeServerOf({ wsTicketStore: sharedTicketStore, serviceDoorSettings: serviceDoorSettingsOf({ maxPromptCountPerHour: '2', maxDailySpendUsd: '100' }) });
		upgradeServer.listen(0, '127.0.0.1', () => {
			attemptSocket({ port: upgradeServer.address().port, socketPath: SERVICE_DOOR_PATH, headerByName: { [gateSettings.serviceKeyHeaderName]: SERVICE_KEY_TEXT }, keepOpen: true }, (doorOutcome) => {
				const runOne = (remainingCount, admittedCount, done) => {
					if (!remainingCount) {
						done(admittedCount);
						return;
					}
					sendPrompt(doorOutcome.ws, 120, ({ promptChild, receivedList }) => {
						if (promptChild) promptChild.emit('close', 0);
						state.lastHourlyText = textOf(receivedList);
						setTimeout(() => runOne(remainingCount - 1, admittedCount + (promptChild ? 1 : 0), done), 30);
					});
				};
				runOne(3, 0, (admittedCount) => {
					check('G8 with 2 prompts an hour, the third is refused by the hourly limit, by name', admittedCount === 2 && /in the last hour \(limit 2\)/.test(state.lastHourlyText), `${admittedCount} admitted; ${state.lastHourlyText}`);
					doorOutcome.ws.close();
					upgradeServer.close();
					next();
				});
			});
		});
	});

	// G9
	step((next) => {
		const absentDoor = wsServiceDoorOf({ serviceDoorSettings: {}, explorerRoleNameList, serviceKeyHeaderName: gateSettings.serviceKeyHeaderName, explorerWebSocketPath: gateSettings.explorerWebSocketPath });
		check('G9 no [askMiloServiceDoor] section: no door, said by name', absentDoor.isOpen === false && /no \[askMiloServiceDoor\] section/.test(absentDoor.closedReasonText), absentDoor.closedReasonText);
		// what the real getConfig answers for an absent section (it always adds _segmentName); seen on demo 2026-12-13
		const getConfigAbsentDoor = wsServiceDoorOf({ serviceDoorSettings: { _segmentName: 'askMiloServiceDoor' }, explorerRoleNameList, serviceKeyHeaderName: gateSettings.serviceKeyHeaderName, explorerWebSocketPath: gateSettings.explorerWebSocketPath });
		check('G9 an absent section as getConfig answers it ({ _segmentName }) is "no section", not "faulty"', getConfigAbsentDoor.isOpen === false && getConfigAbsentDoor.isSectionPresent === false && /no \[askMiloServiceDoor\] section/.test(getConfigAbsentDoor.closedReasonText), getConfigAbsentDoor.closedReasonText);
		const faultyCaseList = [
			[{ serviceDoorSecret: 'short' }, /serviceDoorSecret must be at least/],
			[{ isServiceKeyRequired: 'yes' }, /isServiceKeyRequired must be true or false/],
			[{ webSocketPath: '/ws/explorer' }, /webSocketPath must be/],
			[{ serviceRoleName: 'client' }, /serviceRoleName must be one of/],
			[{ maxConcurrentPromptCount: '0' }, /maxConcurrentPromptCount must be/],
			[{ maxDailySpendUsd: '' }, /maxDailySpendUsd must be/],
		];
		faultyCaseList.forEach(([overrideByName, expectedPattern]) => {
			const faultyDoor = wsServiceDoorOf({ serviceDoorSettings: serviceDoorSettingsOf(overrideByName), explorerRoleNameList, serviceKeyHeaderName: gateSettings.serviceKeyHeaderName, explorerWebSocketPath: gateSettings.explorerWebSocketPath });
			check(`G9 faulty ${JSON.stringify(overrideByName)}: door CLOSED, by name`, faultyDoor.isOpen === false && expectedPattern.test(faultyDoor.closedReasonText), faultyDoor.closedReasonText);
		});
		const { upgradeServer } = upgradeServerOf({ wsTicketStore: sharedTicketStore, serviceDoorSettings: serviceDoorSettingsOf({ isServiceKeyRequired: 'false' }) });
		upgradeServer.listen(0, '127.0.0.1', () => {
			attemptSocket({ port: upgradeServer.address().port, socketPath: SERVICE_DOOR_PATH }, (keylessOutcome) => {
				check('G9 isServiceKeyRequired=false admits with no key, and the log says the check is OFF', keylessOutcome.isOpen && logList.some((logText) => /service key check is OFF/.test(logText)), JSON.stringify({ isOpen: keylessOutcome.isOpen, errorText: keylessOutcome.errorText }));
				upgradeServer.close();
				next();
			});
		});
	});

	// G10
	step((next) => {
		const ungatedServer = http.createServer();
		ungatedServer.on('upgrade', (request, socket, head) => wssExplorer.handleUpgrade(request, socket, head, (ws) => wssExplorer.emit('connection', ws, request)));
		ungatedServer.listen(0, '127.0.0.1', () => {
			const spawnCountBefore = spawnList.length;
			attemptSocket({ port: ungatedServer.address().port, socketPath: '/ws/explorer' }, (ungatedOutcome) => {
				check('G10 a connection handed to ws-graphinator without a connectionIdentity is closed 1008 and starts no askMilo', ungatedOutcome.closeCode === 1008 && spawnList.length === spawnCountBefore, JSON.stringify({ closeCode: ungatedOutcome.closeCode, spawns: spawnList.length - spawnCountBefore }));
				ungatedServer.close();
				next();
			});
		});
	});

	// G11
	step((next) =>
		attemptSocket({ port: state.port, socketPath: '/ws/graphinator' }, (unknownOutcome) => {
			check('G11 an unknown /ws/ path is closed without an answer, as before', !unknownOutcome.isOpen && unknownOutcome.statusCode === null, String(unknownOutcome.statusCode));
			next();
		}),
	);

	const runSteps = (remainingList) => {
		if (!remainingList.length) {
			harness.close();
			state.mainServer.close();
			const failedCount = resultList.filter((passed) => !passed).length;
			console.log(`\n${resultList.length - failedCount}/${resultList.length} checks passed`);
			process.exit(failedCount ? 1 : 0);
		}
		remainingList[0](() => runSteps(remainingList.slice(1)));
	};
	runSteps(stepList);
});
