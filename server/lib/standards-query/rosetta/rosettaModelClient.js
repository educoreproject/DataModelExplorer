'use strict';

// rosettaModelClient — Rosetta's one way to ask an Anthropic model a forced-tool question, on the website's own @anthropic-ai/sdk.
// SIBLING: educoreForge apps/graph-builder/apps/bridge-maker/lib/llmClient.js (its rerank and callForcedTool, nothing else).
//
//   createRosettaModelClient({ configFilePath, wireModel, componentOverrides? }) → { error } | { judgeClient }
//     configFilePath: an ini whose [anthropicAi] gives apiKey and maxTokens (and model, which wireModel overrides). Every one is required; a credential is never echoed.
//     componentOverrides.fetch: THE TEST SEAM, the SDK's own fetch option. A test answers with Response objects (or rejects, for a dropped connection) and drives the
//       real retry loop below; production never passes it.
//   judgeClient: { name, wireModel, model, judgeConfig: { temperaturePolicy, maxTokens }, rerank, callForcedTool }
//     model is the namespaced identity 'anthropic:<wireModel>' that keys the judgment cache; wireModel is the name on the wire.
//   rerank({ systemPrompt, userPrompt, choiceEnum, predicateRule, toolCandidateNoun, maxRetries }, callback(errText, answer)): one judgment with the select_candidate tool
//     answer: { choice, model, attempts, category, rationale, predicate, sourceElementIdeaList, candidateIdeaList, sortedCandidateList, ideaCoverage, judgeSummary: null, usage, spendCallList, stopReason, retryReasons }
//   callForcedTool({ systemPrompt, userPrompt, tool, maxTokens, maxRetries }, callback(errText, { toolInput, stopReason, model, attempts, usage, spendCallList, retryReasons }))
//     toolInput is null when the answer was cut at max_tokens or carries no call of the tool.
//
// A FAILED ATTEMPT IS SPELLED FROM THE SDK'S ERROR CLASS (rosettaModelClientSettings.json faultTextFormBySdkErrorName), and those spellings are what the judge's vendor
// fault table and the guarded call's unbilled pattern read. A 200 is accepted only with usage that can be priced: every paid call is in spendCallList, even one a
// later attempt replaces. maxRetries counts attempts, and is never defaulted.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const fs = require('fs');
const configFileProcessor = require('qtools-config-file-processor');
const AnthropicSdk = require('@anthropic-ai/sdk');
const clientSettings = require('./rosettaModelClientSettings.json');
const judgeToolData = require('./rosettaJudgeTool.json');

const Anthropic = AnthropicSdk.default || AnthropicSdk;
const TEMPERATURE_ACCEPTING_MODEL_PATTERN = new RegExp(clientSettings.temperatureAcceptingModelPattern);
const STOP_REASON_MAX_TOKENS = 'max_tokens';
const TOOL_USE_BLOCK_TYPE = 'tool_use';
const TEXT_BLOCK_TYPE = 'text';
const ABSTAIN_CHOICE = 'NONE';
const SELECT_TOOL = judgeToolData.selectCandidateTool;
const OFFERED_CATEGORY_LIST = Object.freeze(SELECT_TOOL.input_schema.properties.category.enum.slice());
const OFFERED_PREDICATE_LIST = Object.freeze(SELECT_TOOL.input_schema.properties.predicate.enum.slice());
const SDK_ERROR_NAME_LIST = Object.freeze(['APIConnectionTimeoutError', 'APIConnectionError', 'APIError']); // most specific first: a timeout is a connection error, and both are API errors

const isNonBlankText = (candidate) => typeof candidate === 'string' && candidate.trim() !== '';
const isNonNegativeInteger = (candidate) => Number.isInteger(candidate) && candidate >= 0;
const filledText = (templateText, fillByName) => Object.keys(fillByName).reduce((soFar, fillName) => soFar.split(`{${fillName}}`).join(fillByName[fillName]), templateText);

// the select_candidate tool for one question: the stored schema with this question's choices and this hub's noun, member order untouched
const selectToolFor = ({ choiceEnum, toolCandidateNoun }) => {
	const tool = JSON.parse(JSON.stringify(SELECT_TOOL));
	tool.description = filledText(tool.description, { toolCandidateNoun });
	tool.input_schema.properties.choice.enum = choiceEnum.slice();
	return tool;
};

