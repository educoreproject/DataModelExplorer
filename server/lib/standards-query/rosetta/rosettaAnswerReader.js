'use strict';

// rosettaAnswerReader — one rendered question to one judgment: the judgment cache first, then the judge, its answer checked, one bounded re-ask for a fault of form,
// the answer cached and every attempt in the forensic trail, each priced.
// SIBLING: educoreForge lib/bridge-framework/judgeComponent.js (judgeOne), less what Rosetta never uses: the debug judge, a judge summary, the judge-config cache
// digest and stale-hit supersession (Rosetta's cache records none, so a stale hit is refused).
//
//   judgeOne({ question, judgeClient, judgmentCache, matchForensics, budget, pairKey, generation, reaskPromptRefusalFor, spendPricer }, callback(errText, judgment))
//     question: rosettaMeaningRenderer.renderQuestion's answer, with toolCandidateNoun. judgeClient: rosettaModelClient's judgeClient (or the engine's metered wrap of it).
//     judgmentCache: { getJudgment({ promptHash, model, rendererVersion }, done), putJudgment({ ...address, generation, judgment, fillingSpendCallList }, done(err, { alreadyPresent })) }
//     matchForensics: { appendRecord({ pairKey, generation, record }, done) }. budget: { maxJudgmentCount, judgmentCountSoFar }, counted here.
//     reaskPromptRefusalFor(userPrompt) → '' | why the re-ask may not be sent. spendPricer: rosettaSpendLedger's.
//   judgment: { chosenCardStableId (null for NONE), choice, category, reportedCategoryOnAbstain?, rationale, confidence, predicate, sourceElementIdeaList,
//     candidateIdeaList, sortedCandidateList, ideaCoverage, judgeSummary, discardedPredicateKeyCount, reaskCount, promptHash, cacheHit, judgeModel, attempts, usage,
//     spendRecordList, staleHitReasked: false, servedFromSupersession: false }
//
// AN ANSWER IS NEVER REPAIRED: a choice outside the offered list, a category or predicate the tool did not offer, or a pick named only by its number is refused by
// name ("the judge returned ...", "the judge abstained ...", "the judge picked ...", "the judge's rationale ...", which the engine's judgeAnswerRefusalPattern reads).
// Only a pick named by number and an abstention with no reason earn the one re-ask.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const readerSettings = require('./rosettaAnswerReaderSettings.json');
const judgeToolData = require('./rosettaJudgeTool.json');
const spendLedgerLib = require('./rosettaSpendLedger');

const TOOL_PROPERTIES = judgeToolData.selectCandidateTool.input_schema.properties;
const ABSTAIN_CHOICE = readerSettings.abstainChoice;
const ABSTAIN_CATEGORY = readerSettings.abstainCategory;
const PICK_CATEGORY_LIST = Object.freeze(TOOL_PROPERTIES.category.enum.filter((categoryName) => categoryName !== ABSTAIN_CATEGORY));
const OFFERED_PREDICATE_LIST = Object.freeze(TOOL_PROPERTIES.predicate.enum.slice());
const PICK_PREDICATE_LIST = Object.freeze(OFFERED_PREDICATE_LIST.filter((predicateName) => predicateName !== ABSTAIN_CATEGORY));
const ORDINAL_RATIONALE_SOURCE = readerSettings.ordinalRationalePattern;
const TEMPLATE_SLOT_PATTERN = /\{([A-Za-z]+)\}/g;

if (JSON.stringify(PICK_CATEGORY_LIST.slice().sort()) !== JSON.stringify(Object.keys(readerSettings.confidenceByCategory).sort())) {
	throw new Error(`${moduleName} REFUSED AT LOAD: rosettaAnswerReaderSettings.json confidenceByCategory (${Object.keys(readerSettings.confidenceByCategory).join(', ')}) and the tool's picking categories (${PICK_CATEGORY_LIST.join(', ')}) differ`);
}

