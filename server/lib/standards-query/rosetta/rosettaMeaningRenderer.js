'use strict';

// rosettaMeaningRenderer — one field and its pool, as the question the judge is asked: the rosettaMeaning prompt, its promptHash and the tool's choices.
// SIBLING: educoreForge lib/bridge-framework/evidenceRenderer.js (renderQuestion, the rosettaMeaning row only, and the derived row it inherits), with
// componentIdeaSplitter.js, renderedProseIdentifierRule.js and graphSeamRules.js allowListedPropertiesFor. The words are data: rosettaMeaningPromptText.json and
// rosettaMeaningRendererSettings.json. THE PROMPTS, promptHash AND rendererVersION ARE THE OLD RENDERER'S BYTES, because promptHash is the judgment cache's address.
//
//   renderQuestion({ sourceElement, candidatePool, renderingAllowList, blindingNameList, renderedProseIdentifierRule }) → { error } | question
//     sourceElement: { name, material: { name, ...the field's text } }; candidatePool: [{ card: { stableId, name, qualifierNames?, ...text }, seatReason: 'retrieval' }]
//     renderingAllowList: { subject: [names], candidate: [names] }: all that is shown, in that order; blindingNameList: names never shown (beside the settings' list)
//     renderedProseIdentifierRule: null, or { patternSource, replacementTemplate }, applied to every rendered candidate string
//   question: { systemPrompt, userPrompt, promptHash, renderedPoolStableIdList, renderedPoolNameList, choiceEnum, cardCollapseList, qualifiedCardStableIdList,
//     rendererVersion, judgePredicateRule, choiceQuestion }
//   Cards that would render identically are shown once, the first in pool order, and cardCollapseList names the others.
//   JUDGE_PROMPT_VARIANT_NAME_LIST: the one variant this renders, so a judge configured for another is refused at startup by name.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const crypto = require('crypto');
const promptText = require('./rosettaMeaningPromptText.json');
const rendererSettings = require('./rosettaMeaningRendererSettings.json');

const JUDGE_PROMPT_VARIANT_NAME_LIST = Object.freeze(['rosettaMeaning']);
const TEMPLATE_SLOT_PATTERN = /\{([A-Za-z]+)\}/g;
const RENDERED_NAME_PATTERN = /^\s+([A-Za-z_][A-Za-z0-9_]*):/;

const isPlainObject = (candidate) => candidate !== null && typeof candidate === 'object' && !Array.isArray(candidate);
const isPresentValue = (candidate) => candidate !== undefined && candidate !== null && candidate !== '';
const sha256Hex = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const byText = (leftText, rightText) => (leftText < rightText ? -1 : leftText > rightText ? 1 : 0);

// a template with every {slot} filled, or the slot that has no value
const filledTemplate = (templateText, valueBySlotName) => {
	const emptySlotName = [...templateText.matchAll(TEMPLATE_SLOT_PATTERN)].map((slotMatch) => slotMatch[1]).find((slotName) => typeof valueBySlotName[slotName] !== 'string' || valueBySlotName[slotName] === '');
	return emptySlotName === undefined ? { text: templateText.replace(TEMPLATE_SLOT_PATTERN, (wholeSlot, slotName) => valueBySlotName[slotName]) } : { error: `${moduleName}: the template slot {${emptySlotName}} has no value` };
};

const keyValueLinesOf = (valueByName, indent) =>
	Object.keys(valueByName)
		.sort()
		.filter((propertyName) => isPresentValue(valueByName[propertyName]) && String(valueByName[propertyName]) !== '')
		.map((propertyName) => `${indent}${propertyName}: ${typeof valueByName[propertyName] === 'string' ? valueByName[propertyName] : JSON.stringify(valueByName[propertyName])}`);

const allowListedPropertiesOf = ({ properties, allowNameList }) => allowNameList.reduce((soFar, propertyName) => (isPresentValue(properties[propertyName]) ? { ...soFar, [propertyName]: properties[propertyName] } : soFar), {});

// the distinct lower-case words of some names, camel case and punctuation split, noise words dropped, in first-seen order
const wordListOfText = (text) =>
	String(text === undefined || text === null ? '' : text)
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
		.split(/[^A-Za-z0-9]+/)
		.map((oneWord) => oneWord.toLowerCase())
		.filter((oneWord) => oneWord !== '' && !rendererSettings.noiseWordList.includes(oneWord));
const componentIdeaTextOf = (nameList) => [...new Set(nameList.flatMap(wordListOfText))].join(rendererSettings.componentIdeaSeparator);

const rewrittenValueOf = ({ rule, renderedValue }) => {
	const rewrittenText = (text) => text.replace(new RegExp(rule.patternSource, 'g'), rule.replacementTemplate);
	return typeof renderedValue === 'string' ? rewrittenText(renderedValue) : Array.isArray(renderedValue) ? renderedValue.map((oneElement) => (typeof oneElement === 'string' ? rewrittenText(oneElement) : oneElement)) : renderedValue;
};

const renderedCardNameOf = (card) => (Array.isArray(card.qualifierNames) && card.qualifierNames.length > 0 ? `${card.name} (${card.qualifierNames.join(rendererSettings.qualifierNameSeparator)})` : card.name);

