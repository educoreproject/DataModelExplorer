'use strict';

// graphTier.js — which kind of graph is being served, and whether it is gold-CERTIFIED (odite P6, 2026-12-05; TQ: "an inbuilt gold
// reliability function, while still being able to see other graphs"). The rules are DATA (graphTierRules.json): the passport's graphName
// picks a tier row by prefix, and goldCertified is true only when that row claims gold AND the graph holds the promotion stamp's passing
// goldEvalCheck attestation. A graph whose name claims gold without the row is served, and says it is NOT certified.
//
//   graphTierVerdictFor({ graphName, attestationRowList, tierRules }) -> { graphTierFacts: { graphTier, tierLabel, goldCertified } } | { refusalReason }
//     PURE. attestationRowList: [{ gate, writtenOnChannel, verdict }] as GOLD_CERTIFICATION_CYPHER returns them.
//   readGraphTier({ session, graphName, runCypherQuery, tierRules }, callback(err, { graphTierFacts } | { refusalReason }))
//
// Async style: callback(err, result) (server).

const GRAPH_TIER_RULES = require('./graphTierRules.json');
// the access point standards-query registers and health reads (one name, two readers)
const GRAPH_TIER_ACCESS_POINT_NAME = 'standards-query-graph-tier';

// every promotion-stamp-channel attestation row for the certification gate; the verdict and channel are judged in graphTierVerdictFor
const GOLD_CERTIFICATION_CYPHER = 'MATCH (a:BuildAttestation {gate: $gate}) RETURN a.gate AS gate, a.writtenOnChannel AS writtenOnChannel, a.verdict AS verdict';

const tierRulesShapeFault = (tierRules) => {
	if (!tierRules || !Array.isArray(tierRules.tierRowList) || tierRules.tierRowList.length === 0) {
		return 'graphTierRules.json has no tierRowList';
	}
	const badRowList = tierRules.tierRowList.filter((oneRow) => !oneRow || typeof oneRow.namePrefix !== 'string' || !oneRow.namePrefix || typeof oneRow.graphTier !== 'string' || typeof oneRow.tierLabel !== 'string' || typeof oneRow.tierClaimsGold !== 'boolean');
	if (badRowList.length) {
		return `graphTierRules.json has ${badRowList.length} row(s) lacking namePrefix, graphTier, tierLabel or a boolean tierClaimsGold`;
	}
	const rule = tierRules.goldCertificationRule;
	if (!rule || !rule.gate || !rule.writtenOnChannel || !rule.verdict) {
		return 'graphTierRules.json has no goldCertificationRule { gate, writtenOnChannel, verdict }';
	}
	return '';
};

const graphTierVerdictFor = ({ graphName, attestationRowList, tierRules = GRAPH_TIER_RULES }) => {
	const shapeFault = tierRulesShapeFault(tierRules);
	if (shapeFault) {
		return { refusalReason: shapeFault };
	}
	if (typeof graphName !== 'string' || !graphName) {
		return { refusalReason: 'the passport names no graphName, so the graph\'s tier cannot be read' };
	}
	const tierRow = tierRules.tierRowList.find((oneRow) => graphName.startsWith(oneRow.namePrefix));
	if (!tierRow) {
		return { refusalReason: `graph '${graphName}' carries none of the tier prefixes in graphTierRules.json (${tierRules.tierRowList.map((oneRow) => oneRow.namePrefix).join(', ')}), so what kind of graph it is cannot be said` };
	}
	const rule = tierRules.goldCertificationRule;
	const certificationRowPresent = (attestationRowList || []).some((oneRow) => oneRow.gate === rule.gate && oneRow.writtenOnChannel === rule.writtenOnChannel && oneRow.verdict === rule.verdict);
	return { graphTierFacts: { graphTier: tierRow.graphTier, tierLabel: tierRow.tierLabel, goldCertified: tierRow.tierClaimsGold && certificationRowPresent } };
};

const readGraphTier = ({ session, graphName, runCypherQuery, tierRules = GRAPH_TIER_RULES }, callback) => {
	const shapeFault = tierRulesShapeFault(tierRules);
	if (shapeFault) {
		callback('', { refusalReason: shapeFault });
		return;
	}
	runCypherQuery(session, GOLD_CERTIFICATION_CYPHER, { gate: tierRules.goldCertificationRule.gate }, (err, result) => {
		if (err) {
			callback(`reading the graph's attestation rows failed: ${err}`);
			return;
		}
		const attestationRowList = result.records.map((oneRecord) => ({ gate: oneRecord.get('gate'), writtenOnChannel: oneRecord.get('writtenOnChannel'), verdict: oneRecord.get('verdict') }));
		callback('', graphTierVerdictFor({ graphName, attestationRowList, tierRules }));
	});
};

module.exports = { graphTierVerdictFor, readGraphTier, GOLD_CERTIFICATION_CYPHER, GRAPH_TIER_RULES, GRAPH_TIER_ACCESS_POINT_NAME };