const isPlainObject = (candidate) => candidate !== null && typeof candidate === 'object' && !Array.isArray(candidate);
const isNonBlank = (candidate) => typeof candidate === 'string' && candidate.trim() !== '';
const orNull = (candidate) => (candidate === undefined ? null : candidate);
const filledTemplate = (templateText, valueBySlotName) => templateText.replace(TEMPLATE_SLOT_PATTERN, (wholeSlot, slotName) => (valueBySlotName[slotName] === undefined ? wholeSlot : valueBySlotName[slotName]));
const refusalText = (what) => `${moduleName} REFUSED: ${what}`;

// ================================================================================
// READING ONE ANSWER

// does the rationale name its pick only as 'candidate N'? Naming it by number beside its name is lawful, and so is naming a rejected one by number.
const namesPickOnlyByNumber = ({ rationale, choice, pickName }) => {
	const ordinalPattern = new RegExp(ORDINAL_RATIONALE_SOURCE, 'gi');
	const namesOwnChoice = [...String(rationale).matchAll(ordinalPattern)].some((ordinalMatch) => ordinalMatch[2] === choice);
	return namesOwnChoice && (!isNonBlank(pickName) || String(rationale).toLowerCase().indexOf(String(pickName).toLowerCase()) === -1);
};

const predicateVerdictOf = ({ clientReturn, isAbstention }) => {
	const offeredPredicate = clientReturn.predicate;
	const refusal = !isNonBlank(offeredPredicate)
		? `the judge returned choice '${clientReturn.choice}' with no predicate (${JSON.stringify(offeredPredicate)}); one of ${PICK_PREDICATE_LIST.join(', ')} for a pick, '${ABSTAIN_CATEGORY}' for ${ABSTAIN_CHOICE}`
		: !OFFERED_PREDICATE_LIST.includes(offeredPredicate)
			? `the judge returned predicate '${offeredPredicate}', which is not one of the offered values (${OFFERED_PREDICATE_LIST.join(', ')})`
			: isAbstention && offeredPredicate !== ABSTAIN_CATEGORY
				? `the judge abstained (${ABSTAIN_CHOICE}) but returned predicate '${offeredPredicate}'`
				: !isAbstention && offeredPredicate === ABSTAIN_CATEGORY
					? `the judge picked ordinal ${clientReturn.choice} but returned predicate '${offeredPredicate}'`
					: '';
	return refusal ? { error: refusalText(refusal) } : { predicate: offeredPredicate };
};

const ideaFieldsOf = (clientReturn) => ({ sourceElementIdeaList: clientReturn.sourceElementIdeaList, candidateIdeaList: clientReturn.candidateIdeaList, sortedCandidateList: clientReturn.sortedCandidateList, ideaCoverage: clientReturn.ideaCoverage });

