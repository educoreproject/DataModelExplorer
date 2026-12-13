'use strict';
// mcpDoor.test.js — the pure parts of the question runner's MCP door (EDUcoreDmeOntology finish, phase S2, 2026-12-12):
// lib/mcpBenchLogin.js and lib/mcpDoor.js. Hermetic: no server, no model, no credential.
//   a  a redirect the server writes on its issuer's origin is sent to the base URL instead; a relative one is made absolute on
//      it; a redirect to any other origin (the runner's own loopback callback) is left as it is
//   b  PKCE: the challenge is the base64url sha256 of the verifier, and the verifier is long enough (RFC 7636: 43 or more)
//   c  the login page's csrf and interaction uid are read from the page as the server writes them
//   d  the question file's mcpDoor block is refused by name when absent, incomplete, or without a price for the model
//   e  cost = input tokens x input price + output tokens x output price, per million; an unpriced model throws by name
//   f  the real question file drives the door: its mcpDoor block passes (d), and its mcp stage is questions 1, 2, 3 and 5
// Every conjunct but (f) has a twin, a named mutation of its module, OBSERVED RED in memory.
//
// Run: node server/test/askMiloQuestionSet/mcpDoor.test.js

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const LOGIN_PATH = path.join(__dirname, 'lib', 'mcpBenchLogin.js');
const DOOR_PATH = path.join(__dirname, 'lib', 'mcpDoor.js');
const loadWithMutations = (modulePath, mutationList) => {
	const mutatedText = mutationList.reduce((soFar, oneMutation) => {
		const matchCount = soFar.split(oneMutation.find).length - 1;
		if (matchCount !== 1) {
			throw new Error(`twin mutation find-text matched ${matchCount} times (must be once): ${oneMutation.find}`);
		}
		return soFar.replace(oneMutation.find, oneMutation.replace);
	}, fs.readFileSync(modulePath, 'utf8'));
	const mutatedModule = new Module(modulePath, module);
	mutatedModule.filename = modulePath;
	mutatedModule.paths = Module._nodeModulePaths(path.dirname(modulePath));
	mutatedModule._compile(mutatedText, modulePath);
	return mutatedModule.exports;
};

const ISSUER = 'https://qbook.work';
const BASE_URL = 'http://localhost:7792';
const PRICED_QUESTION_SET = { modelName: 'claude-sonnet-4-6', mcpDoor: { agentSystemText: 'x', maxToolTurnCount: 3, maxOutputTokenCount: 100, priceUsdPerMillionTokensByModel: { 'claude-sonnet-4-6': { input: 3, output: 15 } } } };
const LOGIN_PAGE_TEXT = '<form method="post" action="/oauth/interaction/Ab-9_x/login"><input type="hidden" name="csrf" value="c5rf.T0ken"/><input name="password"/></form>';

const conjunctList = [
	['a_issuerRedirectsGoToTheBaseUrl', ({ login }) => {
		const issuerUrl = login.issuerRewrittenUrlFor({ locationText: `${ISSUER}/oauth/authorize/uid1`, issuer: ISSUER, baseUrl: BASE_URL });
		const relativeUrl = login.issuerRewrittenUrlFor({ locationText: '/oauth/interaction/uid1', issuer: ISSUER, baseUrl: BASE_URL });
		const foreignUrl = login.issuerRewrittenUrlFor({ locationText: 'http://127.0.0.1:9/cb?code=1', issuer: ISSUER, baseUrl: BASE_URL });
		return { pass: issuerUrl === `${BASE_URL}/oauth/authorize/uid1` && relativeUrl === `${BASE_URL}/oauth/interaction/uid1` && foreignUrl === 'http://127.0.0.1:9/cb?code=1', detail: JSON.stringify([issuerUrl, relativeUrl, foreignUrl]) };
	}],
	['b_pkceChallengeIsTheHashedVerifier', ({ login }) => {
		const { codeVerifier, codeChallenge } = login.pkcePairOf();
		const expectedChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
		return { pass: codeVerifier.length >= 43 && codeChallenge === expectedChallenge, detail: `${codeVerifier.length} ${codeChallenge === expectedChallenge}` };
	}],
	['c_csrfAndInteractionAreReadFromThePage', ({ login }) => {
		const csrfText = login.csrfOf(LOGIN_PAGE_TEXT);
		const uidText = login.interactionUidOf('/oauth/interaction/Ab-9_x/login');
		return { pass: csrfText === 'c5rf.T0ken' && uidText === 'Ab-9_x', detail: `${csrfText} ${uidText}` };
	}],
	['d_anIncompleteDoorBlockIsRefusedByName', ({ door }) => {
		const absentText = door.mcpDoorRefusalFor({ modelName: 'claude-sonnet-4-6' });
		const { maxToolTurnCount, ...withoutTurnCount } = PRICED_QUESTION_SET.mcpDoor;
		const incompleteText = door.mcpDoorRefusalFor({ modelName: 'claude-sonnet-4-6', mcpDoor: withoutTurnCount });
		const unpricedText = door.mcpDoorRefusalFor({ ...PRICED_QUESTION_SET, modelName: 'claude-opus-4-6' });
		const completeText = door.mcpDoorRefusalFor(PRICED_QUESTION_SET);
		return { pass: /no mcpDoor block/.test(absentText) && /lacks maxToolTurnCount/.test(incompleteText) && /no price for the model claude-opus-4-6/.test(unpricedText) && completeText === '', detail: JSON.stringify([absentText, incompleteText, unpricedText, completeText]) };
	}],
	['e_costIsTokensTimesPrice', ({ door }) => {
		const costUsd = door.costUsdFor({ priceByModel: PRICED_QUESTION_SET.mcpDoor.priceUsdPerMillionTokensByModel, modelName: 'claude-sonnet-4-6', inputTokenCount: 200000, outputTokenCount: 10000 });
		let unpricedThrew = false;
		try { door.costUsdFor({ priceByModel: {}, modelName: 'claude-sonnet-4-6', inputTokenCount: 1, outputTokenCount: 1 }); } catch (priceError) { unpricedThrew = /no price for model claude-sonnet-4-6/.test(priceError.message); }
		return { pass: Math.abs(costUsd - 0.75) < 1e-12 && unpricedThrew, detail: `${costUsd} ${unpricedThrew}` };
	}],
	['f_theRealQuestionFileDrivesTheDoor', ({ door }) => {
		const questionSet = JSON.parse(fs.readFileSync(path.join(__dirname, 'questionSet.json'), 'utf8'));
		const refusalText = door.mcpDoorRefusalFor(questionSet);
		return { pass: refusalText === '' && JSON.stringify(questionSet.stageQuestionRefIdList.mcp) === '["q01","q02","q03","q05"]', detail: `${refusalText} ${JSON.stringify(questionSet.stageQuestionRefIdList.mcp)}` };
	}],
];

