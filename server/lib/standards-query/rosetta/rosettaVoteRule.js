'use strict';

// rosettaVoteRule — which hub cards a field's texts vote for, and their rank. A text's hits are hub texts; each hit's base nodes (a class, a property or an option set)
// sit in a slot of some cards; every such card gets the text's vote, and a card is admitted only when a vote reached it through its property slot.
// SIBLING: educoreForge lib/bridge-framework/candidateRetrieval.js (buildCardSlotIndex, voteCandidatePool, rankVotedCandidates), with the forge vocabulary's
// DME_ROLES as BASE_ROLE_BY_BASE_KIND. THE SAME SEMANTICS AND TIE ORDER, so a pool is byte-identical: edges per base sorted by card then slot kind, paths sorted by
// (text, hit text, base, slot kind), admitted cards by stableId, and the rank by own votes, then card-text cosine, then best hit cosine (all descending), then stableId.
// (graphBuilder's own tie order differs and is not this one.) The hits are read before the vote, so this module never searches.
//
//   buildCardSlotIndex({ cardSlotEdgeList, slotNameBySlotKind }) → { error } | { cardSlotIndex }
//     cardSlotEdgeList: [{ cardStableId, slot, baseStableId, baseRole }]; slotNameBySlotKind: { property, domain, range }, each the hub's edge type
//   voteCandidatePool({ hitListByTextStableId, baseStableIdListByTextStableId, cardSlotIndex, subjectStableId, subjectTextRecordList }) → { error } | { admittedList }
//     hitListByTextStableId: Map of a subject text to [{ hitTextStableId, cosine }]; baseStableIdListByTextStableId: Map of a hit text to the base nodes it describes
//     subjectTextRecordList: [{ textStableId, sourceStableId, propertyNameList, ... }], the subject's own texts, each once
//     admittedList: [{ stableId, ownVotes, bestCosine, pathList: [{ embedTextStableId, propertyNameList, hitTextStableId, baseStableId, baseKind, slotKind, cosine }] }]
//   rankVotedCandidates({ admittedList }) → { rankedList }: every admitted card carries cardTextCosine, its best cosine over the field's own texts

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');

const BASE_ROLE_BY_BASE_KIND = Object.freeze({ class: 'DmeClass', property: 'DmeProperty', optionSet: 'DmeOptionSet' });
const BASE_KIND_LIST_BY_SLOT_KIND = Object.freeze({ property: Object.freeze(['property']), domain: Object.freeze(['class']), range: Object.freeze(['class', 'optionSet']) });
const ADMITTING_SLOT_KIND_LIST = Object.freeze(['property']);
const SLOT_KIND_LIST = Object.freeze(Object.keys(BASE_KIND_LIST_BY_SLOT_KIND));
const BASE_KIND_BY_BASE_ROLE = Object.freeze(Object.keys(BASE_ROLE_BY_BASE_KIND).reduce((soFar, baseKind) => ({ ...soFar, [BASE_ROLE_BY_BASE_KIND[baseKind]]: baseKind }), {}));

const compareText = (leftText, rightText) => (leftText < rightText ? -1 : leftText > rightText ? 1 : 0);
const comparePaths = (leftPath, rightPath) => compareText(leftPath.embedTextStableId, rightPath.embedTextStableId) || compareText(leftPath.hitTextStableId, rightPath.hitTextStableId) || compareText(leftPath.baseStableId, rightPath.baseStableId) || compareText(leftPath.slotKind, rightPath.slotKind);
const refusalOf = (what) => ({ error: { message: `${moduleName} REFUSED: ${what}` } });

const buildCardSlotIndex = ({ cardSlotEdgeList, slotNameBySlotKind }) => {
	const slotKindBySlotName = SLOT_KIND_LIST.reduce((soFar, slotKind) => ({ ...soFar, [slotNameBySlotKind[slotKind]]: slotKind }), {});
	if (Object.keys(slotKindBySlotName).length !== SLOT_KIND_LIST.length || SLOT_KIND_LIST.some((slotKind) => typeof slotNameBySlotKind[slotKind] !== 'string' || slotNameBySlotKind[slotKind] === '')) {
		return refusalOf(`slotNameBySlotKind ${JSON.stringify(slotNameBySlotKind)} must give ${SLOT_KIND_LIST.join(', ')} each its own edge type`);
	}
	if (!Array.isArray(cardSlotEdgeList) || cardSlotEdgeList.length === 0) {
		return refusalOf('the hub gives no card slot edges; it has nothing to vote for');
	}
	const slotEdgeListByBaseStableId = new Map();
	const baseKindByStableId = new Map();
	const seenEdgeNameSet = new Set();
	const edgeFault = cardSlotEdgeList.reduce((faultSoFar, oneEdge, edgeIndex) => {
		if (faultSoFar) {
			return faultSoFar;
		}
		const slotKind = slotKindBySlotName[oneEdge.slot];
		const baseKind = BASE_KIND_BY_BASE_ROLE[oneEdge.baseRole];
		const edgeName = `${oneEdge.cardStableId}\u0000${oneEdge.slot}\u0000${oneEdge.baseStableId}`;
		const priorBaseKind = baseKindByStableId.get(oneEdge.baseStableId);
		const fault =
			slotKind === undefined ? `cardSlotEdgeList[${edgeIndex}] slot '${oneEdge.slot}' is not one of the hub's slots`
			: baseKind === undefined ? `cardSlotEdgeList[${edgeIndex}] baseRole '${oneEdge.baseRole}' is none of ${Object.keys(BASE_KIND_BY_BASE_ROLE).join(', ')}`
			: !BASE_KIND_LIST_BY_SLOT_KIND[slotKind].includes(baseKind) ? `cardSlotEdgeList[${edgeIndex}] puts a ${baseKind} base (${oneEdge.baseStableId}) in the ${slotKind} slot of ${oneEdge.cardStableId}`
			: priorBaseKind !== undefined && priorBaseKind !== baseKind ? `base ${oneEdge.baseStableId} arrives as both a ${priorBaseKind} and a ${baseKind}`
			: seenEdgeNameSet.has(edgeName) ? `cardSlotEdgeList[${edgeIndex}] repeats (${oneEdge.cardStableId}, ${oneEdge.slot}, ${oneEdge.baseStableId}); a repeat would vote twice`
			: '';
		if (fault) {
			return fault;
		}
		seenEdgeNameSet.add(edgeName);
		baseKindByStableId.set(oneEdge.baseStableId, baseKind);
		slotEdgeListByBaseStableId.set(oneEdge.baseStableId, [...(slotEdgeListByBaseStableId.get(oneEdge.baseStableId) || []), { cardStableId: oneEdge.cardStableId, slotKind }]);
		return '';
	}, '');
	if (edgeFault) {
		return refusalOf(edgeFault);
	}
	slotEdgeListByBaseStableId.forEach((slotEdgeList, baseStableId) => slotEdgeListByBaseStableId.set(baseStableId, slotEdgeList.sort((leftEdge, rightEdge) => compareText(leftEdge.cardStableId, rightEdge.cardStableId) || compareText(leftEdge.slotKind, rightEdge.slotKind))));
	return { cardSlotIndex: Object.freeze({ slotEdgeListByBaseStableId, baseKindByStableId }) };
};

