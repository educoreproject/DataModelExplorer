'use strict';

// rosettaSpendLedger — what a Rosetta model call costs, and the line each paid call leaves in the lifetime spend ledger.
// SIBLING: educoreForge lib/spend-ledger/spendPricing.js, spendRecord.js and spendLedger.js. The same price file (rosettaSpendPricing.ini) and the same
// spendLedger-v1 line format, in the same file; only what Rosetta calls is here (no build ledger file, no ledger query, no summary line).
//
//   loadSpendPricing({ pricingFilePath }) → { error } | { spendPricer: { pricingFilePath, priceRowList, priceRowFor({ provider, model }), usdFor({ provider, model, inputTokens, outputTokens }) } }
//   judgeSpendRecordFor({ judgeName, judgeModel, spendCallList, latencyMs, cacheHit, fillingSpendCallList, isDebugClient, spendPricer }) → { error } | { spendRecord }
//   judgeSpendTotalsWith({ judgeSpend, spendRecord }) → judgeSpend; JUDGE_SPEND_TOTAL_SEED is the empty total
//   spendLedgerFor({ recipeName, buildRunStamp, buildStartedAtIso, storeDirPath, bridgeSpendList, embeddingSpendRecordList, spendPricer }) → { error } | { spendLedger }
//   appendLifetimeSpendLedger({ lifetimeLedgerFilePath, spendLedger }, callback(errText, { lifetimeLedgerFilePath }))
//
// AN UNPRICED CALL IS REFUSED, NEVER COUNTED AS FREE: every provider/model a call names must have a [spendPrice_<label>] row with its source and date.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const fs = require('fs');
const path = require('path');
const configFileProcessor = require('qtools-config-file-processor');

const PRICE_SECTION_PREFIX = 'spendPrice_';
const PRICE_ROW_FIELD_LIST = Object.freeze(['provider', 'model', 'inputUsdPerMillionTokens', 'outputUsdPerMillionTokens', 'priceSource', 'priceAsOf']);
const PRICE_ROW_RATE_FIELD_LIST = Object.freeze(['inputUsdPerMillionTokens', 'outputUsdPerMillionTokens']);
const PRICE_AS_OF_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TOKENS_PER_MILLION = 1000000;
const SPEND_CALL_FIELD_LIST = Object.freeze(['provider', 'model', 'inputTokens', 'outputTokens']);
const SPEND_PRICED_BY = Object.freeze({ table: 'spendPricingTable', debug: 'debug', cacheRowPredatesLedger: 'cacheRowPredatesLedger' });
const SPEND_LEDGER_VERSION = 'spendLedger-v1';
const JUDGE_SPEND_LEDGER_FIELD_LIST = Object.freeze(['asked', 'servedFromCache', 'abstained', 'inputTokens', 'outputTokens', 'usd', 'savedUsd', 'savedUsdUnknownCount', 'debugUnitCount', 'usdByProviderModel']);
const EMBEDDING_SPEND_RECORD_FIELD_LIST = Object.freeze(['provider', 'model', 'texts', 'distinctMisses', 'servedFromCache', 'tokens', 'latencyMs']);
const JUDGE_SPEND_TOTAL_SEED = Object.freeze({ inputTokens: 0, outputTokens: 0, usd: 0, savedUsd: 0, savedUsdUnknownCount: 0, debugUnitCount: 0, usdByProviderModel: Object.freeze({}) });
const EMPTY_PROVIDER_MODEL_TOTAL = Object.freeze({ callCount: 0, inputTokens: 0, outputTokens: 0, usd: 0 });

const providerModelNameFor = ({ provider, model }) => `${provider}:${model}`;
const isNonNegativeInteger = (candidate) => Number.isInteger(candidate) && candidate >= 0;
const isNonBlankText = (candidate) => typeof candidate === 'string' && candidate.trim() !== '';
const sumOf = (itemList, memberName) => itemList.reduce((runningTotal, oneItem) => runningTotal + oneItem[memberName], 0);
const sameMemberNames = (candidate, fieldList) => candidate !== null && typeof candidate === 'object' && !Array.isArray(candidate) && JSON.stringify(Object.keys(candidate).sort()) === JSON.stringify(fieldList.slice().sort());

