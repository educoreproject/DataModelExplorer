'use strict';
// standards-query-declared-mapped.test.js — hubGeneration phase 0b, WORLDLY_CARAFE ruling (a), 2026-12-04: the MCP core's mappingStatusByHub reads declared node
// identities (DECLARED_CORRESPONDENCE, matchBasis declaredNodeIdentity, to a hub standard's own node). A hub reached that way and by no match edge is 'declaredMapped':
// mapped by declaration, never 'mapped' (which a judgment earns). A standard as a pair side counts such elements as mapped and names them in
// declaredMappedElementCountByHub. With no declared node identity every answer is as before. HERMETIC: runCypher is a stub answering by query text.
// Run: node server/test/standards-query-declared-mapped.test.js [pathToStandardsQueryDirectory]   (a path runs the assertions against another tree, without twins)
const path = require('path');
const neo4j = require('neo4j-driver');
const { loadWithMutations } = require(path.join(__dirname, '..', '..', 'cli', 'lib.d', 'data-model-explorer', 'test', 'lib', 'moduleTwin'));

const standardsQueryDirectoryPath = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'lib', 'standards-query');
let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition, detailText) => {
	passedCount += condition ? 1 : 0;
	failedCount += condition ? 0 : 1;
	console.log(`  ${condition ? 'PASS' : 'FAIL'}: ${testName}${!condition && detailText ? ` — ${detailText}` : ''}`);
};

const HUB_LIST = [{ hubName: 'CEDS', hubSource: 'CEDS' }, { hubName: 'CTDL', hubSource: 'CTDL' }];
const STORE_READS = { abstainedHubNameSetFor: () => ({ hubNameSet: new Set() }), abstainedHubNameSetOfStandards: () => ({ hubNameSet: new Set(['CTDL']) }) };
const FACTS = { decisionBlockHashListByStandard: {} };
// a stub runCypher: the first responder whose pattern matches the query text answers; every query is logged
const runCypherOf = (responderList, queryLog) => (session, cypherText, cypherParameters, callback) => {
	queryLog.push({ cypherText, cypherParameters });
	const responder = responderList.find((oneResponder) => oneResponder.pattern.test(cypherText));
	if (!responder) {
		callback(`stub graph: no responder for ${cypherText.replace(/\s+/g, ' ').slice(0, 140)}`);
		return;
	}
	callback('', { records: responder.rowList.map((oneRow) => ({ toObject: () => oneRow, get: (fieldName) => oneRow[fieldName] })) });
};
const statusRowOf = (mappedHubNameList, declaredHubSourceList) => ({ subjectStableId: 'pescld:shape/AcademicProgramShape/ceterms:name', standardName: 'PESCLD', mappedHubNameList, declaredHubSourceList, focusStableId: 'pescld:shape/AcademicProgramShape/ceterms:name', isInstanceListCut: false });
const MATCHED_NODE_LIST = [{ stableId: 'pescld:shape/AcademicProgramShape/ceterms:name', standardName: 'PESCLD', isHubCard: false }];

const elementChecks = (answerSteps, label, callback) => {
	const queryLog = [];
	answerSteps.mappingStatusByHubFor({ session: {}, facts: FACTS, runCypher: runCypherOf([{ pattern: /AS declaredHubSourceList/, rowList: [statusRowOf([], ['CTDL'])] }], queryLog), storeReads: STORE_READS, matchedNodeList: MATCHED_NODE_LIST, hubList: HUB_LIST }, (statusError, mappingStatusByHub) => {
		const statusQuery = queryLog[0] || { cypherText: '', cypherParameters: {} };
		const result = {
			query: /OPTIONAL MATCH \(subject\)-\[declaredEdge:DECLARED_CORRESPONDENCE\]->\(declaredTarget:ForgedNode\)\s+WHERE \(declaredEdge\.matchBasis = \$declaredNodeIdentityMatchBasis AND declaredTarget\._source IN \$hubSourceList\)/.test(statusQuery.cypherText)
				&& statusQuery.cypherParameters.declaredNodeIdentityMatchBasis === 'declaredNodeIdentity' && JSON.stringify(statusQuery.cypherParameters.hubSourceList) === '["CEDS","CTDL"]',
			declaredOnly: !statusError && JSON.stringify(mappingStatusByHub) === '{"CEDS":"neverOffered","CTDL":"declaredMapped"}',
		};
		ok(`${label} ruling (a): the status query reads declared node identities by the shared predicate (matchBasis and hub sources bound)`, result.query, statusQuery.cypherText.replace(/\s+/g, ' ').slice(-320));
		ok(`${label} ruling (a): a hub reached only by a declared node identity is declaredMapped, never mapped`, result.declaredOnly, statusError || JSON.stringify(mappingStatusByHub));
		answerSteps.mappingStatusByHubFor({ session: {}, facts: FACTS, runCypher: runCypherOf([{ pattern: /AS declaredHubSourceList/, rowList: [statusRowOf(['CTDL'], ['CTDL'])] }], []), storeReads: STORE_READS, matchedNodeList: MATCHED_NODE_LIST, hubList: HUB_LIST }, (bothError, bothStatus) => {
			result.judgedWins = !bothError && JSON.stringify(bothStatus) === '{"CEDS":"neverOffered","CTDL":"mapped"}';
			ok(`${label} a hub reached by a match edge stays mapped, declared node identity or not`, result.judgedWins, bothError || JSON.stringify(bothStatus));
			answerSteps.mappingStatusByHubFor({ session: {}, facts: FACTS, runCypher: runCypherOf([{ pattern: /RETURN subject\.stableId AS subjectStableId/, rowList: [statusRowOf(['CEDS'], [])] }], []), storeReads: STORE_READS, matchedNodeList: MATCHED_NODE_LIST, hubList: HUB_LIST }, (plainError, plainStatus) => {
				result.noDeclared = !plainError && JSON.stringify(plainStatus) === '{"CEDS":"mapped","CTDL":"neverOffered"}';
				ok(`${label} no declared node identity: the statuses are as before`, result.noDeclared, plainError || JSON.stringify(plainStatus));
				callback(result);
			});
		});
	});
};