// what one failed attempt is called, from the SDK's error class
const faultTextOf = (sdkError) => {
	const sdkErrorName = SDK_ERROR_NAME_LIST.find((errorName) => sdkError instanceof Anthropic[errorName]);
	if (sdkErrorName === undefined) {
		return `${clientSettings.answerNotJsonText}: ${sdkError && sdkError.message}`; // the SDK read a body it could not parse
	}
	const vendorMessage = sdkError.error && sdkError.error.error && sdkError.error.error.message ? sdkError.error.error.message : `status ${sdkError.status}`;
	const causeText = sdkError.cause && sdkError.cause.message ? sdkError.cause.message : sdkError.message;
	return filledText(clientSettings.faultTextFormBySdkErrorName[sdkErrorName], { status: String(sdkError.status), message: sdkErrorName === 'APIError' ? vendorMessage : causeText });
};

const isRetriableFault = (sdkError) => !(sdkError instanceof Anthropic.APIError) || sdkError instanceof Anthropic.APIConnectionError || sdkError.status === 429 || (sdkError.status >= 500 && sdkError.status <= 599);

const toolBlockOf = (message, toolName) => (Array.isArray(message.content) ? message.content.find((contentBlock) => contentBlock && contentBlock.type === TOOL_USE_BLOCK_TYPE && contentBlock.name === toolName) : undefined);

// the old client's reading of a choice: the tool's choice when it is offered, else what the text says (a forced tool makes the text path rare; it is kept so an answer reads as it always did)
const choiceOf = (message, choiceEnum) => {
	const isOffered = (candidateChoice) => choiceEnum.includes(`${candidateChoice}`);
	const toolBlock = toolBlockOf(message, SELECT_TOOL.name);
	if (toolBlock && toolBlock.input && isOffered(toolBlock.input.choice)) {
		return `${toolBlock.input.choice}`;
	}
	const answerText = (Array.isArray(message.content) ? message.content : []).filter((contentBlock) => contentBlock && contentBlock.type === TEXT_BLOCK_TYPE && typeof contentBlock.text === 'string').map((contentBlock) => contentBlock.text).join(' ');
	const quotedChoice = answerText.match(/"choice"\s*:\s*"?([A-Za-z0-9_]+)"?/);
	if (quotedChoice && isOffered(quotedChoice[1])) {
		return quotedChoice[1];
	}
	if (/\bNONE\b/.test(answerText) && isOffered(ABSTAIN_CHOICE)) {
		return ABSTAIN_CHOICE;
	}
	return (answerText.match(/\d+/g) || []).find(isOffered) || null;
};

const judgmentFieldsOf = (message) => {
	const toolBlock = toolBlockOf(message, SELECT_TOOL.name);
	const toolInput = (toolBlock && toolBlock.input) || {};
	return {
		category: OFFERED_CATEGORY_LIST.includes(toolInput.category) ? toolInput.category : undefined,
		rationale: isNonBlankText(toolInput.rationale) ? toolInput.rationale : undefined,
		predicate: OFFERED_PREDICATE_LIST.includes(toolInput.predicate) ? toolInput.predicate : undefined,
		sourceElementIdeaList: Array.isArray(toolInput.sourceElementIdeaList) ? toolInput.sourceElementIdeaList.map((oneEntry) => `${oneEntry}`) : undefined,
		candidateIdeaList: Array.isArray(toolInput.candidateIdeaList) ? toolInput.candidateIdeaList : undefined,
		sortedCandidateList: Array.isArray(toolInput.sortedCandidateList) ? toolInput.sortedCandidateList.map((oneEntry) => `${oneEntry}`) : undefined,
		ideaCoverage: toolInput.ideaCoverage !== null && typeof toolInput.ideaCoverage === 'object' ? toolInput.ideaCoverage : undefined,
	};
};

const usageOf = (message) => (message.usage ? { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens } : null);
const stopReasonOf = (message) => (message.stop_reason !== undefined ? message.stop_reason : null);

// ================================================================================
// CONSTRUCTION