const voteCandidatePool = ({ hitListByTextStableId, baseStableIdListByTextStableId, cardSlotIndex, subjectStableId, subjectTextRecordList }) => {
	const seenTextStableIdSet = new Set();
	const repeatedRecord = subjectTextRecordList.find((oneRecord) => (seenTextStableIdSet.has(oneRecord.textStableId) ? true : (seenTextStableIdSet.add(oneRecord.textStableId), false)));
	if (repeatedRecord !== undefined) {
		return refusalOf(`text ${repeatedRecord.textStableId} arrives twice for subject ${subjectStableId}; a repeat would vote twice`);
	}
	const foreignRecord = subjectTextRecordList.find((oneRecord) => oneRecord.sourceStableId !== subjectStableId);
	if (foreignRecord !== undefined) {
		return refusalOf(`text ${foreignRecord.textStableId} describes ${foreignRecord.sourceStableId}, not subject ${subjectStableId}; a subject votes only with its own texts`);
	}
	const tallyByCardStableId = new Map();
	subjectTextRecordList.forEach((oneRecord) => (hitListByTextStableId.get(oneRecord.textStableId) || []).forEach((oneHit) => (baseStableIdListByTextStableId.get(oneHit.hitTextStableId) || []).forEach((baseStableId) => (cardSlotIndex.slotEdgeListByBaseStableId.get(baseStableId) || []).forEach(({ cardStableId, slotKind }) => {
		const oneTally = tallyByCardStableId.get(cardStableId) || { stableId: cardStableId, voterTextStableIdSet: new Set(), pathList: [], bestCosine: null, admittingPathCount: 0 };
		tallyByCardStableId.set(cardStableId, oneTally);
		oneTally.voterTextStableIdSet.add(oneRecord.textStableId);
		oneTally.pathList.push({ embedTextStableId: oneRecord.textStableId, propertyNameList: oneRecord.propertyNameList.slice(), hitTextStableId: oneHit.hitTextStableId, baseStableId, baseKind: cardSlotIndex.baseKindByStableId.get(baseStableId), slotKind, cosine: oneHit.cosine });
		oneTally.bestCosine = oneTally.bestCosine === null || oneHit.cosine > oneTally.bestCosine ? oneHit.cosine : oneTally.bestCosine;
		oneTally.admittingPathCount += ADMITTING_SLOT_KIND_LIST.includes(slotKind) ? 1 : 0;
	}))));
	const admittedList = [...tallyByCardStableId.values()]
		.filter((oneTally) => oneTally.admittingPathCount > 0)
		.sort((leftTally, rightTally) => compareText(leftTally.stableId, rightTally.stableId))
		.map((oneTally) => ({ stableId: oneTally.stableId, ownVotes: oneTally.voterTextStableIdSet.size, bestCosine: oneTally.bestCosine, pathList: oneTally.pathList.sort(comparePaths) }));
	return { admittedList };
};

const rankVotedCandidates = ({ admittedList }) => {
	const unscoredCandidate = admittedList.find((oneCandidate) => !Number.isFinite(oneCandidate.cardTextCosine) || typeof oneCandidate.cardTextWinningTextStableId !== 'string');
	if (unscoredCandidate !== undefined) {
		return refusalOf(`card ${unscoredCandidate.stableId} carries no card-text cosine; every admitted card is scored before ranking`);
	}
	return { rankedList: admittedList.slice().sort((leftCandidate, rightCandidate) => rightCandidate.ownVotes - leftCandidate.ownVotes || rightCandidate.cardTextCosine - leftCandidate.cardTextCosine || rightCandidate.bestCosine - leftCandidate.bestCosine || compareText(leftCandidate.stableId, rightCandidate.stableId)) };
};

module.exports = { buildCardSlotIndex, voteCandidatePool, rankVotedCandidates, BASE_ROLE_BY_BASE_KIND, moduleName };
