#!/usr/bin/env node
'use strict';
// @concept: [[DataModelExplorer]]

// health.js — what GET /api/health reports: the golden graph's state, from the golden handle. The process being able to
// answer at all is the other half of the report, so this never refuses.
//   connected                                 the handle holds a live connection
//   waiting, goldenContainerName              the handle is retrying; the name says what it is waiting for
//   notConfigured                             no handle: a configuration fault (data-model.js logs which)
// ⟪odite P6, 2026-12-05⟫ when connected and the standards query service has proved the graph, also graphName, graphTier, tierLabel and
// goldCertified (standards-query's 'standards-query-graph-tier' access point; graphTier.js): the page banner says a graph that is not
// gold-certified is not. Before the gate has passed, graphTierAbsentName says why the tier is not reported.
// Public, so it carries names only: never a port, a URI or a credential.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const { GRAPH_TIER_ACCESS_POINT_NAME } = require('../../../lib/standards-query/graphTier');

const moduleFunction = function ({ dotD, passThroughParameters }) {
	const { neo4jDb, accessPointsDotD } = passThroughParameters;

	const serviceFunction = (unusedRequest, callback) => {
		if (!neo4jDb) {
			callback('', { graphState: 'notConfigured' });
			return;
		}
		const { graphState, goldenContainerName } = neo4jDb.graphStateOf();
		if (graphState !== 'connected') {
			callback('', graphState === 'waiting' ? { graphState, goldenContainerName } : { graphState });
			return;
		}
		const graphTierAccessPoint = accessPointsDotD ? accessPointsDotD[GRAPH_TIER_ACCESS_POINT_NAME] : undefined;
		if (typeof graphTierAccessPoint !== 'function') {
			callback('', { graphState, graphTierAbsentName: 'graphTierNotLoaded' });
			return;
		}
		graphTierAccessPoint({}, (tierError, tierAnswer) => {
			if (tierError) {
				callback(tierError);
				return;
			}
			callback('', tierAnswer.graphTierFacts ? { graphState, ...tierAnswer.graphTierFacts } : { graphState, graphTierAbsentName: tierAnswer.graphTierAbsentName });
		});
	};

	dotD.logList.push(moduleName);
	dotD.library.add(moduleName, serviceFunction);
	return {};
};

module.exports = moduleFunction;