const judgeSettingsRead = ({ configFilePath, wireModel }) => {
	if (!isNonBlankText(configFilePath) || !fs.existsSync(configFilePath)) {
		return { error: `${moduleName}: no judge credential file at ${JSON.stringify(configFilePath)}; it is an ini with [anthropicAi] apiKey and maxTokens` };
	}
	const anthropicSection = (configFileProcessor.getConfig(configFilePath) || {}).anthropicAi || {};
	const chosenWireModel = wireModel || anthropicSection.model;
	const maxTokens = Number(anthropicSection.maxTokens);
	const faultList = [
		isNonBlankText(anthropicSection.apiKey) ? '' : 'apiKey',
		isNonBlankText(chosenWireModel) ? '' : 'model (or a wireModel from the caller)',
		Number.isInteger(maxTokens) && maxTokens > 0 ? '' : 'maxTokens (a positive integer)',
	].filter(Boolean);
	if (faultList.length) {
		return { error: `${moduleName}: [anthropicAi] in ${configFilePath} lacks ${faultList.join(', ')}; there is no default` };
	}
	if (chosenWireModel.indexOf(`${clientSettings.providerName}${clientSettings.modelNamespaceSeparator}`) === 0) {
		return { error: `${moduleName}: the wire model '${chosenWireModel}' carries the namespace prefix '${clientSettings.providerName}${clientSettings.modelNamespaceSeparator}'; give the bare Anthropic model name` };
	}
	return { apiCredential: anthropicSection.apiKey, wireModel: chosenWireModel, maxTokens };
};