// WORLDLY_CARAFE, 2026-12-04 (last item): past a cap the step addMappingStatusByHub reads, over EVERY matched node, which hubs a match edge reaches
// (findMappingsMappedHubNameList). It must read declared node identities the same way (findMappingsDeclaredHubSourceList): a hub reached only by
// declaration past the cap is declaredMapped; a hub a match edge reaches stays mapped; with none, the answer is as before.
const PAST_CAP_STABLE_ID_LIST = ['pescld:shape/AcademicProgramShape/ceterms:name', 'sedm:entity/Assessment%20Administration/element/Assessment%20Administration%20Finish%20Date'];
const pastCapRunOf = (answerSteps, { mappedHubNameList, declaredHubSourceList }, callback) => {
	const callLog = [];
	const answer = { matchedNodeCount: PAST_CAP_STABLE_ID_LIST.length, hubList: HUB_LIST };
	const dmeSearchModule = {
		// the in-cap list holds the first node only, so the second is read past the cap alone
		findMappingsMatchedNodeDetailList: (session, stableIdList, done) => done('', [{ stableId: PAST_CAP_STABLE_ID_LIST[0], elementName: 'Academic Program Name', standardName: 'PESCLD', role: 'DmeProperty', isHubCard: false }]),
		findMappingsMappedHubNameList: (session, stableIdList, done) => done('', mappedHubNameList),
		findMappingsDeclaredHubSourceList: (session, stableIdList, hubSourceList, done) => {
			callLog.push({ stableIdList, hubSourceList });
			done('', declaredHubSourceList);
		},
	};
	answerSteps.STEP_BY_NAME.addMappingStatusByHub({ answer, session: {}, facts: { ...FACTS, uriMinter: { uriForNode: () => ({}) } }, verbFacts: { matchedStableIdList: PAST_CAP_STABLE_ID_LIST },
		runCypher: runCypherOf([{ pattern: /RETURN subject\.stableId AS subjectStableId/, rowList: [statusRowOf([], [])] }], []), dmeSearchModule, storeReads: STORE_READS, namedUriList: [] },
	(stepError) => callback(stepError, answer, callLog));
};
const pastCapChecks = (answerSteps, label, callback) => {
	pastCapRunOf(answerSteps, { mappedHubNameList: ['CEDS'], declaredHubSourceList: ['CTDL'] }, (stepError, answer, callLog) => {
		const result = {
			asked: callLog.length === 1 && JSON.stringify(callLog[0].stableIdList) === JSON.stringify(PAST_CAP_STABLE_ID_LIST) && JSON.stringify(callLog[0].hubSourceList) === '["CEDS","CTDL"]',
			declaredOnly: !stepError && JSON.stringify(answer.mappingStatusByHub) === '{"CEDS":"mapped","CTDL":"declaredMapped"}',
		};
		ok(`${label} past the cap: declared node identities are read over every matched node, with the hub sources`, result.asked, stepError || JSON.stringify(callLog));
		ok(`${label} past the cap: a hub reached only by a declared node identity is declaredMapped`, result.declaredOnly, stepError || JSON.stringify(answer.mappingStatusByHub));
		pastCapRunOf(answerSteps, { mappedHubNameList: ['CEDS'], declaredHubSourceList: ['CEDS'] }, (bothError, bothAnswer) => {
			result.judgedWins = !bothError && JSON.stringify(bothAnswer.mappingStatusByHub) === '{"CEDS":"mapped","CTDL":"neverOffered"}';
			ok(`${label} past the cap: a hub a match edge reaches stays mapped, declared node identity or not`, result.judgedWins, bothError || JSON.stringify(bothAnswer.mappingStatusByHub));
			pastCapRunOf(answerSteps, { mappedHubNameList: [], declaredHubSourceList: [] }, (plainError, plainAnswer) => {
				result.noDeclared = !plainError && JSON.stringify(plainAnswer.mappingStatusByHub) === '{"CEDS":"neverOffered","CTDL":"neverOffered"}';
				ok(`${label} past the cap, no declared node identity: the statuses are as before`, result.noDeclared, plainError || JSON.stringify(plainAnswer.mappingStatusByHub));
				callback(result);
			});
		});
	});
};

