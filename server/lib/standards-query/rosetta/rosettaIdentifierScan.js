'use strict';

// rosettaIdentifierScan — does a text hold one of a hub's identifiers? A field whose text names a hub identifier, or a question that would show one to the judge,
// is not judged (design 4.8): an id lets the judge match by id instead of by meaning.
// SIBLING: educoreForge lib/bridge-framework/promptIdentifierScan.js (compile, scan, the question's surfaces) and forges/ceds/lib/cedsHubIdentifierDerivation.js
// (which identifiers a hub has). The forge read CEDS's from a committed list; here they are read from the graph's own CEDS nodes at startup, with the few the graph
// no longer carries (rosettaHubFacts.json retiredIdentifierList).
//
//   readHubIdentifierLists({ withReadSession, runCypher }, callback(errText, identifierListByHubName))
//     every hub in rosettaHubFacts.json whose scan names a graphIdentifierSource; a hub the graph gives no identifiers for is refused by name
//   compileIdentifierScan({ hubName, identifierList }) → { error } | { identifierScan: { firstHitIn(surfaceTextByName), surfacesOfQuestion({ question }) } }
//     identifierList: the hub's identifiers (null when its scan names no graph source)
//     firstHitIn → null | { surfaceName, patternName, matchedText }: surfaces in the order given, each surface's patterns in declared order, the list last
//     surfacesOfQuestion: the question's systemPrompt, userPrompt, toolText (the select_candidate tool as rosettaJudgeTool.json toolTextLineList spells it) and
//       choiceQuestionText, as the judge would see them

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const hubFacts = require('./rosettaHubFacts.json');
const judgeToolData = require('./rosettaJudgeTool.json');
const { selectToolFor } = require('./rosettaModelClient');

const IDENTIFIER_LIST_PATTERN_NAME = 'identifierList';
const ALPHANUMERIC_TOKEN_SOURCE = '[A-Za-z0-9]+';
const WHOLE_TOKEN_PATTERN = new RegExp(`^${ALPHANUMERIC_TOKEN_SOURCE}$`);
const DIGIT_PATTERN = /[0-9]/;
const DIGIT_RUN_PATTERN = new RegExp(`[0-9]{${hubFacts.minimumBareDigitRunLength},}`, 'g');
const HUB_IDENTIFIER_CYPHER = 'MATCH (hubNode:ForgedNode { _source: $sourceName }) WHERE hubNode[$identifierPropertyName] IS NOT NULL RETURN hubNode[$identifierPropertyName] AS identifierValue, hubNode.stableId AS stableId';

