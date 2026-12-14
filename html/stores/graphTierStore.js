// @concept: [[DataModelExplorer]]
// @concept: [[PiniaStorePattern]]
//
// GRAPH TIER STORE (odite P6, 2026-12-05)
//
// What kind of graph this site is serving, read from the public GET /api/health (accessPoints.d/health.js): graphName, graphTier,
// tierLabel and goldCertified, once the server's standards query service has proved the graph. GraphTierBanner shows a notice when
// goldCertified is false. When the tier is not reported (the graph is still connecting, or the request failed), graphTierFacts is
// null and graphTierUnavailableReason says why: the page then claims nothing either way.

import axios from 'axios';

const graphTierStoreInitObject = {
	graphTierFacts: null,
	graphTierLoading: false,
	graphTierUnavailableReason: '',
};

export const useGraphTierStore = defineStore('graphTierStore', {
	state: () => ({ ...graphTierStoreInitObject }),

	getters: {
		// true only when the server SAID the graph is not gold-certified; unknown is not "not certified"
		showsNotCertifiedNotice: (state) => Boolean(state.graphTierFacts) && state.graphTierFacts.goldCertified === false,
	},

	actions: {
		async fetchGraphTier() {
			this.graphTierLoading = true;
			this.graphTierUnavailableReason = '';
			try {
				const response = await axios.get('/api/health');
				const healthReport = Array.isArray(response.data) ? response.data[0] : response.data;
				if (!healthReport || typeof healthReport.goldCertified !== 'boolean' || typeof healthReport.graphTier !== 'string') {
					this.graphTierFacts = null;
					this.graphTierUnavailableReason = (healthReport && (healthReport.graphTierAbsentName || healthReport.graphState)) || 'the server reported no graph tier';
					return false;
				}
				const { graphName, graphTier, tierLabel, goldCertified } = healthReport;
				this.graphTierFacts = { graphName, graphTier, tierLabel, goldCertified };
				return true;
			} catch (error) {
				this.graphTierFacts = null;
				this.graphTierUnavailableReason = error.message || 'the health request failed';
				return false;
			} finally {
				this.graphTierLoading = false;
			}
		},
	},
});