// ================================================================================
// PRICES

const priceRowViolation = ({ sectionName, sectionValue }) => {
	const missingList = PRICE_ROW_FIELD_LIST.filter((fieldName) => sectionValue[fieldName] === undefined || `${sectionValue[fieldName]}`.trim() === '');
	const extraList = Object.keys(sectionValue).filter((fieldName) => !PRICE_ROW_FIELD_LIST.includes(fieldName));
	const badRateName = PRICE_ROW_RATE_FIELD_LIST.find((fieldName) => !Number.isFinite(Number(sectionValue[fieldName])) || Number(sectionValue[fieldName]) < 0);
	const violationList = [
		missingList.length ? `[${sectionName}] lacks ${missingList.join(', ')}` : '',
		!missingList.length && extraList.length ? `[${sectionName}] carries ${extraList.join(', ')}, which is not a price row member (${PRICE_ROW_FIELD_LIST.join(', ')})` : '',
		!missingList.length && !extraList.length && badRateName ? `[${sectionName}].${badRateName} is ${JSON.stringify(sectionValue[badRateName])}, which is not a non-negative number of US dollars per million tokens` : '',
		!missingList.length && !extraList.length && !badRateName && !PRICE_AS_OF_PATTERN.test(`${sectionValue.priceAsOf}`) ? `[${sectionName}].priceAsOf is ${JSON.stringify(sectionValue.priceAsOf)}; it is the date the price was read, YYYY-MM-DD` : '',
	];
	return violationList.find((violationText) => violationText !== '') || '';
};

const loadSpendPricing = ({ pricingFilePath } = {}) => {
	if (!isNonBlankText(pricingFilePath)) {
		return { error: `${moduleName}: pricingFilePath is ${JSON.stringify(pricingFilePath)}. It names the spend pricing ini; there is no default` };
	}
	if (!fs.existsSync(pricingFilePath)) {
		return { error: `${moduleName}: no spend pricing file at ${pricingFilePath}. Every judge and embedding call is priced from it; a run cannot be priced without it` };
	}
	const wholePricingConfig = configFileProcessor.getConfig(pricingFilePath) || {};
	const sectionNameList = Object.keys(wholePricingConfig).filter((sectionName) => sectionName.indexOf(PRICE_SECTION_PREFIX) === 0);
	if (!sectionNameList.length) {
		return { error: `${moduleName}: ${pricingFilePath} has no [${PRICE_SECTION_PREFIX}<label>] section; it prices nothing` };
	}
	const violationList = sectionNameList.map((sectionName) => priceRowViolation({ sectionName, sectionValue: wholePricingConfig[sectionName] })).filter((violationText) => violationText !== '');
	if (violationList.length) {
		return { error: `${moduleName}: ${pricingFilePath}: ${violationList.join('; ')}` };
	}
	const priceRowList = sectionNameList.map((sectionName) => {
		const sectionValue = wholePricingConfig[sectionName];
		return Object.freeze({
			sectionName,
			provider: `${sectionValue.provider}`.trim(),
			model: `${sectionValue.model}`.trim(),
			inputUsdPerMillionTokens: Number(sectionValue.inputUsdPerMillionTokens),
			outputUsdPerMillionTokens: Number(sectionValue.outputUsdPerMillionTokens),
			priceSource: `${sectionValue.priceSource}`.trim(),
			priceAsOf: `${sectionValue.priceAsOf}`.trim(),
		});
	});
	const priceRowByProviderModelName = {};
	const duplicateList = [];
	priceRowList.forEach((priceRow) => {
		const providerModelName = providerModelNameFor(priceRow);
		if (priceRowByProviderModelName[providerModelName] !== undefined) {
			duplicateList.push(`${providerModelName} in [${priceRowByProviderModelName[providerModelName].sectionName}] and [${priceRow.sectionName}]`);
			return;
		}
		priceRowByProviderModelName[providerModelName] = priceRow;
	});
	if (duplicateList.length) {
		return { error: `${moduleName}: ${pricingFilePath} prices the same provider/model twice (${duplicateList.join('; ')}); one price per model` };
	}
	const priceRowFor = ({ provider, model }) => {
		const priceRow = priceRowByProviderModelName[providerModelNameFor({ provider, model })];
		return priceRow === undefined
			? { error: `${moduleName}: ${providerModelNameFor({ provider, model })} has no price in ${pricingFilePath} (priced: ${Object.keys(priceRowByProviderModelName).sort().join(', ')}). Add a [${PRICE_SECTION_PREFIX}<label>] row with its source and date; an unpriced call is refused, never counted as free` }
			: { priceRow };
	};
	const usdFor = ({ provider, model, inputTokens, outputTokens }) => {
		if (!isNonNegativeInteger(inputTokens) || !isNonNegativeInteger(outputTokens)) {
			return { error: `${moduleName}: ${providerModelNameFor({ provider, model })} was handed inputTokens ${JSON.stringify(inputTokens)} / outputTokens ${JSON.stringify(outputTokens)}; both are non-negative integers` };
		}
		const found = priceRowFor({ provider, model });
		return found.error ? { error: found.error } : { usd: (inputTokens * found.priceRow.inputUsdPerMillionTokens + outputTokens * found.priceRow.outputUsdPerMillionTokens) / TOKENS_PER_MILLION };
	};
	return { spendPricer: Object.freeze({ pricingFilePath, priceRowList: Object.freeze(priceRowList), priceRowFor, usdFor }) };
};