const subjectDataOf = ({ sourceElement, renderingAllowList }) => {
	const subjectMaterial = sourceElement.material || {};
	return allowListedPropertiesOf({ properties: { ...subjectMaterial, componentIdeaList: componentIdeaTextOf([subjectMaterial.name, subjectMaterial.owningConstructName, subjectMaterial.path]) }, allowNameList: renderingAllowList.subject });
};

const candidateDataOf = ({ card, renderingAllowList, renderedProseIdentifierRule }) => {
	const renderedName = renderedCardNameOf(card);
	const allowListed = allowListedPropertiesOf({ properties: { ...card, name: renderedName, componentIdeaList: componentIdeaTextOf([card.domainName, renderedName]) }, allowNameList: renderingAllowList.candidate });
	return renderedProseIdentifierRule === null ? allowListed : Object.keys(allowListed).reduce((soFar, propertyName) => ({ ...soFar, [propertyName]: rewrittenValueOf({ rule: renderedProseIdentifierRule, renderedValue: allowListed[propertyName] }) }), {});
};

const candidateLinesOf = ({ candidateData, seatIndex }) => {
	const className = typeof candidateData.domainName === 'string' ? candidateData.domainName : '';
	const indexLine = filledTemplate(promptText.candidateIndexLineTemplate, { seatNumber: String(seatIndex + 1) });
	const meaningLine = filledTemplate(className === '' ? promptText.meaningLineTemplateWithoutClass : promptText.meaningLineTemplateWithClass, { propertyName: candidateData.name, className });
	const templateError = indexLine.error || meaningLine.error;
	return templateError ? { error: templateError } : { lineList: [indexLine.text, meaningLine.text, ...keyValueLinesOf(candidateData, rendererSettings.candidateLineIndent)] };
};

// identical rendered text is one candidate; the first in pool order is shown
const collapsedPoolOf = (seatDataList) => {
	const memberListByRenderedText = new Map();
	seatDataList.forEach((seatData) => {
		const renderedText = keyValueLinesOf(seatData.candidateData, '').join('\n');
		memberListByRenderedText.set(renderedText, [...(memberListByRenderedText.get(renderedText) || []), seatData]);
	});
	const memberListList = [...memberListByRenderedText.values()];
	return {
		collapsedSeatDataList: memberListList.map((memberList) => memberList[0]),
		cardCollapseList: memberListList
			.filter((memberList) => memberList.length > 1)
			.map((memberList) => ({ renderedStableId: memberList[0].card.stableId, memberStableIdList: memberList.map((seatData) => seatData.card.stableId).sort() }))
			.sort((leftEntry, rightEntry) => byText(leftEntry.renderedStableId, rightEntry.renderedStableId)),
	};
};

const inputRefusalOf = ({ sourceElement, candidatePool, renderingAllowList, blindingNameList, renderedProseIdentifierRule }) => {
	const qualifierFaultIndex = (candidatePool || []).findIndex((oneSeat) => isPlainObject(oneSeat) && isPlainObject(oneSeat.card) && oneSeat.card.qualifierNames !== undefined && oneSeat.card.qualifierNames !== null && (!Array.isArray(oneSeat.card.qualifierNames) || oneSeat.card.qualifierNames.some((oneName) => typeof oneName !== 'string' || oneName.trim() === '')));
	const refusalList = [
		renderedProseIdentifierRule === null || (isPlainObject(renderedProseIdentifierRule) && typeof renderedProseIdentifierRule.patternSource === 'string' && renderedProseIdentifierRule.patternSource !== '' && typeof renderedProseIdentifierRule.replacementTemplate === 'string') ? '' : `renderedProseIdentifierRule ${JSON.stringify(renderedProseIdentifierRule)} is neither null nor { patternSource, replacementTemplate }`,
		isPlainObject(renderingAllowList) && Array.isArray(renderingAllowList.subject) && Array.isArray(renderingAllowList.candidate) && renderingAllowList.subject.length > 0 && renderingAllowList.candidate.length > 0 ? '' : `a renderingAllowList { subject: [...], candidate: [...] } is required, and got ${JSON.stringify(renderingAllowList)}; a pool is rendered by allow-list or not at all`,
		Array.isArray(blindingNameList) && blindingNameList.every((oneName) => typeof oneName === 'string') ? '' : `blindingNameList is required as a list of names, and got ${JSON.stringify(blindingNameList)}`,
		isPlainObject(sourceElement) && typeof sourceElement.name === 'string' && sourceElement.name.trim() !== '' ? '' : 'the source element carries no name; the judge cannot be asked what matches without being told what it is matching',
		Array.isArray(candidatePool) && candidatePool.length > 0 ? '' : 'candidatePool is empty or not a list; a judged question needs at least one candidate',
		Array.isArray(candidatePool) && candidatePool.every((oneSeat) => isPlainObject(oneSeat) && isPlainObject(oneSeat.card) && typeof oneSeat.card.stableId === 'string' && oneSeat.seatReason === rendererSettings.seatReason) ? '' : `every candidatePool seat is { card: { stableId, ... }, seatReason: '${rendererSettings.seatReason}' }`,
		qualifierFaultIndex === -1 ? '' : `candidatePool[${qualifierFaultIndex}] carries qualifierNames ${JSON.stringify(candidatePool[qualifierFaultIndex].card.qualifierNames)}, which is not a list of non-blank names`,
	];
	return refusalList.find((refusalText) => refusalText !== '') || '';
};

