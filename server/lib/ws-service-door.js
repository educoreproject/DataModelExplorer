'use strict';
// ws-service-door.js — the unpublished askMilo socket for Milo's QA runner (BRIEF-askMiloSocketAuth-121326, part 2).
//
// A Node client, not a browser, so it can send a header: it presents the service key in serviceKeyHeaderName. Its path,
// key and limits are instance settings in startApiServer.ini [askMiloServiceDoor]; the path is deliberately NOT in this
// repository, so the door is unpublished in code as well as in menus, docs, provider.json and the MCP listing.
//
//   wsServiceDoorOf({ serviceDoorSettings, explorerRoleNameList, serviceKeyHeaderName, explorerWebSocketPath })
//     -> { isOpen, closedReasonText, webSocketPath, connectionAdmissionOf(request) }
//   connectionAdmissionOf(request) -> { connectionIdentity } or { refusalText, httpStatusCode }
//
// Every [askMiloServiceDoor] setting is required. An absent section keeps the door CLOSED (the instance has no door);
// a present but faulty one keeps it closed too and says which setting is wrong, never a quiet default.
//   webSocketPath           under /ws/, and not the explorer's own path
//   serviceDoorSecret       at least MINIMUM_SERVICE_KEY_LENGTH characters; never logged, never sent anywhere
//   isServiceKeyRequired    true or false (TQ ruling Q32 may switch the check off; on is the expected setting)
//   serviceRoleName         the explorer role whose tools the door's prompts get (a role in [explorerToolsByRole])
//   maxConcurrentPromptCount, maxPromptCountPerHour   positive whole numbers, for the whole door
//   maxDailySpendUsd        positive number: once the door's logged askMilo cost for the UTC day reaches it, prompts are refused

const crypto = require('crypto');

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const MINIMUM_SERVICE_KEY_LENGTH = 32;
const MILLISECONDS_PER_HOUR = 60 * 60 * 1000;
const SERVICE_DOOR_NAME = 'serviceDoor';

const sha256Of = (text) => crypto.createHash('sha256').update(String(text)).digest();
const isSameSecret = (presentedText, expectedText) => crypto.timingSafeEqual(sha256Of(presentedText), sha256Of(expectedText));

// ini values may arrive as text or as already-converted numbers and booleans; anything else is a fault by name
const positiveWholeNumberOf = (rawSetting) => (/^[1-9][0-9]*$/.test(String(rawSetting)) ? Number(rawSetting) : null);
const positiveNumberOf = (rawSetting) => (/^([0-9]+\.?[0-9]*|\.[0-9]+)$/.test(String(rawSetting)) && Number(rawSetting) > 0 ? Number(rawSetting) : null);
const strictBooleanOf = (rawSetting) => ({ true: true, false: false })[String(rawSetting)];

// the client's address for the log only (never for a decision): nginx appends the real client last
const clientAddressOf = (request) => {
	const forwardedText = String(request.headers['x-forwarded-for'] || '');
	const forwardedList = forwardedText.split(',').map((oneAddress) => oneAddress.trim()).filter(Boolean);
	return forwardedList.length ? forwardedList[forwardedList.length - 1] : (request.socket && request.socket.remoteAddress) || 'unknown';
};

const settingFaultListOf = ({ serviceDoorSettings, explorerRoleNameList, explorerWebSocketPath }) => {
	const faultList = [];
	const { webSocketPath, serviceDoorSecret, isServiceKeyRequired, serviceRoleName, maxConcurrentPromptCount, maxPromptCountPerHour, maxDailySpendUsd } = serviceDoorSettings;
	if (typeof webSocketPath !== 'string' || !/^\/ws\/[A-Za-z0-9_-]+$/.test(webSocketPath) || webSocketPath === explorerWebSocketPath) {
		faultList.push(`webSocketPath must be one /ws/<name> segment and not ${explorerWebSocketPath}`);
	}
	if (typeof serviceDoorSecret !== 'string' || serviceDoorSecret.length < MINIMUM_SERVICE_KEY_LENGTH) {
		faultList.push(`serviceDoorSecret must be at least ${MINIMUM_SERVICE_KEY_LENGTH} characters`);
	}
	if (strictBooleanOf(isServiceKeyRequired) === undefined) {
		faultList.push(`isServiceKeyRequired must be true or false, got ${JSON.stringify(isServiceKeyRequired)}`);
	}
	if (!explorerRoleNameList.includes(serviceRoleName)) {
		faultList.push(`serviceRoleName must be one of the [explorerToolsByRole] roles (${explorerRoleNameList.join(', ')}), got ${JSON.stringify(serviceRoleName)}`);
	}
	if (positiveWholeNumberOf(maxConcurrentPromptCount) === null) {
		faultList.push(`maxConcurrentPromptCount must be a positive whole number, got ${JSON.stringify(maxConcurrentPromptCount)}`);
	}
	if (positiveWholeNumberOf(maxPromptCountPerHour) === null) {
		faultList.push(`maxPromptCountPerHour must be a positive whole number, got ${JSON.stringify(maxPromptCountPerHour)}`);
	}
	if (positiveNumberOf(maxDailySpendUsd) === null) {
		faultList.push(`maxDailySpendUsd must be a positive number, got ${JSON.stringify(maxDailySpendUsd)}`);
	}
	return faultList;
};