// ================================================================================
// ONE JUDGMENT'S SPEND

const spendCallListViolation = (spendCallList) => {
	if (!Array.isArray(spendCallList) || spendCallList.length === 0) {
		return `spendCallList is ${JSON.stringify(spendCallList)}; a fresh answer names every paid call it made ([{ ${SPEND_CALL_FIELD_LIST.join(', ')} }], at least one)`;
	}
	const faultList = spendCallList
		.map((oneCall, callIndex) => {
			if (!sameMemberNames(oneCall, SPEND_CALL_FIELD_LIST)) {
				return `[${callIndex}] ${JSON.stringify(oneCall)} is not exactly { ${SPEND_CALL_FIELD_LIST.join(', ')} }`;
			}
			return !isNonBlankText(oneCall.provider) || !isNonBlankText(oneCall.model) || !isNonNegativeInteger(oneCall.inputTokens) || !isNonNegativeInteger(oneCall.outputTokens) ? `[${callIndex}] ${JSON.stringify(oneCall)} needs a provider, a model and non-negative integer token counts` : '';
		})
		.filter((faultText) => faultText !== '');
	return faultList.length ? `spendCallList ${faultList.join('; ')}` : '';
};

const pricedCallListFor = ({ spendCallList, spendPricer }) => {
	const pricedCallList = [];
	const firstFault = spendCallList.reduce((faultSoFar, oneCall) => {
		if (faultSoFar) {
			return faultSoFar;
		}
		const priced = spendPricer.usdFor(oneCall);
		if (priced.error) {
			return priced.error;
		}
		pricedCallList.push({ provider: oneCall.provider, model: oneCall.model, inputTokens: oneCall.inputTokens, outputTokens: oneCall.outputTokens, usd: priced.usd });
		return '';
	}, '');
	return firstFault ? { error: firstFault } : { pricedCallList };
};