// one answer → { error, reaskFaultName? } | the judgment
const judgmentOf = ({ clientReturn, question }) => {
	if (!isPlainObject(clientReturn)) {
		return { error: refusalText(`the judge returned ${JSON.stringify(clientReturn)}, not an answer`) };
	}
	if (clientReturn.judgeSummary !== undefined && clientReturn.judgeSummary !== null) {
		return { error: refusalText('the judge returned a judge summary, which no Rosetta judge gives') };
	}
	const { choice } = clientReturn;
	if (typeof choice !== 'string' || !question.choiceEnum.includes(choice)) {
		return { error: refusalText(`the judge returned choice ${JSON.stringify(choice)}, which is not in choiceEnum [${question.choiceEnum.join(', ')}]; an ordinal outside the rendered pool is refused, never clamped`) };
	}
	const chosenCardStableId = choice === ABSTAIN_CHOICE ? null : question.renderedPoolStableIdList[Number(choice) - 1];
	if (chosenCardStableId === undefined) {
		return { error: refusalText(`ordinal ${choice} names no rendered candidate (${question.renderedPoolStableIdList.length} rendered)`) };
	}
	const discardedPredicateKeyCount = 0; // judgeSlot-v1 reads its predicate, so none is discarded
	if (chosenCardStableId === null) {
		const categoryIsAbsent = !isNonBlank(clientReturn.category) || clientReturn.category === readerSettings.absentCategoryMark;
		if (!isNonBlank(clientReturn.rationale)) {
			return { error: refusalText(`the judge abstained (${ABSTAIN_CHOICE}) with rationale ${clientReturn.rationale === undefined ? 'absent' : 'blank'}; an abstention states why nothing matched`), reaskFaultName: 'absentAbstainRationale' };
		}
		if (!categoryIsAbsent && clientReturn.category !== ABSTAIN_CATEGORY && !PICK_CATEGORY_LIST.includes(clientReturn.category)) {
			return { error: refusalText(`the judge abstained (${ABSTAIN_CHOICE}) but reported category '${clientReturn.category}', which is neither '${ABSTAIN_CATEGORY}' nor a picking category (${PICK_CATEGORY_LIST.join(', ')})`) };
		}
		const abstentionPredicate = predicateVerdictOf({ clientReturn, isAbstention: true });
		if (abstentionPredicate.error) {
			return { error: abstentionPredicate.error };
		}
		const reportedCategoryOnAbstain = categoryIsAbsent ? readerSettings.absentCategoryMark : clientReturn.category === ABSTAIN_CATEGORY ? null : clientReturn.category;
		return { judgeSummary: null, ...ideaFieldsOf(clientReturn), chosenCardStableId: null, choice, category: ABSTAIN_CATEGORY, reportedCategoryOnAbstain, rationale: clientReturn.rationale, confidence: null, predicate: abstentionPredicate.predicate, discardedPredicateKeyCount };
	}
	if (!isNonBlank(clientReturn.category) || !isNonBlank(clientReturn.rationale)) {
		return { error: refusalText(`the judge returned choice '${choice}' with category ${JSON.stringify(clientReturn.category)} / rationale ${clientReturn.rationale === undefined ? 'undefined' : 'blank'}`) };
	}
	if (clientReturn.category === ABSTAIN_CATEGORY) {
		return { error: refusalText(`the judge picked ordinal ${choice} but reported category '${ABSTAIN_CATEGORY}'`) };
	}
	const confidence = readerSettings.confidenceByCategory[clientReturn.category];
	if (confidence === undefined) {
		return { error: refusalText(`the judge returned category ${JSON.stringify(clientReturn.category)}, which has no confidence (${Object.keys(readerSettings.confidenceByCategory).join(', ')})`) };
	}
	const pickName = Array.isArray(question.renderedPoolNameList) ? question.renderedPoolNameList[Number(choice) - 1] : undefined;
	if (namesPickOnlyByNumber({ rationale: clientReturn.rationale, choice, pickName })) {
		return { error: refusalText(`the judge's rationale identifies its pick ONLY by ORDINAL (candidate ${choice}); the rendered name ${JSON.stringify(orNull(pickName))} appears nowhere in it`), reaskFaultName: 'ordinalRationale' };
	}
	const pickPredicate = predicateVerdictOf({ clientReturn, isAbstention: false });
	if (pickPredicate.error) {
		return { error: pickPredicate.error };
	}
	return { judgeSummary: null, ...ideaFieldsOf(clientReturn), chosenCardStableId, choice, category: clientReturn.category, rationale: clientReturn.rationale, confidence, predicate: pickPredicate.predicate, discardedPredicateKeyCount };
};

const reaskPromptOf = ({ reaskFaultName, question, clientReturn }) =>
	filledTemplate(readerSettings.reaskInstructionTemplateByFaultName[reaskFaultName], {
		rationaleQuote: typeof clientReturn.rationale === 'string' ? JSON.stringify(clientReturn.rationale.slice(0, readerSettings.rationaleQuoteLength)) : '',
		choice: String(clientReturn.choice),
		abstainChoice: ABSTAIN_CHOICE,
		userPrompt: question.userPrompt,
	});

// a remembered judgment still answers this question when its ordinal still names the card it named
const cachedJudgmentIsCurrent = ({ remembered, question }) => (remembered.chosenStableId === null && remembered.choice === ABSTAIN_CHOICE) || (typeof remembered.chosenStableId === 'string' && question.renderedPoolStableIdList[Number(remembered.choice) - 1] === remembered.chosenStableId);