const tokenBoundedPatternFor = (regexSource) => new RegExp(`(?<![A-Za-z0-9])(?:${regexSource})(?![A-Za-z0-9])`, 'i');
const identifierFormsOf = (identifierToken) => [identifierToken, ...(identifierToken.match(DIGIT_RUN_PATTERN) || [])];
const stableIdLastSegmentOf = (stableId) => String(stableId).split(/[/#]/).pop();

// the identifiers one hub node carries: its identifier values, and the last segment of its stableId when that holds a digit
const identifierTokensOfNode = ({ identifierValue, stableId }) => {
	const lastSegment = stableIdLastSegmentOf(stableId);
	return [...(Array.isArray(identifierValue) ? identifierValue : [identifierValue]).map(String), ...(DIGIT_PATTERN.test(lastSegment) ? [lastSegment] : [])];
};

const identifierListOf = ({ hubName, nodeList, retiredIdentifierList }) => {
	const tokenList = [...nodeList.flatMap(identifierTokensOfNode), ...retiredIdentifierList];
	const malformedToken = tokenList.find((oneToken) => !WHOLE_TOKEN_PATTERN.test(oneToken));
	if (malformedToken !== undefined) {
		return { error: `${moduleName}: hub ${hubName} carries the identifier ${JSON.stringify(malformedToken)}, which is not one alphanumeric token; the scan matches identifiers as whole tokens, so it could never match` };
	}
	return { identifierList: [...new Set(tokenList.flatMap(identifierFormsOf))].sort() };
};

const readHubIdentifierLists = ({ withReadSession, runCypher }, callback) => {
	const graphHubNameList = Object.keys(hubFacts.hubFactsByName).filter((hubName) => hubFacts.hubFactsByName[hubName].identifierScan.graphIdentifierSource !== null);
	const identifierListByHubName = {};
	const readNext = (hubIndex) => {
		if (hubIndex >= graphHubNameList.length) {
			callback('', identifierListByHubName);
			return;
		}
		const hubName = graphHubNameList[hubIndex];
		const { graphIdentifierSource, retiredIdentifierList } = hubFacts.hubFactsByName[hubName].identifierScan;
		withReadSession((session, sessionDone) => runCypher(session, HUB_IDENTIFIER_CYPHER, graphIdentifierSource, sessionDone), (readError, readResult) => {
			if (readError) {
				callback(`${moduleName}: reading hub ${hubName}'s identifiers from the graph: ${readError}`);
				return;
			}
			const nodeList = readResult.records.map((oneRecord) => ({ identifierValue: oneRecord.get('identifierValue'), stableId: oneRecord.get('stableId') }));
			if (!nodeList.length) {
				callback(`${moduleName}: the graph holds no ${graphIdentifierSource.sourceName} node with ${graphIdentifierSource.identifierPropertyName}, so hub ${hubName}'s identifier scan would find nothing; it is refused rather than run blind`);
				return;
			}
			const listed = identifierListOf({ hubName, nodeList, retiredIdentifierList });
			if (listed.error) {
				callback(listed.error);
				return;
			}
			identifierListByHubName[hubName] = listed.identifierList;
			readNext(hubIndex + 1);
		});
	};
	readNext(0);
};

const firstListedTokenIn = ({ listedTokenSet, text }) => (String(text).match(new RegExp(ALPHANUMERIC_TOKEN_SOURCE, 'g')) || []).find((oneToken) => listedTokenSet.has(oneToken.toLowerCase())) || null;

const toolTextOf = ({ choiceEnum, toolCandidateNoun }) => {
	const tool = selectToolFor({ choiceEnum, toolCandidateNoun });
	return judgeToolData.toolTextLineList.map((lineTemplate) => lineTemplate.split('{tool}').join(JSON.stringify(tool)).split('{inputSchema}').join(JSON.stringify(tool.input_schema))).join('\n');
};

const surfacesOfQuestion = ({ question }) => ({
	systemPrompt: question.systemPrompt,
	userPrompt: question.userPrompt,
	toolText: toolTextOf({ choiceEnum: question.choiceEnum, toolCandidateNoun: question.toolCandidateNoun }),
	...(question.choiceQuestion === undefined ? {} : { choiceQuestionText: JSON.stringify(question.choiceQuestion) }),
});

const compileIdentifierScan = ({ hubName, identifierList }) => {
	const hubRow = hubFacts.hubFactsByName[hubName];
	if (!hubRow) {
		return { error: `${moduleName}: this service has no judge wording for hub ${hubName}` };
	}
	const needsList = hubRow.identifierScan.graphIdentifierSource !== null;
	if (needsList && !(Array.isArray(identifierList) && identifierList.length)) {
		return { error: `${moduleName}: hub ${hubName}'s identifier scan reads its identifiers from the graph, and none were given` };
	}
	const patternMatcherList = hubRow.identifierScan.identifierPatternList.map(({ patternName, regexSource }) => {
		const tokenBoundedPattern = tokenBoundedPatternFor(regexSource);
		return { patternName, firstMatchIn: (text) => { const patternMatch = tokenBoundedPattern.exec(text); return patternMatch === null ? null : patternMatch[0]; } };
	});
	const listedTokenSet = needsList ? new Set(identifierList.map((oneIdentifier) => oneIdentifier.toLowerCase())) : null;
	const matcherList = needsList ? [...patternMatcherList, { patternName: IDENTIFIER_LIST_PATTERN_NAME, firstMatchIn: (text) => firstListedTokenIn({ listedTokenSet, text }) }] : patternMatcherList;
	const firstHitIn = (surfaceTextByName) => {
		const hitList = Object.keys(surfaceTextByName).flatMap((surfaceName) => matcherList.map(({ patternName, firstMatchIn }) => ({ surfaceName, patternName, firstMatchIn })));
		const firstHit = hitList.find(({ surfaceName, firstMatchIn }) => firstMatchIn(surfaceTextByName[surfaceName]) !== null);
		return firstHit === undefined ? null : { surfaceName: firstHit.surfaceName, patternName: firstHit.patternName, matchedText: firstHit.firstMatchIn(surfaceTextByName[firstHit.surfaceName]) };
	};
	return { identifierScan: { firstHitIn, surfacesOfQuestion } };
};

module.exports = { readHubIdentifierLists, compileIdentifierScan, identifierListOf, surfacesOfQuestion, IDENTIFIER_LIST_PATTERN_NAME, moduleName };
