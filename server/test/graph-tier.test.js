'use strict';
// graph-tier.test.js — the DME's tier reading (odite P6, 2026-12-05): graphTierRules.json and graphTier.js. Hermetic: no graph, no config.
//   a  a GOLD_ graph holding the promotion stamp's passing goldEvalCheck row is gold and goldCertified
//   b  a GOLD_ graph WITHOUT that row is gold by name and NOT certified (a name is a claim, the row is the evidence)
//   c  a DEMO_ graph is never certified, even holding a passing row (the tier does not claim gold)
//   d  a goldEvalCheck row on another channel (channelA, written at build) or with verdict fail does not certify
//   e  a graphName carrying no declared prefix is REFUSED BY NAME
//   f  GOLD_EVAL_ takes its own row before GOLD_ (list order is meaning)
//   g  adding a tier is a data edit: a new row in the rules classifies a new prefix with no code change
//   h  readGraphTier asks the graph for the certification gate's rows and judges them (a cypher double)
// Every conjunct has a twin, a named mutation of graphTier.js, OBSERVED RED in memory.
//
// Run: node server/test/graph-tier.test.js

const fs = require('fs');
const path = require('path');
const Module = require('module');

const GRAPH_TIER_PATH = path.join(__dirname, '..', 'lib', 'standards-query', 'graphTier.js');
const SOURCE_TEXT = fs.readFileSync(GRAPH_TIER_PATH, 'utf8');
const loadGraphTier = (mutationList) => {
	const mutatedText = mutationList.reduce((soFar, oneMutation) => {
		const matchCount = soFar.split(oneMutation.find).length - 1;
		if (matchCount !== 1) {
			throw new Error(`twin mutation find-text matched ${matchCount} times (must be once): ${oneMutation.find}`);
		}
		return soFar.replace(oneMutation.find, oneMutation.replace);
	}, SOURCE_TEXT);
	const mutatedModule = new Module(GRAPH_TIER_PATH, module);
	mutatedModule.filename = GRAPH_TIER_PATH;
	mutatedModule.paths = Module._nodeModulePaths(path.dirname(GRAPH_TIER_PATH));
	mutatedModule._compile(mutatedText, GRAPH_TIER_PATH);
	return mutatedModule.exports;
};

const STAMP_PASS_ROW = { gate: 'goldEvalCheck', writtenOnChannel: 'promotionStamp', verdict: 'pass' };
const resultList = [];
const record = (label, pass, detail) => resultList.push({ label, pass, detail });