const standardSideChecks = (pairOperation, label, callback) => {
	const queryLog = [];
	const responderList = (declaredRowList) => [
		{ pattern: /AS declaredMappedElementCount/, rowList: declaredRowList },
		{ pattern: /AS mappedElementCount/, rowList: [{ hubName: 'CEDS', mappedElementCount: neo4j.int(40) }] },
	];
	if (typeof pairOperation.standardSideOf !== 'function') {
		ok(`${label} ruling (a): pairOperation exports standardSideOf`, false, 'not exported');
		callback({});
		return;
	}
	pairOperation.standardSideOf({ session: {}, sourceList: ['PESCLD'], hubList: HUB_LIST, facts: FACTS, runCypher: runCypherOf(responderList([{ hubName: 'CEDS', declaredMappedElementCount: neo4j.int(77) }, { hubName: 'CTDL', declaredMappedElementCount: neo4j.int(18) }]), queryLog), storeReads: STORE_READS }, (sideError, side) => {
		const declaredQuery = queryLog.find((oneQuery) => /AS declaredMappedElementCount/.test(oneQuery.cypherText)) || { cypherText: '', cypherParameters: {} };
		const result = {
			query: /WHERE subject\._source IN \$sourceList AND \(declaredEdge\.matchBasis = \$declaredNodeIdentityMatchBasis AND declaredTarget\._source IN \$hubSourceList\)/.test(declaredQuery.cypherText)
				&& /WHERE NOT EXISTS \{ MATCH \(subject\)-\[:EXACT_MATCH\|CLOSE_MATCH\|BROAD_MATCH\|NARROW_MATCH\]->\(card:HubReference\) WHERE card\.hubName = declaredHubName \}/.test(declaredQuery.cypherText),
			counted: !sideError && JSON.stringify(side.mappedElementCountByHub) === '{"CEDS":117,"CTDL":18}' && JSON.stringify(side.declaredMappedElementCountByHub) === '{"CEDS":77,"CTDL":18}'
				&& JSON.stringify(side.mappingStatusByHub) === '{"CEDS":"mapped","CTDL":"declaredMapped"}',
		};
		ok(`${label} ruling (a): a pair side counts declared-alone elements by the shared predicate (no match edge to that hub)`, result.query, declaredQuery.cypherText.replace(/\s+/g, ' ').slice(0, 320));
		ok(`${label} ruling (a): a pair side adds them to mappedElementCountByHub, names them in declaredMappedElementCountByHub, and a hub reached only so is declaredMapped`, result.counted, sideError || JSON.stringify(side));
		pairOperation.standardSideOf({ session: {}, sourceList: ['PESCLD'], hubList: HUB_LIST, facts: FACTS, runCypher: runCypherOf(responderList([]), []), storeReads: STORE_READS }, (plainError, plainSide) => {
			result.noDeclared = !plainError && JSON.stringify(plainSide) === '{"standardList":["PESCLD"],"mappingStatusByHub":{"CEDS":"mapped","CTDL":"judgedAbstained"},"mappedElementCountByHub":{"CEDS":40}}';
			ok(`${label} no declared node identity: the pair side is exactly as before`, result.noDeclared, plainError || JSON.stringify(plainSide));
			callback(result);
		});
	});
};

const aboutCheck = (registry, label) => {
	const statusText = (((registry.aboutText || {}).howToReadAnAnswer || {}).mappingStatusByHub || {}).declaredMapped || '';
	const isRight = /Mapped by declaration, not judgment/.test(statusText) && /owl:sameAs/.test(statusText);
	ok(`${label} ruling (a): about defines declaredMapped (by declaration, not judgment)`, isRight, statusText);
	return isRight;
};

