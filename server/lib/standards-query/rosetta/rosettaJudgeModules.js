'use strict';

// rosettaJudgeModules — Rosetta's judging machinery in one place: the renderer, the answer reader, the model client, prices and ledger, and each hub's facts
// and identifier scan. Every part is the website's own; nothing here requires educoreForge.
// SIBLING: website server/lib/edc-resolver/forgeAdapter.js loadJudgeModules (retired), which loaded the forge's versions of these.
//
//   openRosettaJudgeModules({ goldenHandle, runCypher, xLog }) → rosettaJudgeModules, at once
//     goldenHandle: the golden graph handle (whenEveryConnected, withReadSession). A hub's identifiers come from the graph, so they are read AT EVERY CONNECTION,
//     never at startup: the graph may connect after this is built, and a new golden can come back under the same container name. Until the first read lands a
//     graph-backed hub answers hubFactsFor with a refusal (rosettaHubFacts.json identifierNotReadTemplate); a read that fails is logged and that hub refuses with it.
//   rosettaJudgeModules: { judgeOne, renderQuestion, judgePromptVariantNameList, loadSpendPricing, spendLedgerLib, createModelClient, hubNameList,
//     hubFactsFor(hubName) → { refusalText } | { hubFacts, identifierScan }, whenIdentifiersRead(listener) }
//     hubFacts: rosettaHubFacts.json's row: { candidateRenderingAllowList, sourceAnchorBlindingNameList, renderedProseIdentifierRule, toolCandidateNoun, identifierScan }
//     whenIdentifiersRead(listener): listener() once every graph-backed hub has been read at least once (at once if it has), for a gate that must not race the read

const hubFactsData = require('./rosettaHubFacts.json');
const { readHubIdentifierLists, compileIdentifierScan } = require('./rosettaIdentifierScan');
const { renderQuestion, JUDGE_PROMPT_VARIANT_NAME_LIST } = require('./rosettaMeaningRenderer');
const { judgeOne } = require('./rosettaAnswerReader');
const { createRosettaModelClient } = require('./rosettaModelClient');
const spendLedgerLib = require('./rosettaSpendLedger');

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const HUB_NAME_LIST = Object.freeze(Object.keys(hubFactsData.hubFactsByName));
const READ_STATE = Object.freeze({ waitingForGraph: 'waitingForGraph', reading: 'reading', noGoldenGraph: 'noGoldenGraph' });

const filledText = (templateText, valueByName) => templateText.replace(/\{([A-Za-z]+)\}/g, (wholeSlot, slotName) => (Object.prototype.hasOwnProperty.call(valueByName, slotName) ? valueByName[slotName] : wholeSlot));
const isGraphBacked = (hubName) => hubFactsData.hubFactsByName[hubName].identifierScan.graphIdentifierSource !== null;
const GRAPH_BACKED_HUB_NAME_LIST = Object.freeze(HUB_NAME_LIST.filter(isGraphBacked));

// one hub's answer from what has been read: a compiled scan, or the refusal saying why there is none
const hubAnswerOf = ({ hubName, identifierList, refusalText }) => {
	if (refusalText) {
		return { refusalText };
	}
	const compiled = compileIdentifierScan({ hubName, identifierList });
	return compiled.error ? { refusalText: compiled.error } : { hubFacts: hubFactsData.hubFactsByName[hubName], identifierScan: compiled.identifierScan };
};
const notReadAnswerOf = ({ hubName, readStateName }) => ({ refusalText: filledText(hubFactsData.identifierNotReadTemplate, { hubName, readState: hubFactsData.identifierReadStateWording[readStateName] }) });

const openRosettaJudgeModules = ({ goldenHandle, runCypher, xLog }) => {
	// the one piece of state: each hub's current answer, replaced whole at each read. A hub that reads nothing from the graph is answered now, once.
	// a server naming no golden graph (neo4jDb absent) has nothing to read: its graph-backed hubs say so by name, for good, and nothing waits on a connection
	const initialReadStateName = goldenHandle ? READ_STATE.waitingForGraph : READ_STATE.noGoldenGraph;
	const hubAnswerByName = new Map(HUB_NAME_LIST.map((hubName) => [hubName, isGraphBacked(hubName) ? notReadAnswerOf({ hubName, readStateName: initialReadStateName }) : hubAnswerOf({ hubName, identifierList: null })]));
	const readListenerList = [];
	let hasReadOnce = GRAPH_BACKED_HUB_NAME_LIST.length === 0;
	let isReading = false;

	const readFromGraph = () => {
		if (isReading) {
			return; // a reconnect during a read: the read under way answers for the graph now connected
		}
		isReading = true;
		if (!hasReadOnce) {
			GRAPH_BACKED_HUB_NAME_LIST.forEach((hubName) => hubAnswerByName.set(hubName, notReadAnswerOf({ hubName, readStateName: READ_STATE.reading })));
		}
		readHubIdentifierLists({ withReadSession: (sessionWork, sessionDone) => goldenHandle.withReadSession(sessionWork, sessionDone), runCypher }, (readError, identifierListByHubName) => {
			isReading = false;
			if (readError) {
				xLog.error(`${moduleName}: ${readError}`);
			}
			GRAPH_BACKED_HUB_NAME_LIST.forEach((hubName) => hubAnswerByName.set(hubName, hubAnswerOf({ hubName, identifierList: readError ? null : identifierListByHubName[hubName], refusalText: readError })));
			hasReadOnce = true;
			readListenerList.splice(0).forEach((listener) => setImmediate(listener));
		});
	};
	if (goldenHandle) {
		goldenHandle.whenEveryConnected(readFromGraph);
	} else if (GRAPH_BACKED_HUB_NAME_LIST.length) {
		xLog.error(`${moduleName}: this server names no golden graph, so hubs ${GRAPH_BACKED_HUB_NAME_LIST.join(', ')} are not judged`);
	}

	const hubFactsFor = (hubName) => hubAnswerByName.get(hubName) || { refusalText: `this service has no judge wording for hub ${hubName}` };
	const whenIdentifiersRead = (listener) => (hasReadOnce ? setImmediate(listener) : readListenerList.push(listener));
	return Object.freeze({ judgeOne, renderQuestion, judgePromptVariantNameList: JUDGE_PROMPT_VARIANT_NAME_LIST, loadSpendPricing: spendLedgerLib.loadSpendPricing, spendLedgerLib, createModelClient: createRosettaModelClient, hubNameList: HUB_NAME_LIST, hubFactsFor, whenIdentifiersRead });
};

module.exports = { openRosettaJudgeModules, HUB_NAME_LIST };