const conjunctByRefId = {
	a_stampedGoldIsCertified: (lib) => {
		const verdict = lib.graphTierVerdictFor({ graphName: 'GOLD_261106_useCases', attestationRowList: [STAMP_PASS_ROW] });
		return { pass: verdict.graphTierFacts && verdict.graphTierFacts.graphTier === 'gold' && verdict.graphTierFacts.goldCertified === true, detail: JSON.stringify(verdict) };
	},
	b_unstampedGoldIsNotCertified: (lib) => {
		const verdict = lib.graphTierVerdictFor({ graphName: 'GOLD_261106_useCases', attestationRowList: [] });
		return { pass: verdict.graphTierFacts && verdict.graphTierFacts.graphTier === 'gold' && verdict.graphTierFacts.goldCertified === false, detail: JSON.stringify(verdict) };
	},
	c_demoIsNeverCertified: (lib) => {
		const verdict = lib.graphTierVerdictFor({ graphName: 'DEMO_allPlusOditeScdScd2022', attestationRowList: [STAMP_PASS_ROW] });
		return { pass: verdict.graphTierFacts && verdict.graphTierFacts.graphTier === 'demo' && verdict.graphTierFacts.tierLabel === 'demo graph' && verdict.graphTierFacts.goldCertified === false, detail: JSON.stringify(verdict) };
	},
	d_wrongChannelOrVerdictDoesNotCertify: (lib) => {
		const channelA = lib.graphTierVerdictFor({ graphName: 'GOLD_X', attestationRowList: [{ ...STAMP_PASS_ROW, writtenOnChannel: 'channelA' }] });
		const failed = lib.graphTierVerdictFor({ graphName: 'GOLD_X', attestationRowList: [{ ...STAMP_PASS_ROW, verdict: 'fail' }] });
		return { pass: channelA.graphTierFacts.goldCertified === false && failed.graphTierFacts.goldCertified === false, detail: `${JSON.stringify(channelA)} | ${JSON.stringify(failed)}` };
	},
	e_untieredNameRefused: (lib) => {
		const verdict = lib.graphTierVerdictFor({ graphName: 'educoreProduction_261130', attestationRowList: [STAMP_PASS_ROW] });
		return { pass: !verdict.graphTierFacts && /graph 'educoreProduction_261130' carries none of the tier prefixes in graphTierRules\.json \(GOLD_EVAL_, GOLD_, DEMO_, DEV_\)/.test(verdict.refusalReason || ''), detail: JSON.stringify(verdict) };
	},
	f_goldEvalTakesItsOwnRow: (lib) => {
		const verdict = lib.graphTierVerdictFor({ graphName: 'GOLD_EVAL_261030_useCases', attestationRowList: [STAMP_PASS_ROW] });
		return { pass: verdict.graphTierFacts && verdict.graphTierFacts.graphTier === 'goldCandidate' && verdict.graphTierFacts.goldCertified === true, detail: JSON.stringify(verdict) };
	},
	g_newTierIsADataEdit: (lib) => {
		const tierRules = { ...lib.GRAPH_TIER_RULES, tierRowList: lib.GRAPH_TIER_RULES.tierRowList.concat([{ graphTier: 'pilot', namePrefix: 'PILOT_', tierClaimsGold: false, tierLabel: 'pilot graph' }]) };
		const verdict = lib.graphTierVerdictFor({ graphName: 'PILOT_x', attestationRowList: [], tierRules });
		const malformed = lib.graphTierVerdictFor({ graphName: 'GOLD_x', attestationRowList: [], tierRules: { ...tierRules, tierRowList: [{ namePrefix: 'GOLD_' }] } });
		return { pass: verdict.graphTierFacts && verdict.graphTierFacts.graphTier === 'pilot' && /lacking namePrefix, graphTier, tierLabel or a boolean tierClaimsGold/.test(malformed.refusalReason || ''), detail: `${JSON.stringify(verdict)} | ${JSON.stringify(malformed)}` };
	},
	h_readAsksTheGraph: (lib) => {
		const askedList = [];
		const runCypherQuery = (session, cypherText, parameterByName, callback) => {
			askedList.push({ cypherText, parameterByName });
			callback('', { records: [STAMP_PASS_ROW, { ...STAMP_PASS_ROW, writtenOnChannel: 'channelA', verdict: 'notRun' }].map((oneRow) => ({ get: (fieldName) => oneRow[fieldName] })) });
		};
		const outcome = {};
		lib.readGraphTier({ session: {}, graphName: 'GOLD_261106_useCases', runCypherQuery }, (err, result) => Object.assign(outcome, { err, result }));
		return { pass: !outcome.err && outcome.result && outcome.result.graphTierFacts && outcome.result.graphTierFacts.goldCertified === true && askedList.length === 1 && askedList[0].parameterByName.gate === 'goldEvalCheck' && /BuildAttestation/.test(askedList[0].cypherText), detail: `${JSON.stringify(outcome)}; asked ${JSON.stringify(askedList)}` };
	},
};