const sameAnswer = ({ storedJudgment, putPayload }) => isPlainObject(storedJudgment) && readerSettings.judgmentAnswerFieldList.every((fieldName) => JSON.stringify(storedJudgment[fieldName]) === JSON.stringify(putPayload[fieldName]));

const questionRefusalOf = ({ question, judgeClient, judgmentCache, matchForensics, budget, spendPricer }) =>
	[
		isPlainObject(question) && Array.isArray(question.renderedPoolStableIdList) && Array.isArray(question.choiceEnum) && typeof question.promptHash === 'string' ? '' : 'question is not a renderQuestion result',
		isPlainObject(question) && isNonBlank(question.rendererVersion) ? '' : 'the question carries no rendererVersion; it is half the cache address',
		isPlainObject(question) && question.judgePredicateRule === judgeToolData.predicateRule ? '' : `the question names judgePredicateRule ${JSON.stringify(isPlainObject(question) ? question.judgePredicateRule : undefined)}; only ${judgeToolData.predicateRule} is read`,
		judgeClient && typeof judgeClient.rerank === 'function' && typeof judgeClient.model === 'string' ? '' : 'judgeClient is absent or does not answer rerank / carry model',
		isPlainObject(budget) && Number.isInteger(budget.maxJudgmentCount) && budget.maxJudgmentCount >= 1 && typeof budget.judgmentCountSoFar === 'number' ? '' : `budget is ${JSON.stringify(budget)}; it is { maxJudgmentCount (at least 1), judgmentCountSoFar }`,
		judgmentCache && typeof judgmentCache.getJudgment === 'function' && typeof judgmentCache.putJudgment === 'function' ? '' : 'judgmentCache is absent or lacks getJudgment/putJudgment',
		matchForensics && typeof matchForensics.appendRecord === 'function' ? '' : 'matchForensics is absent or lacks appendRecord; every judgment lands in the forensic trail',
		spendPricer && typeof spendPricer.usdFor === 'function' ? '' : 'spendPricer is absent; every call is priced',
	].find((refusalReason) => refusalReason !== '') || '';

// ================================================================================
// ONE JUDGMENT