const createRosettaModelClient = ({ configFilePath, wireModel, componentOverrides = {} } = {}) => {
	const settingsRead = judgeSettingsRead({ configFilePath, wireModel });
	if (settingsRead.error) {
		return { error: settingsRead.error };
	}
	const sdkClient = new Anthropic({ apiKey: settingsRead.apiCredential, maxRetries: 0, timeout: clientSettings.requestTimeoutMilliseconds, ...(componentOverrides.fetch ? { fetch: componentOverrides.fetch } : {}) });
	const namespacedModel = `${clientSettings.providerName}${clientSettings.modelNamespaceSeparator}${settingsRead.wireModel}`;
	const takesTemperature = TEMPERATURE_ACCEPTING_MODEL_PATTERN.test(settingsRead.wireModel);
	const judgeConfig = Object.freeze({ temperaturePolicy: takesTemperature ? 'zero' : 'omitted', maxTokens: settingsRead.maxTokens });
	const waitBeforeAttempt = (attemptIndex) => clientSettings.backoffMillisecondsList[Math.min(attemptIndex, clientSettings.backoffMillisecondsList.length - 1)];

	const payloadFor = ({ systemPrompt, userPrompt, tool, maxTokens }) => ({
		model: settingsRead.wireModel,
		max_tokens: maxTokens,
		system: systemPrompt,
		messages: [{ role: 'user', content: userPrompt }],
		tools: [tool],
		tool_choice: { type: 'tool', name: tool.name },
		...(takesTemperature ? { temperature: 0 } : {}),
	});

	// attempts one after another; readAnswer(message) → { refusalText } | { incompleteReasonText } | { answerOf({ attempts, spendCallList, retryReasons }) }
	const askWithRetries = ({ payload, maxRetries, callerName, readAnswer }, callback) => {
		const retryReasons = [];
		const spendCallList = [];
		const tryAttempt = (attemptIndex) => {
			const retryLater = (reasonText) => {
				retryReasons.push(`${reasonText} (attempt ${attemptIndex + 1})`);
				setTimeout(() => tryAttempt(attemptIndex + 1), waitBeforeAttempt(attemptIndex + 1));
			};
			const hasAnotherAttempt = attemptIndex + 1 < maxRetries;
			const onFault = (sdkError) => {
				const faultText = faultTextOf(sdkError);
				if (isRetriableFault(sdkError) && hasAnotherAttempt) {
					retryLater(`transport: ${faultText}`);
					return;
				}
				callback(sdkError instanceof Anthropic.APIError && !(sdkError instanceof Anthropic.APIConnectionError) ? `${moduleName}.${callerName} ${faultText}` : `${moduleName}.${callerName} failed after ${attemptIndex + 1} attempts: ${faultText}`);
			};
			const onMessage = (message) => {
				if (message === null || typeof message !== 'object' || Array.isArray(message)) {
					onFault(new SyntaxError(`the body is ${typeof message}`));
					return;
				}
				const wireUsage = message.usage || {};
				if (!isNonNegativeInteger(wireUsage.input_tokens) || !isNonNegativeInteger(wireUsage.output_tokens)) {
					callback(`${moduleName}.${callerName}: ${filledText(clientSettings.unpriceableUsageText, { usage: JSON.stringify(message.usage) })} (attempt ${attemptIndex + 1})`);
					return;
				}
				spendCallList.push({ provider: clientSettings.providerName, model: settingsRead.wireModel, inputTokens: wireUsage.input_tokens, outputTokens: wireUsage.output_tokens });
				const reading = readAnswer(message);
				if (reading.refusalText) {
					callback(`${moduleName}.${callerName}: ${reading.refusalText}`);
					return;
				}
				if (reading.incompleteReasonText && hasAnotherAttempt) {
					retryLater(`judgmentIncomplete: ${reading.incompleteReasonText}`);
					return;
				}
				callback('', reading.answerOf({ attempts: attemptIndex + 1, spendCallList, retryReasons }));
			};
			sdkClient.messages.create(payload).then(onMessage, onFault);
		};
		tryAttempt(0);
	};

	const callForcedTool = ({ systemPrompt, userPrompt, tool, maxTokens, maxRetries } = {}, callback) => {
		const faultList = [
			isNonBlankText(systemPrompt) ? '' : 'systemPrompt (non-empty text)',
			isNonBlankText(userPrompt) ? '' : 'userPrompt (non-empty text)',
			tool && isNonBlankText(tool.name) && tool.input_schema && typeof tool.input_schema === 'object' ? '' : 'tool ({ name, input_schema })',
			Number.isInteger(maxTokens) && maxTokens > 0 ? '' : 'maxTokens (a positive integer; there is no default)',
			Number.isInteger(maxRetries) && maxRetries > 0 ? '' : 'maxRetries (a positive integer; there is no default)',
		].filter(Boolean);
		if (faultList.length) {
			callback(`${moduleName}.callForcedTool: absent or bad: ${faultList.join(', ')}`);
			return;
		}
		const readToolCall = (message) => {
			const toolBlock = toolBlockOf(message, tool.name);
			const toolInput = stopReasonOf(message) !== STOP_REASON_MAX_TOKENS && toolBlock && toolBlock.input && typeof toolBlock.input === 'object' ? toolBlock.input : null;
			return { answerOf: ({ attempts, spendCallList, retryReasons }) => ({ toolInput, stopReason: stopReasonOf(message), model: namespacedModel, attempts, usage: usageOf(message), spendCallList, retryReasons }) };
		};
		askWithRetries({ payload: payloadFor({ systemPrompt, userPrompt, tool, maxTokens }), maxRetries, callerName: 'callForcedTool', readAnswer: readToolCall }, callback);
	};

	const rerank = ({ systemPrompt, userPrompt, choiceEnum, predicateRule, toolCandidateNoun, maxRetries } = {}, callback) => {
		const faultList = [
			predicateRule === judgeToolData.predicateRule ? '' : `predicateRule ${JSON.stringify(predicateRule)} (only ${judgeToolData.predicateRule} has a tool)`,
			isNonBlankText(toolCandidateNoun) ? '' : 'toolCandidateNoun (the hub names its candidates)',
			Array.isArray(choiceEnum) && choiceEnum.length > 0 ? '' : 'choiceEnum',
			Number.isInteger(maxRetries) && maxRetries > 0 ? '' : 'maxRetries (a positive integer; there is no default)',
		].filter(Boolean);
		if (faultList.length) {
			callback(`${moduleName}.rerank: absent or bad: ${faultList.join(', ')}`);
			return;
		}
		const readJudgment = (message) => {
			const choice = choiceOf(message, choiceEnum);
			if (choice === null) {
				return { refusalText: clientSettings.noChoiceText };
			}
			const judgmentFields = judgmentFieldsOf(message);
			const wasCut = stopReasonOf(message) === STOP_REASON_MAX_TOKENS;
			const isIncomplete = judgmentFields.category === undefined || judgmentFields.rationale === undefined || judgmentFields.predicate === undefined || wasCut;
			const presenceText = (fieldName) => `${fieldName} ${judgmentFields[fieldName] === undefined ? 'missing' : 'ok'}`;
			return {
				incompleteReasonText: !isIncomplete ? '' : wasCut ? 'stop_reason max_tokens (tool JSON truncated)' : ['category', 'rationale', 'predicate'].map(presenceText).join(', '),
				answerOf: ({ attempts, spendCallList, retryReasons }) => ({ choice, model: namespacedModel, attempts, ...judgmentFields, judgeSummary: null, usage: usageOf(message), spendCallList, stopReason: stopReasonOf(message), retryReasons }),
			};
		};
		askWithRetries({ payload: payloadFor({ systemPrompt, userPrompt, tool: selectToolFor({ choiceEnum, toolCandidateNoun }), maxTokens: settingsRead.maxTokens }), maxRetries, callerName: 'rerank', readAnswer: readJudgment }, callback);
	};

	return { judgeClient: Object.freeze({ name: clientSettings.providerName, wireModel: settingsRead.wireModel, model: namespacedModel, judgeConfig, rerank, callForcedTool }) };
};

module.exports = { createRosettaModelClient, selectToolFor, moduleName };