const wsServiceDoorOf = ({ serviceDoorSettings, explorerRoleNameList, serviceKeyHeaderName, explorerWebSocketPath }) => {
	const { xLog } = process.global;

	// getConfig answers an absent section with { _segmentName } (assemble-configuration-show-help-maybe-exit), so only
	// names without a leading underscore are settings
	const settingNameList = Object.keys(serviceDoorSettings || {}).filter((settingName) => !settingName.startsWith('_'));
	if (!settingNameList.length) {
		return { isOpen: false, isSectionPresent: false, closedReasonText: 'this instance has no [askMiloServiceDoor] section, so it has no service door', webSocketPath: null, connectionAdmissionOf: null };
	}
	const settingFaultList = settingFaultListOf({ serviceDoorSettings, explorerRoleNameList, explorerWebSocketPath });
	if (settingFaultList.length) {
		return { isOpen: false, isSectionPresent: true, closedReasonText: `[askMiloServiceDoor] is faulty, so the service door is CLOSED: ${settingFaultList.join('; ')}`, webSocketPath: null, connectionAdmissionOf: null };
	}

	const webSocketPath = serviceDoorSettings.webSocketPath;
	const serviceDoorSecret = serviceDoorSettings.serviceDoorSecret;
	const isServiceKeyRequired = strictBooleanOf(serviceDoorSettings.isServiceKeyRequired);
	const serviceRoleName = serviceDoorSettings.serviceRoleName;
	const maxConcurrentPromptCount = positiveWholeNumberOf(serviceDoorSettings.maxConcurrentPromptCount);
	const maxPromptCountPerHour = positiveWholeNumberOf(serviceDoorSettings.maxPromptCountPerHour);
	const maxDailySpendUsd = positiveNumberOf(serviceDoorSettings.maxDailySpendUsd);

	// the whole door's counters: one QA runner is the expected caller, so the limits are the door's, not per client
	let inFlightPromptCount = 0;
	let promptStartedAtList = [];
	const spendUsdByUtcDay = {};
	const utcDayOf = (nowMilliseconds) => new Date(nowMilliseconds).toISOString().slice(0, 10);

	// promptAdmission: the one place a service-door prompt is let through or refused, and its cost recorded
	const promptAdmission = {
		admitPrompt: ({ clientAddressText }, nowMilliseconds = Date.now()) => {
			promptStartedAtList = promptStartedAtList.filter((startedAt) => nowMilliseconds - startedAt < MILLISECONDS_PER_HOUR);
			const spentTodayUsd = spendUsdByUtcDay[utcDayOf(nowMilliseconds)] || 0;
			const refusalText =
				inFlightPromptCount >= maxConcurrentPromptCount ? `the service door already has ${inFlightPromptCount} prompts running (limit ${maxConcurrentPromptCount})`
				: promptStartedAtList.length >= maxPromptCountPerHour ? `the service door has run ${promptStartedAtList.length} prompts in the last hour (limit ${maxPromptCountPerHour})`
				: spentTodayUsd >= maxDailySpendUsd ? `the service door has spent $${spentTodayUsd.toFixed(4)} today (UTC), at its daily limit of $${maxDailySpendUsd}`
				: '';
			if (refusalText) {
				xLog.error(`[${moduleName}] PROMPT REFUSED from ${clientAddressText}: ${refusalText}`);
				return { refusalText };
			}
			inFlightPromptCount++;
			promptStartedAtList.push(nowMilliseconds);
			xLog.status(`[${moduleName}] PROMPT admitted from ${clientAddressText} (${inFlightPromptCount} running, ${promptStartedAtList.length} in the last hour, $${spentTodayUsd.toFixed(4)} spent today)`);
			return { refusalText: '' };
		},
		recordPromptEnd: ({ clientAddressText, costUsd, exitCode }, nowMilliseconds = Date.now()) => {
			inFlightPromptCount = Math.max(0, inFlightPromptCount - 1);
			const utcDay = utcDayOf(nowMilliseconds);
			if (typeof costUsd === 'number' && costUsd >= 0) {
				spendUsdByUtcDay[utcDay] = (spendUsdByUtcDay[utcDay] || 0) + costUsd;
			}
			const costText = typeof costUsd === 'number' ? `$${costUsd.toFixed(4)}` : 'cost UNKNOWN (askMilo printed no Cost line)';
			xLog.status(`[${moduleName}] PROMPT ended from ${clientAddressText}: exit ${exitCode}, ${costText}, door total today $${(spendUsdByUtcDay[utcDay] || 0).toFixed(4)}`);
		},
	};

	const connectionAdmissionOf = (request) => {
		const clientAddressText = clientAddressOf(request);
		if (isServiceKeyRequired) {
			const presentedServiceKey = request.headers[serviceKeyHeaderName];
			if (typeof presentedServiceKey !== 'string' || !presentedServiceKey) {
				return { refusalText: 'service door: no service key', httpStatusCode: 401, clientAddressText };
			}
			if (!isSameSecret(presentedServiceKey, serviceDoorSecret)) {
				return { refusalText: 'service door: wrong service key', httpStatusCode: 401, clientAddressText };
			}
		}
		xLog.status(`[${moduleName}] CONNECTION admitted from ${clientAddressText}${isServiceKeyRequired ? '' : ' (service key check is OFF by [askMiloServiceDoor] isServiceKeyRequired=false)'}`);
		return {
			connectionIdentity: { doorName: SERVICE_DOOR_NAME, userRefId: SERVICE_DOOR_NAME, userRoleName: serviceRoleName, clientAddressText, promptAdmission },
		};
	};

	return { isOpen: true, isSectionPresent: true, closedReasonText: '', webSocketPath, isServiceKeyRequired, connectionAdmissionOf };
};

module.exports = { wsServiceDoorOf, clientAddressOf };