const judgeOne = ({ question, judgeClient, judgmentCache, matchForensics, budget, pairKey, generation, reaskPromptRefusalFor, spendPricer } = {}, callback) => {
	const questionRefusal = questionRefusalOf({ question, judgeClient, judgmentCache, matchForensics, budget, spendPricer });
	if (questionRefusal) {
		callback(refusalText(questionRefusal));
		return;
	}
	const cacheAddress = { promptHash: question.promptHash, model: judgeClient.model, rendererVersion: question.rendererVersion };
	const attemptSpendList = [];
	const spendRecordOf = ({ spendCallList, latencyMs, cacheHit, fillingSpendCallList }) => spendLedgerLib.judgeSpendRecordFor({ judgeName: judgeClient.name, judgeModel: judgeClient.model, spendCallList, latencyMs, cacheHit, fillingSpendCallList, isDebugClient: false, spendPricer });
	const unitSpendCallList = () => attemptSpendList.flatMap((attemptSpend) => attemptSpend.spendCallList);
	const forensicRecordBase = ({ userPrompt, clientReturn }) => ({ promptHash: question.promptHash, rendererVersion: question.rendererVersion, judgeModel: judgeClient.model, decisionAlgorithm: orNull(judgeClient.decisionAlgorithm), systemPrompt: question.systemPrompt, userPrompt, renderedPoolStableIdList: question.renderedPoolStableIdList, ...clientReturn });

	const deliver = ({ judgment, deliveredJudgment, cacheHit, attempts, usage, reaskUserPrompt, fillingSpendCallList }) => {
		const delivered = cacheHit ? spendRecordOf({ cacheHit: true, fillingSpendCallList }) : spendRecordOf({ ...attemptSpendList[attemptSpendList.length - 1], cacheHit: false });
		if (delivered.error) {
			callback(delivered.error);
			return;
		}
		const spendRecordList = attemptSpendList.length > 1 ? [spendRecordOf({ ...attemptSpendList[0], cacheHit: false }).spendRecord, delivered.spendRecord] : [delivered.spendRecord];
		const record = {
			...forensicRecordBase({ userPrompt: question.userPrompt }),
			reaskUserPrompt: orNull(reaskUserPrompt),
			choice: judgment.choice,
			chosenCardStableId: judgment.chosenCardStableId,
			category: judgment.category,
			reportedCategoryOnAbstain: orNull(judgment.reportedCategoryOnAbstain),
			sourceElementIdeaList: orNull(judgment.sourceElementIdeaList),
			candidateIdeaList: orNull(judgment.candidateIdeaList),
			sortedCandidateList: orNull(judgment.sortedCandidateList),
			ideaCoverage: orNull(judgment.ideaCoverage),
			rationale: judgment.rationale,
			judgeSummary: judgment.judgeSummary,
			confidence: judgment.confidence,
			cacheHit,
			attempts,
			usage: orNull(usage),
			spendRecord: delivered.spendRecord,
			...(judgment.predicate === undefined ? {} : { predicate: judgment.predicate }),
			discardedPredicateKeyCount: judgment.discardedPredicateKeyCount,
			reaskCount: judgment.reaskCount === undefined ? 0 : judgment.reaskCount,
		};
		matchForensics.appendRecord({ pairKey, generation, record }, (forensicsError) => {
			if (forensicsError) {
				callback(`${moduleName}: forensic record failed for promptHash ${question.promptHash}: ${forensicsError}`);
				return;
			}
			callback('', { ...(deliveredJudgment === undefined ? judgment : deliveredJudgment), promptHash: question.promptHash, cacheHit, judgeModel: judgeClient.model, attempts, usage: orNull(usage), spendRecordList, staleHitReasked: false, servedFromSupersession: false });
		});
	};

	// one ask, and at most one re-ask for a fault of form
	const askOnce = ({ userPrompt, reaskCount }, askDone) => {
		const reaskRefusal = reaskCount > 0 ? reaskPromptRefusalFor(userPrompt) : '';
		if (reaskRefusal) {
			askDone(reaskRefusal);
			return;
		}
		judgeClient.rerank({ systemPrompt: question.systemPrompt, userPrompt, choiceEnum: question.choiceEnum, predicateRule: question.judgePredicateRule, toolCandidateNoun: question.toolCandidateNoun, choiceQuestion: question.choiceQuestion }, (rerankError, clientReturn) => {
			if (rerankError) {
				askDone(`${moduleName}: the judge refused promptHash ${question.promptHash}: ${rerankError}`);
				return;
			}
			attemptSpendList.push({ spendCallList: clientReturn ? clientReturn.spendCallList : undefined, latencyMs: clientReturn ? clientReturn.latencyMs : undefined });
			const attemptSpend = spendRecordOf({ ...attemptSpendList[attemptSpendList.length - 1], cacheHit: false });
			if (attemptSpend.error) {
				askDone(attemptSpend.error);
				return;
			}
			const judged = judgmentOf({ clientReturn, question });
			if (judged.error && judged.reaskFaultName !== undefined && reaskCount === 0) {
				const refusedRecord = { ...forensicRecordBase({ userPrompt, clientReturn: {} }), choice: clientReturn.choice, chosenCardStableId: null, category: clientReturn.category, rationale: clientReturn.rationale, confidence: null, cacheHit: false, attempts: clientReturn.attempts, usage: orNull(clientReturn.usage), spendRecord: attemptSpend.spendRecord, refusedAttempt: judged.error, reaskFollows: true };
				matchForensics.appendRecord({ pairKey, generation, record: refusedRecord }, (forensicsError) => {
					if (forensicsError) {
						askDone(`${moduleName}: forensic record of the refused attempt failed for promptHash ${question.promptHash}: ${forensicsError}`);
						return;
					}
					budget.judgmentCountSoFar += 1;
					askOnce({ userPrompt: reaskPromptOf({ reaskFaultName: judged.reaskFaultName, question, clientReturn }), reaskCount: 1 }, askDone);
				});
				return;
			}
			if (judged.error) {
				askDone(reaskCount === 0 ? judged.error : `${judged.error} — after ONE re-ask (the first attempt is in forensics)`);
				return;
			}
			askDone('', { judged: { ...judged, reaskCount }, clientReturn, answeredUserPrompt: userPrompt });
		});
	};

	const askLive = () => {
		if (budget.judgmentCountSoFar >= budget.maxJudgmentCount) {
			callback(refusalText(`the declared maxJudgmentCount (${budget.maxJudgmentCount}) is reached before promptHash ${question.promptHash}`));
			return;
		}
		budget.judgmentCountSoFar += 1;
		askOnce({ userPrompt: question.userPrompt, reaskCount: 0 }, (askError, asked) => {
			if (askError) {
				callback(askError);
				return;
			}
			const { judged, clientReturn } = asked;
			const reaskUserPrompt = asked.answeredUserPrompt === question.userPrompt ? null : asked.answeredUserPrompt;
			const putPayload = { choice: judged.choice, category: judged.reportedCategoryOnAbstain === undefined || judged.reportedCategoryOnAbstain === null ? judged.category : judged.reportedCategoryOnAbstain, rationale: judged.rationale, chosenStableId: judged.chosenCardStableId, judgeSummary: judged.judgeSummary, predicate: judged.predicate };
			const deliverLive = (deliveredJudgment) => deliver({ judgment: judged, deliveredJudgment, cacheHit: false, attempts: clientReturn.attempts, usage: clientReturn.usage, reaskUserPrompt });
			judgmentCache.putJudgment({ ...cacheAddress, generation, judgment: putPayload, fillingSpendCallList: unitSpendCallList() }, (putError, putReport) => {
				if (putError) {
					callback(`${moduleName}: putJudgment FAILED for promptHash ${question.promptHash}: ${putError}`);
					return;
				}
				if (!putReport.alreadyPresent) {
					deliverLive();
					return;
				}
				judgmentCache.getJudgment(cacheAddress, (rereadError, stored) => {
					if (rereadError) {
						callback(`${moduleName}: getJudgment after an alreadyPresent put failed for promptHash ${question.promptHash}: ${rereadError}`);
						return;
					}
					if (!sameAnswer({ storedJudgment: stored.judgment, putPayload })) {
						callback(`${moduleName}: promptHash ${question.promptHash} was already judged by another writer and the answers differ (the first writer wins; this answer is discarded, not stored)`);
						return;
					}
					deliverLive({ ...judged, rationale: stored.judgment.rationale, judgeSummary: orNull(stored.judgment.judgeSummary) });
				});
			});
		});
	};

	judgmentCache.getJudgment(cacheAddress, (getError, cached) => {
		if (getError) {
			callback(`${moduleName}: getJudgment failed for promptHash ${question.promptHash}: ${getError}`);
			return;
		}
		if (!cached || cached.judgment === null || cached.judgment === undefined) {
			askLive();
			return;
		}
		const remembered = cached.judgment;
		if (!cachedJudgmentIsCurrent({ remembered, question })) {
			callback(refusalText(`cache hit for promptHash ${question.promptHash} remembers chosenStableId ${JSON.stringify(remembered.chosenStableId)} at ordinal ${remembered.choice}, which is not the current rendered candidate; a stale hit is refused, never served`));
			return;
		}
		const judged = judgmentOf({ clientReturn: { choice: remembered.choice, category: remembered.category, rationale: remembered.rationale, judgeSummary: orNull(remembered.judgeSummary), ...(remembered.predicate === undefined ? {} : { predicate: remembered.predicate }), model: judgeClient.model, attempts: 0 }, question });
		if (judged.error) {
			callback(judged.error);
			return;
		}
		deliver({ judgment: judged, cacheHit: true, attempts: 0, usage: null, fillingSpendCallList: orNull(cached.fillingSpendCallList) });
	});
};

module.exports = { judgeOne, cachedJudgmentIsCurrent, moduleName };
