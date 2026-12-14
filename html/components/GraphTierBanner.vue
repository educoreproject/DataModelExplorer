<script setup>
// The site-wide notice that the graph being served is NOT gold-certified (odite P6, 2026-12-05; TQ: point any DME at a graph that is
// not gold, and see that it is not). Shown only when the server says so (graphTierStore.showsNotCertifiedNotice); a gold-certified
// graph shows nothing new, and an unreported tier claims nothing.

import { onMounted } from 'vue';
import { useGraphTierStore } from '@/stores/graphTierStore';

const graphTierStore = useGraphTierStore();
onMounted(() => {
	graphTierStore.fetchGraphTier();
});
</script>

<template>
	<v-alert v-if="graphTierStore.showsNotCertifiedNotice" type="warning" variant="tonal" density="compact" rounded="0" class="graph-tier-banner" data-testid="graph-tier-banner">
		This site is serving a {{ graphTierStore.graphTierFacts.tierLabel }}, <code data-testid="graph-tier-banner-graph-name">{{ graphTierStore.graphTierFacts.graphName }}</code>. It is <strong>not gold-certified</strong>: its answers have not passed the gold evaluation.
	</v-alert>
</template>

<style scoped>
.graph-tier-banner {
	font-size: 14px;
}
</style>
