<script setup>
// @concept: [[UserCrudAdmin]]
definePageMeta({ middleware: 'auth' });

import { ref, computed, onMounted } from 'vue';

// Import tool components
import AddEditUser from '@/components/tools/add-edit-user.vue';
// the manifest editor is cut loose from educoreForge (dmeOffOldForge-121626): its tab says so; components/tools/manifest-editor.vue is kept for the rebuild
import manifestEditorUnavailable from '@/components/tools/manifestEditorUnavailable.json';
import OauthAdmin from '@/components/tools/oauth-admin.vue';
import CedsRaterAdmin from '@/components/tools/ceds-rater-admin.vue';
import PendingApprovals from '@/components/tools/pending-approvals.vue';
import { useAccountApprovalStore } from '@/stores/accountApprovalStore';
import { accountVocabulary } from '@/components/accountVocabulary.js';

// Dev server selector — runtime backend override for DME (see SPEC §8).
import { backendProfiles } from '@/config/backendProfiles';
import {
	useBackendProfile,
	setBackendProfile,
	clearBackendProfile,
} from '@/composables/useBackendProfile';
import { useLoginStore } from '@/stores/loginStore';
import { mayUseTool } from '@/components/accountAccessRules.js';

const LoginStore = useLoginStore();
const approvalStore = useAccountApprovalStore();
const route = useRoute();
const router = useRouter();
const profile = useBackendProfile();
const selectedProfile = ref(profile.source === 'cookie' ? profile.name : '');
const profileOptions = Object.entries(backendProfiles).map(([value, p]) => ({
	value,
	title: `${value} — ${p.label}`,
}));

// Switching backends invalidates the current auth token — the token was
// signed by the previous backend's JWT secret and the new backend will
// reject it as malformed. Log out, then send the user to /login so they
// re-authenticate against the newly-selected backend.
const switchBackend = (mutateCookie) => {
	LoginStore.logout();
	mutateCookie();
	window.location.href = '/login';
};

const applyProfile = () => {
	if (!selectedProfile.value) return;
	switchBackend(() => setBackendProfile(selectedProfile.value));
};

const clearProfile = () => {
	switchBackend(() => clearBackendProfile());
};

// The tool is the `tool` query parameter (WORKORDER-RATER6), so a bookmark or a redirect lands on it: /admin?tool=ceds-rater
// is the Mapping Survey tab (the old /rater/admin URLs redirect there). Each tool is shown, mounted and asked for only when
// the signed-in user may use it (config/adminAccessRules.json roleListNameByToolName, WORKORDER-approvalLooseEnds-112126
// L6): a non-admin makes no admin-only request. With no ?tool=, the first tool in this order the user may use opens.
const TOOL_NAME_LIST = ['add-edit-user', 'pending-approvals', 'manifest-editor', 'oauth-admin', 'ceds-rater', 'dev-tools'];
const mayUse = (toolName) => mayUseTool(LoginStore.loggedInUser?.role, toolName);
const defaultToolName = computed(() => TOOL_NAME_LIST.find(mayUse));
const selectedTool = computed(() => route.query.tool || defaultToolName.value);
const isKnownTool = computed(() => TOOL_NAME_LIST.includes(selectedTool.value));

// Handle tool selection
const selectTool = (toolName) => {
	router.push({ query: { tool: toolName } });
};

// the Pending approvals tab shows how many accounts wait (WORKORDER-approvalMailPolish-112126 P4), so the list is read
// once here whatever tool is open, and only for an approver (WORKORDER-approvalLooseEnds-112126 L4). The role is the
// token's, so this decides only whether to ASK; the server still decides from the STORED role.
const pendingApprovalCount = computed(() => approvalStore.pendingApplicantList.length);
onMounted(() => {
	if (mayUse('pending-approvals')) approvalStore.loadPendingList();
});
</script>