const judgeSpendRecordFor = ({ judgeName, judgeModel, spendCallList, latencyMs, cacheHit, fillingSpendCallList, isDebugClient, spendPricer }) => {
	if (!isNonBlankText(judgeName) || !isNonBlankText(judgeModel)) {
		return { error: `${moduleName}: the judge names provider ${JSON.stringify(judgeName)} / model ${JSON.stringify(judgeModel)}; a spend record is filed under the judge's name and identity` };
	}
	const identity = { provider: judgeName, model: judgeModel };
	if (isDebugClient) {
		return { spendRecord: { ...identity, inputTokens: 0, outputTokens: 0, latencyMs: isNonNegativeInteger(latencyMs) ? latencyMs : null, cacheHit: false, usd: 0, savedUsd: null, pricedBy: SPEND_PRICED_BY.debug, callList: [] } };
	}
	if (!spendPricer || typeof spendPricer.usdFor !== 'function') {
		return { error: `${moduleName}: no spendPricer for judge ${judgeModel}; every real judgment is priced` };
	}
	if (cacheHit) {
		if (fillingSpendCallList === null || fillingSpendCallList === undefined) {
			return { spendRecord: { ...identity, inputTokens: 0, outputTokens: 0, latencyMs: null, cacheHit: true, usd: 0, savedUsd: null, pricedBy: SPEND_PRICED_BY.cacheRowPredatesLedger, callList: [] } };
		}
		const fillingViolation = spendCallListViolation(fillingSpendCallList);
		if (fillingViolation) {
			return { error: `${moduleName}: the cache row's filling ${fillingViolation}` };
		}
		const pricedFilling = pricedCallListFor({ spendCallList: fillingSpendCallList, spendPricer });
		return pricedFilling.error ? { error: pricedFilling.error } : { spendRecord: { ...identity, inputTokens: 0, outputTokens: 0, latencyMs: null, cacheHit: true, usd: 0, savedUsd: sumOf(pricedFilling.pricedCallList, 'usd'), pricedBy: SPEND_PRICED_BY.table, callList: [] } };
	}
	const callViolation = spendCallListViolation(spendCallList);
	if (callViolation) {
		return { error: `${moduleName}: judge ${judgeModel} answered without its spend: ${callViolation}` };
	}
	if (!isNonNegativeInteger(latencyMs)) {
		return { error: `${moduleName}: judge ${judgeModel} answered with latencyMs ${JSON.stringify(latencyMs)}; a live answer carries the milliseconds its metering wrapper measured` };
	}
	const pricedLive = pricedCallListFor({ spendCallList, spendPricer });
	if (pricedLive.error) {
		return { error: pricedLive.error };
	}
	const { pricedCallList } = pricedLive;
	return { spendRecord: { ...identity, inputTokens: sumOf(pricedCallList, 'inputTokens'), outputTokens: sumOf(pricedCallList, 'outputTokens'), latencyMs, cacheHit: false, usd: sumOf(pricedCallList, 'usd'), savedUsd: null, pricedBy: SPEND_PRICED_BY.table, callList: pricedCallList } };
};

const addedProviderModelTotal = (previous = EMPTY_PROVIDER_MODEL_TOTAL, added) => ({ callCount: previous.callCount + added.callCount, inputTokens: previous.inputTokens + added.inputTokens, outputTokens: previous.outputTokens + added.outputTokens, usd: previous.usd + added.usd });

const judgeSpendTotalsWith = ({ judgeSpend, spendRecord }) => {
	const usdByProviderModel = spendRecord.callList.reduce((soFar, oneCall) => ({ ...soFar, [providerModelNameFor(oneCall)]: addedProviderModelTotal(soFar[providerModelNameFor(oneCall)], { ...oneCall, callCount: 1 }) }), { ...judgeSpend.usdByProviderModel });
	return {
		...judgeSpend,
		inputTokens: judgeSpend.inputTokens + spendRecord.inputTokens,
		outputTokens: judgeSpend.outputTokens + spendRecord.outputTokens,
		usd: judgeSpend.usd + spendRecord.usd,
		savedUsd: judgeSpend.savedUsd + (spendRecord.savedUsd === null ? 0 : spendRecord.savedUsd),
		savedUsdUnknownCount: judgeSpend.savedUsdUnknownCount + (spendRecord.cacheHit && spendRecord.savedUsd === null ? 1 : 0),
		debugUnitCount: judgeSpend.debugUnitCount + (spendRecord.pricedBy === SPEND_PRICED_BY.debug ? 1 : 0),
		usdByProviderModel,
	};
};