const TWIN_LIST = [
	{ conjunctRefId: 'a_stampedGoldIsCertified', twinName: 'neverCertified', find: 'goldCertified: tierRow.tierClaimsGold && certificationRowPresent', replace: 'goldCertified: false' },
	{ conjunctRefId: 'b_unstampedGoldIsNotCertified', twinName: 'nameIsEnough', find: 'goldCertified: tierRow.tierClaimsGold && certificationRowPresent', replace: 'goldCertified: tierRow.tierClaimsGold' },
	{ conjunctRefId: 'c_demoIsNeverCertified', twinName: 'rowIsEnough', find: 'goldCertified: tierRow.tierClaimsGold && certificationRowPresent', replace: 'goldCertified: certificationRowPresent' },
	{ conjunctRefId: 'd_wrongChannelOrVerdictDoesNotCertify', twinName: 'anyGoldEvalRow', find: 'oneRow.gate === rule.gate && oneRow.writtenOnChannel === rule.writtenOnChannel && oneRow.verdict === rule.verdict', replace: 'oneRow.gate === rule.gate' },
	{ conjunctRefId: 'e_untieredNameRefused', twinName: 'untieredAsScratch', find: "	if (!tierRow) {\n		return { refusalReason:", replace: "	if (!tierRow) {\n		return { graphTierFacts: { graphTier: 'scratch', tierLabel: 'development graph', goldCertified: false } };\n		return { refusalReason:" },
	{ conjunctRefId: 'f_goldEvalTakesItsOwnRow', twinName: 'lastMatchWins', find: 'const tierRow = tierRules.tierRowList.find(', replace: 'const tierRow = tierRules.tierRowList.slice().reverse().find(' },
	{ conjunctRefId: 'g_newTierIsADataEdit', twinName: 'rowShapeUnchecked', find: "	const badRowList = tierRules.tierRowList.filter(", replace: "	const badRowList = [].filter(" },
	{ conjunctRefId: 'h_readAsksTheGraph', twinName: 'readNeverAsks', find: "	runCypherQuery(session, GOLD_CERTIFICATION_CYPHER, { gate: tierRules.goldCertificationRule.gate }, (err, result) => {", replace: "	((session, cypherText, parameterByName, done) => done('', { records: [] }))(session, GOLD_CERTIFICATION_CYPHER, { gate: tierRules.goldCertificationRule.gate }, (err, result) => {" },
];

const realLib = loadGraphTier([]);
console.log('BASELINE — the real graphTier passes every conjunct');
Object.keys(conjunctByRefId).forEach((refId) => {
	const verdict = conjunctByRefId[refId](realLib);
	record(`${refId} PASS`, verdict.pass, verdict.detail);
	console.log(`  ${verdict.pass ? 'ok  ' : 'FAIL'} ${refId}${verdict.pass ? '' : ` — ${verdict.detail}`}`);
});
console.log('THE TWIN SWEEP — every conjunct OBSERVED RED under a mutated graphTier.js (in memory)');
record('every conjunct has exactly one twin', TWIN_LIST.map((oneTwin) => oneTwin.conjunctRefId).sort().join(',') === Object.keys(conjunctByRefId).sort().join(','), '');
TWIN_LIST.forEach((oneTwin) => {
	const verdict = conjunctByRefId[oneTwin.conjunctRefId](loadGraphTier([{ find: oneTwin.find, replace: oneTwin.replace }]));
	record(`${oneTwin.conjunctRefId} observed RED under '${oneTwin.twinName}'`, !verdict.pass, verdict.detail);
	console.log(`  --   RED-OBSERVED ${oneTwin.conjunctRefId} twin='${oneTwin.twinName}' → ${verdict.pass ? 'STILL PASSING' : 'FAIL'}: ${String(verdict.detail).slice(0, 140)}`);
});
const failedList = resultList.filter((oneResult) => !oneResult.pass);
console.log(`graph-tier: ${resultList.length - failedList.length}/${resultList.length} passed, ${failedList.length} failed.`);
failedList.forEach((oneResult) => console.log(`  - ${oneResult.label}: ${String(oneResult.detail).slice(0, 200)}`));
process.exitCode = failedList.length ? 1 : 0;