<template>
	<div>
			<v-container fluid class="fill-height">
				<v-row no-gutters class="fill-height">
					<!-- Main content area -->
					<v-col style="flex: 1;">
						<v-card flat class="h-100">
							<!-- Tool selection toolbar -->
							<v-toolbar flat density="compact" color="surface">
								<v-spacer></v-spacer>

								<!-- Add/Edit User tab -->
								<v-btn
									v-if="mayUse('add-edit-user')"
									variant="outlined"
									:disabled="selectedTool === 'add-edit-user'"
									@click="selectTool('add-edit-user')"
									prepend-icon="mdi-account-plus"
									class="mr-2"
								>
									ADD/EDIT NEW USER
								</v-btn>

								<!-- Pending approvals tab (WORKORDER-approvalMailPolish-112126 P4): accounts waiting, with their count -->
								<v-btn
									v-if="mayUse('pending-approvals')"
									variant="outlined"
									:disabled="selectedTool === 'pending-approvals'"
									@click="selectTool('pending-approvals')"
									prepend-icon="mdi-account-clock"
									class="mr-2"
									data-testid="admin-tool-pending-approvals"
								>
									{{ accountVocabulary.pendingApprovalsToolText }}
									<v-chip v-if="pendingApprovalCount" size="x-small" color="warning" variant="flat" class="ml-2" data-testid="admin-tool-pending-approvals-count">{{ pendingApprovalCount }}</v-chip>
								</v-btn>

								<!-- Manifest Editor tab -->
								<v-btn
									v-if="mayUse('manifest-editor')"
									variant="outlined"
									:disabled="selectedTool === 'manifest-editor'"
									@click="selectTool('manifest-editor')"
									prepend-icon="mdi-file-tree"
									class="mr-2"
								>
									MANIFEST EDITOR
								</v-btn>

								<!-- OAuth Access tab (dmeMcpOAuth Phase 4) -->
								<v-btn
									v-if="mayUse('oauth-admin')"
									variant="outlined"
									:disabled="selectedTool === 'oauth-admin'"
									@click="selectTool('oauth-admin')"
									prepend-icon="mdi-key-chain"
									class="mr-2"
								>
									OAUTH ACCESS
								</v-btn>

								<!-- Mapping Survey tab (WORKORDER-RATER6; renamed from CEDS Rater in revision 7): raters, surveys,
								     results; admins only. ?tool=ceds-rater and the test id keep the old name: bookmarks and test hooks -->
								<v-btn
									v-if="mayUse('ceds-rater')"
									variant="outlined"
									:disabled="selectedTool === 'ceds-rater'"
									@click="selectTool('ceds-rater')"
									prepend-icon="mdi-clipboard-check-outline"
									class="mr-2"
									data-testid="admin-tool-ceds-rater"
								>
									MAPPING SURVEY
								</v-btn>

								<!-- Dev Tools tab -->
								<v-btn
									v-if="mayUse('dev-tools')"
									variant="outlined"
									:disabled="selectedTool === 'dev-tools'"
									@click="selectTool('dev-tools')"
									prepend-icon="mdi-wrench-cog"
								>
									DEV TOOLS
								</v-btn>
							</v-toolbar>

							<!-- Tool area with conditional rendering -->
							<v-card-text class="d-flex justify-center align-start text-subtitle-1 text-medium-emphasis tool-area">
								<!-- an unknown ?tool= is refused by name, not quietly replaced -->
								<v-alert
									v-if="!isKnownTool"
									type="warning"
									variant="tonal"
									class="ma-4"
									data-testid="admin-tool-unknown"
								>
									There is no admin tool '{{ selectedTool }}'. Choose one above.
								</v-alert>

								<!-- a known tool this user may not use (L6): refused by name, nothing mounted, no request made -->
								<v-alert
									v-else-if="!mayUse(selectedTool)"
									type="warning"
									variant="tonal"
									class="ma-4"
									data-testid="admin-tool-not-permitted"
								>
									{{ accountVocabulary.adminToolNotPermittedText }}
								</v-alert>

								<add-edit-user
									v-else-if="selectedTool === 'add-edit-user'"
								/>

								<!-- Pending approvals: each links to its approval page -->
								<pending-approvals
									v-else-if="selectedTool === 'pending-approvals'"
								/>

								<!-- Manifest Editor: unavailable until it is rebuilt on educoreForge's graphBuilder -->
								<v-alert
									v-else-if="selectedTool === 'manifest-editor'"
									type="info"
									variant="tonal"
									class="ma-4"
									:title="manifestEditorUnavailable.unavailableTitle"
									data-testid="admin-manifest-editor-unavailable"
								>
									{{ manifestEditorUnavailable.unavailableText }}
								</v-alert>

								<!-- OAuth Access (connections / revoke / clients / audit) -->
								<oauth-admin
									v-else-if="selectedTool === 'oauth-admin'"
								/>

								<!-- Mapping Survey (raters, surveys, results); the component also refuses a non-admin itself -->
								<ceds-rater-admin
									v-else-if="selectedTool === 'ceds-rater'"
								/>

								<!-- Dev Tools: dev-server-selector -->
								<v-card
									v-else-if="selectedTool === 'dev-tools'"
									class="ma-4"
									variant="outlined"
									min-width="420"
								>
									<v-card-title>Dev Server Selector</v-card-title>
									<v-card-text>
										<div class="mb-3">
											<strong class="mr-2">Current:</strong>
											<v-chip
												:color="profile.source === 'cookie' ? 'warning' : 'default'"
												size="small"
												prepend-icon="mdi-server-network"
											>
												{{ profile.label }}
											</v-chip>
										</div>

										<v-select
											v-model="selectedProfile"
											:items="profileOptions"
											item-title="title"
											item-value="value"
											label="Select backend"
											density="compact"
											hide-details
											class="mb-3"
										/>

										<div class="d-flex ga-2">
											<v-btn
												color="primary"
												:disabled="!selectedProfile"
												@click="applyProfile"
											>
												Apply &amp; Reload
											</v-btn>
											<v-btn variant="outlined" @click="clearProfile">
												Clear (use default)
											</v-btn>
										</div>
									</v-card-text>
								</v-card>
							</v-card-text>
						</v-card>
					</v-col>
				</v-row>
			</v-container>
	</div>
</template>

<style scoped>
.h-100 {
	height: 100%;
}
:deep(.v-container) {
	padding: 0;
}
.tool-area {
	min-height: calc(100vh - 180px);
}
</style>