const renderQuestion = ({ sourceElement, candidatePool, renderingAllowList, blindingNameList, renderedProseIdentifierRule = null } = {}) => {
	const inputRefusal = inputRefusalOf({ sourceElement, candidatePool, renderingAllowList, blindingNameList, renderedProseIdentifierRule });
	if (inputRefusal) {
		return { error: { message: `${moduleName}: ${inputRefusal}` } };
	}
	const neverRenderedNameList = [...rendererSettings.renderingNeverNameList, ...blindingNameList.filter((oneName) => !rendererSettings.renderingNeverNameList.includes(oneName))];
	const seatDataList = candidatePool.map((oneSeat) => ({ card: oneSeat.card, candidateData: candidateDataOf({ card: oneSeat.card, renderingAllowList, renderedProseIdentifierRule }) }));
	const { collapsedSeatDataList, cardCollapseList } = collapsedPoolOf(seatDataList);
	const candidateLinesList = collapsedSeatDataList.map((seatData, seatIndex) => candidateLinesOf({ candidateData: seatData.candidateData, seatIndex }));
	const templateFault = candidateLinesList.find((candidateLines) => candidateLines.error);
	if (templateFault) {
		return { error: { message: templateFault.error } };
	}
	const subjectData = subjectDataOf({ sourceElement, renderingAllowList });
	const choiceNumberList = collapsedSeatDataList.map((unusedSeatData, seatIndex) => String(seatIndex + 1));
	const lineList = [
		...promptText.subjectLineList,
		...keyValueLinesOf(subjectData, rendererSettings.subjectLineIndent),
		...promptText.candidateListPreambleLineList,
		filledTemplate(rendererSettings.candidateListHeadingLineTemplate, { heading: promptText.candidateListHeadingWord, count: String(collapsedSeatDataList.length) }).text,
		...candidateLinesList.flatMap((candidateLines) => candidateLines.lineList),
		rendererSettings.answerLineTemplate.replace('{choiceList}', choiceNumberList.join(rendererSettings.answerChoiceSeparator)).replace('{abstainChoice}', rendererSettings.abstainChoice).replace('{answerLineSuffix}', promptText.answerLineSuffix),
	];
	const leakedLineName = lineList.map((oneLine) => RENDERED_NAME_PATTERN.exec(oneLine)).filter((nameMatch) => nameMatch !== null).map((nameMatch) => nameMatch[1]).find((renderedName) => neverRenderedNameList.includes(renderedName));
	const choiceQuestion = {
		stateObject: { matchingInstructions: promptText.systemPrompt, sourceElement: subjectData },
		instructionText: rendererSettings.choiceQuestionInstructionText,
		criteriaByChoice: collapsedSeatDataList.reduce((soFar, seatData, seatIndex) => ({ ...soFar, [String(seatIndex + 1)]: seatData.candidateData }), { [rendererSettings.abstainChoice]: rendererSettings.choiceQuestionAbstainText }),
	};
	const leakedQuestionName = [subjectData, ...collapsedSeatDataList.map((seatData) => seatData.candidateData)].flatMap((oneObject) => Object.keys(oneObject)).find((renderedName) => neverRenderedNameList.includes(renderedName));
	const leakedName = leakedLineName || leakedQuestionName;
	if (leakedName !== undefined) {
		return { error: { message: `${moduleName}: the rendered question carries property '${leakedName}', which is on renderingNeverNameList or the hub's blinding list; an identifier never reaches the judge` } };
	}
	const systemPrompt = promptText.systemPrompt;
	const userPrompt = lineList.join('\n');
	return {
		systemPrompt,
		userPrompt,
		promptHash: sha256Hex([promptText.rendererVersion, systemPrompt, userPrompt, rendererSettings.choiceQuestionInstructionText, rendererSettings.choiceQuestionAbstainText].join('\n')),
		renderedPoolStableIdList: collapsedSeatDataList.map((seatData) => seatData.card.stableId),
		renderedPoolNameList: collapsedSeatDataList.map((seatData) => (typeof seatData.card.name === 'string' ? seatData.card.name : null)),
		choiceEnum: [...choiceNumberList, rendererSettings.abstainChoice],
		cardCollapseList,
		qualifiedCardStableIdList: seatDataList.filter((seatData) => seatData.candidateData.name !== undefined && seatData.candidateData.name !== seatData.card.name).map((seatData) => seatData.card.stableId).sort(),
		rendererVersion: promptText.rendererVersion,
		judgePredicateRule: rendererSettings.judgePredicateRule,
		choiceQuestion,
	};
};

module.exports = { renderQuestion, JUDGE_PROMPT_VARIANT_NAME_LIST, moduleName };