const runAll = (directoryPath, moduleByName, label, callback) => {
	const resultByCheck = { about: aboutCheck(require(path.join(directoryPath, 'standardsQueryOperations.json')), label) };
	elementChecks(moduleByName.answerSteps, label, (elementResult) => {
		resultByCheck.element = elementResult;
		pastCapChecks(moduleByName.answerSteps, label, (pastCapResult) => {
			resultByCheck.pastCap = pastCapResult;
			standardSideChecks(moduleByName.pairOperation, label, (sideResult) => {
				resultByCheck.side = sideResult;
				callback(resultByCheck);
			});
		});
	});
};

const TWIN_LIST = [
	{ twinName: 'a declared-only hub reads as mapped', moduleName: 'answerSteps', expectRed: (resultByCheck) => !resultByCheck.element.declaredOnly,
		mutationList: [{ find: "mappingStatusByHub[hubName] = 'declaredMapped';\n\t\t\t\t\treturn;", replace: "mappingStatusByHub[hubName] = 'mapped';\n\t\t\t\t\treturn;" }] },
	{ twinName: 'declared checked before the match edge', moduleName: 'answerSteps', expectRed: (resultByCheck) => !resultByCheck.element.judgedWins,
		mutationList: [{ find: 'if (mappedHubNameSet.has(hubName)) {', replace: 'if (mappedHubNameSet.has(hubName) && !declaredHubSourceSet.has(hubSource)) {' }] },
	{ twinName: 'past the cap, declared node identities are not read', moduleName: 'answerSteps', expectRed: (resultByCheck) => !resultByCheck.pastCap.declaredOnly,
		mutationList: [{ find: "mappingStatusByHub[oneHub.hubName] = 'declaredMapped';", replace: "mappingStatusByHub[oneHub.hubName] = mappingStatusByHub[oneHub.hubName];" }] },
	{ twinName: 'past the cap, declared overrides a match edge', moduleName: 'answerSteps', expectRed: (resultByCheck) => !resultByCheck.pastCap.judgedWins,
		mutationList: [{ find: "declaredHubSourceSet.has(oneHub.hubSource) && mappingStatusByHub[oneHub.hubName] !== 'mapped'", replace: 'declaredHubSourceSet.has(oneHub.hubSource)' }] },
	{ twinName: 'pair side does not add declared-alone elements to the mapped count', moduleName: 'pairOperation', expectRed: (resultByCheck) => !resultByCheck.side.counted,
		mutationList: [{ find: 'mappedElementCountByHub[hubName] = (mappedElementCountByHub[hubName] || 0) + declaredMappedElementCountByHub[hubName];', replace: 'mappedElementCountByHub[hubName] = mappedElementCountByHub[hubName];' }] },
	{ twinName: 'pair side always names declaredMappedElementCountByHub', moduleName: 'pairOperation', expectRed: (resultByCheck) => !resultByCheck.side.noDeclared,
		mutationList: [{ find: '...(hasDeclaredMappedElement ? { declaredMappedElementCountByHub } : {})', replace: 'declaredMappedElementCountByHub' }] },
];

console.log('\n=== hubGeneration phase 0b, ruling (a): MCP mappingStatusByHub reads declared node identities ===\n');
console.log(`standards-query under test: ${standardsQueryDirectoryPath}`);
const realModuleByName = { answerSteps: require(path.join(standardsQueryDirectoryPath, 'answerSteps')), pairOperation: require(path.join(standardsQueryDirectoryPath, 'pairOperation')) };
runAll(standardsQueryDirectoryPath, realModuleByName, '[module]', () => {
	if (process.argv[2]) {
		console.log(`\nstandards-query-declared-mapped: ${passedCount} passed, ${failedCount} failed (no twins: an outside tree was named)`);
		process.exit(failedCount > 0 ? 1 : 0);
	}
	console.log('\n- red twins');
	const runTwin = (twinIndex) => {
		if (twinIndex >= TWIN_LIST.length) {
			console.log(`\nstandards-query-declared-mapped: ${passedCount} passed, ${failedCount} failed`);
			process.exit(failedCount > 0 ? 1 : 0);
		}
		const oneTwin = TWIN_LIST[twinIndex];
		const twinModuleByName = { ...realModuleByName, [oneTwin.moduleName]: loadWithMutations({ modulePath: path.join(standardsQueryDirectoryPath, `${oneTwin.moduleName}.js`), mutationList: oneTwin.mutationList }) };
		const passedBefore = passedCount;
		const failedBefore = failedCount;
		console.log(`  (twin: ${oneTwin.twinName})`);
		runAll(standardsQueryDirectoryPath, twinModuleByName, '    [twin]', (resultByCheck) => {
			const twinFailedCount = failedCount - failedBefore;
			passedCount = passedBefore;
			failedCount = failedBefore;
			ok(`RED TWIN '${oneTwin.twinName}' turns its assertion red`, twinFailedCount > 0 && oneTwin.expectRed(resultByCheck), `${twinFailedCount} red`);
			runTwin(twinIndex + 1);
		});
	};
	runTwin(0);
});
