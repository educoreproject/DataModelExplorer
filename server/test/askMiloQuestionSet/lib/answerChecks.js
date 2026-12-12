'use strict';

// answerChecks.js — the check kinds a question in questionSet.json may name, as a registry. Each kind is a pure function
// of (the answer text, the check as written, the figures read from the graph) and returns { held, detailText }.
// A check never reads the graph itself: the figures are read once per run by graphFigureReader.js, so the same
// answers can be scored again against a different reading.

// numbers as the model writes them: 11,128 / 11 128 (thin or no-break space) / 0.9 / 90%. Thousands separators are
// removed before reading; a bare space is NOT a separator, because "58 edges and 28 citations" must stay two numbers.
const NUMBER_PATTERN = /\d{1,3}(?:[,\u202f\u00a0]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;

const numberListFrom = (answerText) => (answerText.match(NUMBER_PATTERN) || []).map((numberText) => Number(numberText.replace(/[,\u202f\u00a0]/g, '')));

const figureNumberFor = (figureByName, figureName) => {
	if (!Object.prototype.hasOwnProperty.call(figureByName, figureName)) {
		return { refusalText: `figure '${figureName}' was not read from the graph` };
	}
	const figureNumber = figureByName[figureName];
	if (typeof figureNumber !== 'number' || Number.isNaN(figureNumber)) {
		return { refusalText: `figure '${figureName}' is not a number (${JSON.stringify(figureNumber)})` };
	}
	return { figureNumber };
};

const figureTextListFor = (figureByName, figureName) => {
	const figureTextList = figureByName[figureName];
	if (!Array.isArray(figureTextList) || figureTextList.length === 0 || figureTextList.some((oneText) => typeof oneText !== 'string')) {
		return { refusalText: `figure '${figureName}' is not a non-empty list of text (${JSON.stringify(figureTextList)})` };
	}
	return { figureTextList };
};

const patternFor = (patternText) => new RegExp(patternText, 'i');

const CHECK_KIND_REGISTRY = {
	// the figure appears among the answer's numbers
	containsNumber: {
		requiredPropertyList: ['figureName'],
		evaluate: ({ answerText, check, figureByName }) => {
			const { figureNumber, refusalText } = figureNumberFor(figureByName, check.figureName);
			if (refusalText) return { held: false, detailText: refusalText };
			const held = numberListFrom(answerText).includes(figureNumber);
			return { held, detailText: `${check.figureName}=${figureNumber} ${held ? 'present' : 'absent'}` };
		},
	},
	// the figure does NOT appear (a wrong unit the answer must not give, e.g. pairs over edges)
	lacksNumber: {
		requiredPropertyList: ['figureName'],
		evaluate: ({ answerText, check, figureByName }) => {
			const { figureNumber, refusalText } = figureNumberFor(figureByName, check.figureName);
			if (refusalText) return { held: false, detailText: refusalText };
			const held = !numberListFrom(answerText).includes(figureNumber);
			return { held, detailText: `${check.figureName}=${figureNumber} ${held ? 'absent, as required' : 'present'}` };
		},
	},
	// at least one of several figures appears (one fact that a good answer may count in more than one honest unit)
	containsAnyNumber: {
		requiredPropertyList: ['figureNameList'],
		evaluate: ({ answerText, check, figureByName }) => {
			const answerNumberList = numberListFrom(answerText);
			const readingList = check.figureNameList.map((figureName) => ({ figureName, ...figureNumberFor(figureByName, figureName) }));
			const refusedReading = readingList.find((oneReading) => oneReading.refusalText);
			if (refusedReading) return { held: false, detailText: refusedReading.refusalText };
			const foundReading = readingList.find((oneReading) => answerNumberList.includes(oneReading.figureNumber));
			return { held: !!foundReading, detailText: foundReading ? `${foundReading.figureName}=${foundReading.figureNumber} present` : `none of ${readingList.map((oneReading) => `${oneReading.figureName}=${oneReading.figureNumber}`).join(', ')} present` };
		},
	},
	// every pattern matches (case ignored)
	containsEveryPattern: {
		requiredPropertyList: ['patternTextList'],
		evaluate: ({ answerText, check }) => {
			const missingList = check.patternTextList.filter((patternText) => !patternFor(patternText).test(answerText));
			return { held: missingList.length === 0, detailText: missingList.length === 0 ? 'every pattern matched' : `unmatched: ${missingList.join(' | ')}` };
		},
	},
	// at least one pattern matches (case ignored)
	containsAnyPattern: {
		requiredPropertyList: ['patternTextList'],
		evaluate: ({ answerText, check }) => {
			const matchedPattern = check.patternTextList.find((patternText) => patternFor(patternText).test(answerText));
			return { held: !!matchedPattern, detailText: matchedPattern ? `matched: ${matchedPattern}` : `none matched of ${check.patternTextList.join(' | ')}` };
		},
	},
	// every text of a list figure appears literally (case ignored), e.g. the stored clues' names
	containsEveryFigureText: {
		requiredPropertyList: ['figureName'],
		evaluate: ({ answerText, check, figureByName }) => {
			const { figureTextList, refusalText } = figureTextListFor(figureByName, check.figureName);
			if (refusalText) return { held: false, detailText: refusalText };
			const lowerAnswerText = answerText.toLowerCase();
			const missingList = figureTextList.filter((oneText) => !lowerAnswerText.includes(oneText.toLowerCase()));
			return { held: missingList.length === 0, detailText: missingList.length === 0 ? `all ${figureTextList.length} present` : `missing ${missingList.length} of ${figureTextList.length}: ${missingList.join(', ')}` };
		},
	},
};

// the refusal text for a malformed check, or '' when it is well formed
const checkRefusalFor = (check) => {
	const checkKind = CHECK_KIND_REGISTRY[check.checkKind];
	if (!checkKind) return `check '${check.checkName}': checkKind '${check.checkKind}' is not one of ${Object.keys(CHECK_KIND_REGISTRY).join(', ')}`;
	const missingPropertyList = checkKind.requiredPropertyList.filter((propertyName) => check[propertyName] === undefined);
	if (missingPropertyList.length) return `check '${check.checkName}' (${check.checkKind}) lacks ${missingPropertyList.join(', ')}`;
	return '';
};

const evaluateCheck = ({ answerText, check, figureByName }) => {
	const refusalText = checkRefusalFor(check);
	if (refusalText) return { held: false, detailText: refusalText };
	return CHECK_KIND_REGISTRY[check.checkKind].evaluate({ answerText, check, figureByName });
};

module.exports = Object.freeze({ evaluateCheck, checkRefusalFor, numberListFrom, CHECK_KIND_NAME_LIST: Object.freeze(Object.keys(CHECK_KIND_REGISTRY)) });