// ================================================================================
// THE LEDGER LINE

const mergedUsdByProviderModel = (leftMap, rightMap) => Object.keys(rightMap).reduce((soFar, providerModelName) => ({ ...soFar, [providerModelName]: addedProviderModelTotal(soFar[providerModelName], rightMap[providerModelName]) }), { ...leftMap });

const spendLedgerFor = ({ recipeName, buildRunStamp, buildStartedAtIso, storeDirPath, bridgeSpendList, embeddingSpendRecordList, spendPricer }) => {
	if (!Array.isArray(bridgeSpendList) || !Array.isArray(embeddingSpendRecordList)) {
		return { error: `${moduleName}: bridgeSpendList and embeddingSpendRecordList are lists (empty when nothing was judged or embedded)` };
	}
	const unledgerableBridge = bridgeSpendList.find((oneBridge) => !oneBridge.judgeSpend || JUDGE_SPEND_LEDGER_FIELD_LIST.some((fieldName) => oneBridge.judgeSpend[fieldName] === undefined));
	if (unledgerableBridge !== undefined) {
		return { error: `${moduleName}: bridge ${unledgerableBridge.bridgeName} reported judgeSpend ${JSON.stringify(unledgerableBridge.judgeSpend)}, which lacks the ledger's members (${JUDGE_SPEND_LEDGER_FIELD_LIST.join(', ')})` };
	}
	const malformedEmbedding = embeddingSpendRecordList.find((oneRecord) => !sameMemberNames(oneRecord, EMBEDDING_SPEND_RECORD_FIELD_LIST));
	if (malformedEmbedding !== undefined) {
		return { error: `${moduleName}: embedding spend record ${JSON.stringify(malformedEmbedding)} is not exactly { ${EMBEDDING_SPEND_RECORD_FIELD_LIST.join(', ')} }` };
	}
	const pricedEmbeddingList = embeddingSpendRecordList.map((oneRecord) => ({ ...oneRecord, priced: spendPricer.usdFor({ provider: oneRecord.provider, model: oneRecord.model, inputTokens: oneRecord.tokens, outputTokens: 0 }) }));
	const unpricedEmbedding = pricedEmbeddingList.find((oneRecord) => oneRecord.priced.error);
	if (unpricedEmbedding !== undefined) {
		return { error: unpricedEmbedding.priced.error };
	}
	const bridgeList = bridgeSpendList.map((oneBridge) => ({ bridgeName: oneBridge.bridgeName, pairKey: oneBridge.pairKey, ...JUDGE_SPEND_LEDGER_FIELD_LIST.reduce((soFar, fieldName) => ({ ...soFar, [fieldName]: oneBridge.judgeSpend[fieldName] }), {}) }));
	const embeddingByProviderModel = pricedEmbeddingList.reduce((soFar, oneRecord) => {
		const providerModelName = providerModelNameFor(oneRecord);
		const previous = soFar[providerModelName] || { provider: oneRecord.provider, model: oneRecord.model, batchCount: 0, texts: 0, distinctMisses: 0, servedFromCache: 0, tokens: 0, latencyMs: 0, usd: 0 };
		return { ...soFar, [providerModelName]: { ...previous, batchCount: previous.batchCount + 1, texts: previous.texts + oneRecord.texts, distinctMisses: previous.distinctMisses + oneRecord.distinctMisses, servedFromCache: previous.servedFromCache + oneRecord.servedFromCache, tokens: previous.tokens + oneRecord.tokens, latencyMs: previous.latencyMs + (oneRecord.latencyMs === null ? 0 : oneRecord.latencyMs), usd: previous.usd + oneRecord.priced.usd } };
	}, {});
	const embeddingList = Object.keys(embeddingByProviderModel).sort().map((providerModelName) => embeddingByProviderModel[providerModelName]);
	const judgeUsd = sumOf(bridgeList, 'usd');
	const embeddingUsd = sumOf(embeddingList, 'usd');
	const judgeUsdByProviderModel = bridgeList.reduce((soFar, oneBridge) => mergedUsdByProviderModel(soFar, oneBridge.usdByProviderModel), {});
	const embeddingUsdByProviderModel = embeddingList.reduce((soFar, oneEmbedding) => ({ ...soFar, [providerModelNameFor(oneEmbedding)]: { callCount: oneEmbedding.batchCount, inputTokens: oneEmbedding.tokens, outputTokens: 0, usd: oneEmbedding.usd } }), {});
	return {
		spendLedger: {
			spendLedgerVersion: SPEND_LEDGER_VERSION,
			recipeName,
			buildRunStamp,
			buildStartedAtIso,
			storeDirPath,
			pricingFilePath: spendPricer.pricingFilePath,
			priceRowList: spendPricer.priceRowList.map(({ provider, model, inputUsdPerMillionTokens, outputUsdPerMillionTokens, priceSource, priceAsOf }) => ({ provider, model, inputUsdPerMillionTokens, outputUsdPerMillionTokens, priceSource, priceAsOf })),
			bridgeList,
			embeddingList,
			totals: {
				judgeUsd,
				embeddingUsd,
				usd: judgeUsd + embeddingUsd,
				savedUsd: sumOf(bridgeList, 'savedUsd'),
				savedUsdUnknownCount: sumOf(bridgeList, 'savedUsdUnknownCount'),
				asked: sumOf(bridgeList, 'asked'),
				servedFromCache: sumOf(bridgeList, 'servedFromCache'),
				debugUnitCount: sumOf(bridgeList, 'debugUnitCount'),
				usdByProviderModel: mergedUsdByProviderModel(judgeUsdByProviderModel, embeddingUsdByProviderModel),
			},
		},
	};
};