const TWIN_LIST = [
	{ twinName: 'issuerNotRewritten', modulePath: LOGIN_PATH, mutationList: [{ find: 'return locationText.startsWith(issuer) ? `${baseUrl}${locationText.slice(issuer.length)}` : locationText;', replace: 'return locationText;' }], expectedRedList: ['a_issuerRedirectsGoToTheBaseUrl'] },
	{ twinName: 'challengeNotHashed', modulePath: LOGIN_PATH, mutationList: [{ find: "codeChallenge: base64UrlOf(crypto.createHash('sha256').update(codeVerifier).digest())", replace: 'codeChallenge: codeVerifier' }], expectedRedList: ['b_pkceChallengeIsTheHashedVerifier'] },
	{ twinName: 'csrfPatternWrong', modulePath: LOGIN_PATH, mutationList: [{ find: 'name="csrf" value="([^"]+)"', replace: 'name="csrfToken" value="([^"]+)"' }], expectedRedList: ['c_csrfAndInteractionAreReadFromThePage'] },
	{ twinName: 'priceCheckSkipped', modulePath: DOOR_PATH, mutationList: [{ find: 'if (!mcpDoor.priceUsdPerMillionTokensByModel[questionSet.modelName]) return', replace: 'if (false) return' }], expectedRedList: ['d_anIncompleteDoorBlockIsRefusedByName'] },
	{ twinName: 'outputPriceIgnored', modulePath: DOOR_PATH, mutationList: [{ find: '+ (outputTokenCount / 1e6) * modelPrice.output', replace: '' }], expectedRedList: ['e_costIsTokensTimesPrice'] },
];

let passedCount = 0;
let failedCount = 0;
const report = (testName, pass, detailText) => {
	if (pass) { passedCount++; console.log(`  PASS: ${testName}`); return; }
	failedCount++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};
const redListOf = (moduleByRole) => conjunctList.filter(([, conjunct]) => !conjunct(moduleByRole).pass).map(([conjunctName]) => conjunctName);

console.log('=== mcpDoor: the MCP door logs in as a client does and prices what it spends ===');
const realModuleByRole = { login: require(LOGIN_PATH), door: require(DOOR_PATH) };
conjunctList.forEach(([conjunctName, conjunct]) => {
	const { pass, detail } = conjunct(realModuleByRole);
	report(conjunctName, pass, detail);
});
TWIN_LIST.forEach(({ twinName, modulePath, mutationList, expectedRedList }) => {
	const twinModule = loadWithMutations(modulePath, mutationList);
	const redList = redListOf({ ...realModuleByRole, [modulePath === LOGIN_PATH ? 'login' : 'door']: twinModule });
	report(`twin ${twinName} turns exactly ${expectedRedList.join(', ')} RED`, JSON.stringify(redList) === JSON.stringify(expectedRedList), `red: ${JSON.stringify(redList)}`);
});
console.log(`mcpDoor: ${passedCount}/${passedCount + failedCount} passed, ${failedCount} failed.`);
process.exit(failedCount === 0 ? 0 : 1);