// the one line the lifetime ledger keeps of a spend ledger: what the daily ceilings read back
const lifetimeLineFor = (spendLedger) => ({
	spendLedgerVersion: spendLedger.spendLedgerVersion,
	recipeName: spendLedger.recipeName,
	buildRunStamp: spendLedger.buildRunStamp,
	buildStartedAtIso: spendLedger.buildStartedAtIso,
	storeDirPath: spendLedger.storeDirPath,
	usd: spendLedger.totals.usd,
	judgeUsd: spendLedger.totals.judgeUsd,
	embeddingUsd: spendLedger.totals.embeddingUsd,
	savedUsd: spendLedger.totals.savedUsd,
	savedUsdUnknownCount: spendLedger.totals.savedUsdUnknownCount,
	usdByProviderModel: spendLedger.totals.usdByProviderModel,
});

const appendLifetimeSpendLedger = ({ lifetimeLedgerFilePath, spendLedger }, callback) => {
	if (!isNonBlankText(lifetimeLedgerFilePath)) {
		callback(`${moduleName}: lifetimeLedgerFilePath is ${JSON.stringify(lifetimeLedgerFilePath)}; there is no default`);
		return;
	}
	if (!fs.existsSync(path.dirname(lifetimeLedgerFilePath))) {
		callback(`${moduleName}: the directory of ${lifetimeLedgerFilePath} does not exist; the lifetime ledger is never created somewhere nobody prepared`);
		return;
	}
	fs.appendFile(lifetimeLedgerFilePath, `${JSON.stringify(lifetimeLineFor(spendLedger))}\n`, { flag: 'a' }, (appendError) => callback(appendError ? `${moduleName}: appending to ${lifetimeLedgerFilePath}: ${appendError.message}` : '', { lifetimeLedgerFilePath }));
};

module.exports = { loadSpendPricing, judgeSpendRecordFor, judgeSpendTotalsWith, spendLedgerFor, appendLifetimeSpendLedger, spendCallListViolation, JUDGE_SPEND_TOTAL_SEED, SPEND_PRICED_BY, SPEND_LEDGER_VERSION, moduleName };
