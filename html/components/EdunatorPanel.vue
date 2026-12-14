<script setup>
// EdunatorPanel.vue
//
// Shared Graphinator UI component. Provides the full streaming AI interface:
// stdout/stderr/control panels, settings, input with history, draggable divider,
// heartbeat tracking, control tag parsing, CID diagram resolution.
//
// Site-specific bits (nav, welcome text, auth) are provided via slots and props.

import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue';
import { marked } from 'marked';
import { parseMultipartContent, resolveCidReferences } from '../composables/useMultipartContent.js';
import { vizLoading } from '../composables/useVizRenderer.js';
import { buildZip } from './buildZip.js';
import { controlStringOf, turnIndexListNeedingControlHtmlOf } from '../stores/dmeSessionTurns.js';
import { answerPartsOf } from '../stores/askMiloAnswerParts.js';
import { activityPartsOf } from '../stores/askMiloActivityParts.js';

// Configure marked for streaming-friendly rendering
marked.setOptions({
	breaks: true,
	gfm: true,
});

const props = defineProps({
	// Required: the Pinia store instance (created via createEdunatorStore)
	store: { type: Object, required: true },

	// Optional: async function (contentSnippet) => string for AI-powered download filenames
	generateFilename: { type: Function, default: null },

	// Fallback filename prefix for downloads
	downloadPrefix: { type: String, default: 'graphinator-output' },

	// Model options for the settings panel
	modelOptions: {
		type: Array,
		default: () => [
			{ title: 'Opus', value: 'opus' },
			{ title: 'Sonnet', value: 'sonnet' },
			{ title: 'Haiku', value: 'haiku' },
		],
	},

	// Perspective options
	perspectiveOptions: {
		type: Array,
		default: () => [0, 1, 2, 3, 4, 5, 6, 7],
	},

	// Fallback prompt options if server doesn't provide them
	fallbackPromptOptions: {
		type: Array,
		default: () => [
			{ title: 'Graphinator', value: 'graphinator' },
			{ title: 'Default', value: 'default' },
		],
	},

	// Whether to auto-connect WebSocket on mount
	autoConnect: { type: Boolean, default: true },

	// Delay before WebSocket connection (ms)
	connectDelay: { type: Number, default: 1500 },

	// Example prompts shown in the prompts dialog. Each item may be a string
	// or an object with { text }. Empty array hides the dialog entirely.
	examplePrompts: {
		type: Array,
		default: () => [],
	},

	// Optional welcome HTML rendered as a fallback when no <slot name="welcome">
	// is provided by the consuming wrapper page.
	welcomeText: {
		type: String,
		default: '',
	},
});

const emit = defineEmits(['connected', 'disconnected']);

const graphStore = computed(() => props.store);

// Multi-tenant (08): load the user's versions for the selector when they enter User mode.
watch(() => graphStore.value.settings.graphMode, (mode) => {
	console.log(`[dmeOpenTrace] EdunatorPanel: graphMode watcher fired -> '${mode}'`);
	if (mode === 'user') { graphStore.value.listVersions(); }
}, { immediate: true });

// -------------------------------------------------------------------------
// Multi-tenant (doc 12): unsaved-changes switch guard.
//
// The version selector and the New button route through guarded handlers. On an UNSAVED
// graph (graphStore.isDirty, server-authoritative) a 3-way dialog opens: Save / Don't Save
// / Cancel. Cancel reverts the visible selection back to the active version. Because the
// v-select is one-way bound to a local mirror, reverting needs a forced re-sync (assigning
// the value it already holds will not dislodge Vuetify's optimistic pick) — so we drop to
// null and restore on the next tick.
const versionSelectModel = ref(null);
watch(() => graphStore.value.activeVersionRefId, (refId) => { versionSelectModel.value = refId; }, { immediate: true });

const unsavedDialogOpen = ref(false);
let unsavedResolve = null;

// Returns 'proceed' (open the target / New — discard the live writes or they were just
// saved) or 'cancel' (abort; the caller reverts the selector). Not dirty -> proceed silently.
const guardUnsaved = async () => {
	if (!graphStore.value.isDirty) return 'proceed';
	return new Promise((resolve) => {
		unsavedResolve = resolve;
		unsavedDialogOpen.value = true;
	});
};

const settleUnsaved = (choice) => {
	unsavedDialogOpen.value = false;
	const resolve = unsavedResolve;
	unsavedResolve = null;
	if (resolve) resolve(choice);
};

const onUnsavedSave = async () => {
	// Save clears isDirty (server + client). Proceed even if the save reports failure — the
	// user chose to move on; the version status line surfaces "Save failed".
	await graphStore.value.saveGraph();
	settleUnsaved('proceed');
};
const onUnsavedDontSave = () => settleUnsaved('proceed');
const onUnsavedCancel = () => settleUnsaved('cancel');

// Force the v-select to show the active version again after a Cancel.
const revertVersionSelect = async () => {
	const current = graphStore.value.activeVersionRefId;
	versionSelectModel.value = null;
	await nextTick();
	versionSelectModel.value = current;
};

const onSelectVersion = async (refId) => {
	// A null/empty emit or a same-version reselect is a no-op (never round-trips an open).
	console.log(`[dmeOpenTrace] EdunatorPanel.onSelectVersion: refId=${refId} (current active=${graphStore.value.activeVersionRefId})`);
	if (!refId || refId === graphStore.value.activeVersionRefId) { console.log(`[dmeOpenTrace] EdunatorPanel.onSelectVersion: NO-OP (empty or same version)`); return; }
	const decision = await guardUnsaved();
	console.log(`[dmeOpenTrace] EdunatorPanel.onSelectVersion: unsaved-guard decision='${decision}'`);
	if (decision === 'cancel') { await revertVersionSelect(); return; }
	await graphStore.value.openVersion(refId);
};

// New-version name prompt: clicking New opens a dialog asking for a name before minting.
// Resolves to the entered string, or null if the user cancels. Blank -> server auto-names.
const newNameDialogOpen = ref(false);
const newNameValue = ref('');
let newNameResolve = null;
const promptForVersionName = () => {
	newNameValue.value = '';
	newNameDialogOpen.value = true;
	return new Promise((resolve) => { newNameResolve = resolve; });
};
const settleNewName = (value) => {
	newNameDialogOpen.value = false;
	const resolve = newNameResolve;
	newNameResolve = null;
	if (resolve) resolve(value);
};
const onNewNameCreate = () => settleNewName(newNameValue.value);
const onNewNameCancel = () => settleNewName(null);

const onClickNewVersion = async () => {
	const decision = await guardUnsaved();
	if (decision === 'cancel') return; // New has nothing to revert in the selector
	const name = await promptForVersionName();
	if (name === null) return; // user cancelled the name dialog
	const trimmed = (name || '').trim();
	await graphStore.value.newVersion(trimmed || undefined);
};

// -------------------------------------------------------------------------
// Split stdout into response text, control HTML and working text
//
// The AI model can embed <control>...</control> tags inline in its output; everything inside them is routed to the
// right panel as raw HTML. It can also think between tool calls inside <working>...</working>; that text goes to
// the Activity panel, live as it streams, never to the answer. Everything else is rendered as markdown in the
// Response panel. The rules (unclosed tags, the **re: line, fail open) live in stores/askMiloAnswerParts.js.

const splitContent = computed(() => {
	const current = graphStore.value.currentResponse;
	const isResponseComplete = !(graphStore.value.loading && graphStore.value.isViewingLatest);
	const { response, control, workingList } = answerPartsOf(current ? current.stdout : '', { isResponseComplete });
	return { response, control, workingList };
});

const renderedStdout = computed(() => {
	if (!splitContent.value.response) return '';
	return marked.parse(splitContent.value.response);
});

// Render control panel content when response completes (not during streaming).
// During streaming, splitContent.control accumulates raw block contents but
// the panel shows "Rendering..." until done. On done, we process all blocks
// in one pass — multipart JSON gets CID-resolved, plain HTML appended as-is.

// Render a control string's blocks into targetElement (multipart JSON gets CID-resolved, plain HTML appended as-is).
const renderControlStringInto = async (controlString, targetElement) => {
	targetElement.innerHTML = '';
	for (const block of controlString.split('\x00').filter(Boolean)) {
		const multipart = parseMultipartContent(block);
		const wrapper = document.createElement('div');
		wrapper.innerHTML = multipart ? multipart.html : block;
		targetElement.appendChild(wrapper);
		if (multipart) {
			const errors = await resolveCidReferences(wrapper, multipart.attachments);
			if (errors.length > 0) {
				console.warn('[EdunatorPanel] CID resolution errors:', errors);
			}
		}
	}
};

// Serialize rendered DOM (with SVG diagrams) to self-contained HTML: each <svg> becomes a data-URI <img>, so a
// download carries its diagrams.
const serializedControlHtmlOf = (renderedElement) => {
	const rendered = renderedElement.cloneNode(true);
	rendered.querySelectorAll('svg').forEach((svg) => {
		const svgString = new XMLSerializer().serializeToString(svg);
		const dataUri = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgString)));
		const img = document.createElement('img');
		img.src = dataUri;
		img.style.maxWidth = '100%';
		svg.parentNode.replaceChild(img, svg);
	});
	return rendered.innerHTML;
};

const renderControlBlocks = async (controlString) => {
	if (!controlString) return;
	const resp = graphStore.value.currentResponse;

	// Always use the DOM ref panel for consistent mixed-content rendering
	multipartMode.value = true;
	await nextTick();
	if (!controlPanelRef.value) return;

	await renderControlStringInto(controlString, controlPanelRef.value);
	if (resp && controlPanelRef.value) {
		resp.controlHtml = serializedControlHtmlOf(controlPanelRef.value);
	}
};

// Saved sessions do not carry controlHtml (the panel redraws it), so a turn never viewed since loading has none.
// Save All draws those off-screen, in the page so layout-dependent diagrams render, then removes the scratch node.
const ensureControlHtmlOf = async (resp) => {
	const controlString = controlStringOf(resp.stdout);
	const offscreenElement = document.createElement('div');
	offscreenElement.style.cssText = 'position:absolute; left:-100000px; top:0; width:900px;';
	document.body.appendChild(offscreenElement);
	try {
		await renderControlStringInto(controlString, offscreenElement);
		resp.controlHtml = serializedControlHtmlOf(offscreenElement);
	} finally {
		offscreenElement.remove();
	}
};

// Trigger rendering when response finishes streaming
watch(() => graphStore.value.loading, (loading, wasLoading) => {
	if (wasLoading && !loading && splitContent.value.control) {
		renderControlBlocks(splitContent.value.control);
	}
});

// Re-render when navigating to a previously completed response, or when a saved session is loaded (the
// response object changes even if the index does not). Saved sessions no longer carry controlHtml, so the
// panel is drawn from the <control> blocks in stdout, which renderControlBlocks also serializes back.
watch(() => graphStore.value.currentResponse, () => {
	multipartMode.value = false;
	if (controlPanelRef.value) controlPanelRef.value.innerHTML = '';
	const resp = graphStore.value.currentResponse;
	if (resp && splitContent.value.control && !graphStore.value.loading) {
		renderControlBlocks(splitContent.value.control);
	}
});

// -------------------------------------------------------------------------
// Prompt options: prefer server-provided, fall back to prop

const promptOptions = computed(() => {
	if (graphStore.value.availablePrompts && graphStore.value.availablePrompts.length > 0) {
		return graphStore.value.availablePrompts;
	}
	return props.fallbackPromptOptions;
});

// -------------------------------------------------------------------------
// User input with history

const promptText = ref('');
const promptHistory = ref([]);
const historyIndex = ref(-1);
const promptInput = ref(null);

// -------------------------------------------------------------------------
// Settings panel

const showSettings = ref(false);
const showSessionSelector = ref(false);

const showExamplePrompts = ref(false);
const copiedPromptIndex = ref(null);

// Normalize prop into array of strings; supports string[] or [{text}].
const examplePrompts = computed(() =>
	(props.examplePrompts || [])
		.map((p) => (typeof p === 'string' ? p : (p && p.text) || ''))
		.filter(Boolean),
);

const copyPromptToClipboard = async (text, index) => {
	try {
		await navigator.clipboard.writeText(text);
		copiedPromptIndex.value = index;
		setTimeout(() => {
			if (copiedPromptIndex.value === index) copiedPromptIndex.value = null;
		}, 1500);
	} catch (err) {
		console.error('Clipboard write failed:', err);
	}
};

const formatSessionDate = (dateStr) => {
	if (!dateStr) return '';
	const d = new Date(dateStr);
	return d.toLocaleDateString('en-US', {
		month: 'short', day: 'numeric', year: 'numeric',
		hour: 'numeric', minute: '2-digit',
	});
};

// -------------------------------------------------------------------------
// Keyboard handling

const handleKeydown = (event) => {
	if (event.key === 'Enter' && !event.shiftKey) {
		event.preventDefault();
		submitPrompt();
		return;
	}
	if (event.key === 'ArrowUp' && promptText.value === '') {
		event.preventDefault();
		if (promptHistory.value.length === 0) return;
		if (historyIndex.value < promptHistory.value.length - 1) {
			historyIndex.value++;
		}
		promptText.value = promptHistory.value[historyIndex.value];
	}
	if (event.key === 'ArrowDown' && historyIndex.value >= 0) {
		event.preventDefault();
		historyIndex.value--;
		promptText.value = historyIndex.value >= 0 ? promptHistory.value[historyIndex.value] : '';
	}
};

// -------------------------------------------------------------------------
// Panel refs for auto-scroll

const stdoutPanel = ref(null);
const stderrPanel = ref(null);
const stderrExpanded = ref(true);
const fullscreenPanel = ref(null); // null | 'response' | 'activity' | 'visualization'
const controlPanel = ref(null);
const controlPanelRef = ref(null);
const outputRow = ref(null);
const multipartMode = ref(false);

// -------------------------------------------------------------------------
// Draggable column divider

const leftPanelPct = ref(50);
const dragging = ref(false);

const startDrag = (event) => {
	event.preventDefault();
	dragging.value = true;
	document.addEventListener('mousemove', onDrag);
	document.addEventListener('mouseup', stopDrag);
};

const onDrag = (event) => {
	if (!outputRow.value) return;
	const rect = outputRow.value.getBoundingClientRect();
	const pct = ((event.clientX - rect.left) / rect.width) * 100;
	leftPanelPct.value = Math.min(85, Math.max(15, pct));
};

const stopDrag = () => {
	dragging.value = false;
	document.removeEventListener('mousemove', onDrag);
	document.removeEventListener('mouseup', stopDrag);
};

watch(() => graphStore.value.currentResponse?.stdout, () => {
	nextTick(() => {
		if (stdoutPanel.value) {
			stdoutPanel.value.scrollTop = stdoutPanel.value.scrollHeight;
		}
	});
});

watch(() => [graphStore.value.currentResponse?.stderr, splitContent.value.workingList.join('')], () => {
	nextTick(() => {
		if (stderrPanel.value) {
			stderrPanel.value.scrollTop = stderrPanel.value.scrollHeight;
		}
	});
});

watch(() => graphStore.value.currentResponse?.controlHtml, () => {
	nextTick(() => {
		if (controlPanel.value) {
			controlPanel.value.scrollTop = controlPanel.value.scrollHeight;
		}
	});
});

// -------------------------------------------------------------------------
// Heartbeat staleness tracking

const now = ref(Date.now());
let nowTimer = null;

const heartbeatStatus = computed(() => {
	if (!graphStore.value.loading) return '';
	if (!graphStore.value.lastHeartbeat) return 'waiting...';
	const gap = Math.round((now.value - graphStore.value.lastHeartbeat) / 1000);
	if (gap < 10) return 'active';
	return `no activity ${gap}s`;
});

const heartbeatStale = computed(() => {
	if (!graphStore.value.loading || !graphStore.value.lastHeartbeat) return false;
	return (now.value - graphStore.value.lastHeartbeat) > 15000;
});

// -------------------------------------------------------------------------
// Lifecycle

// Multi-tenant (08): releasing a held user-graph lock on session exit. closeGraph() is a
// no-op when no version is open, so it is safe to call unconditionally. SPA navigation away
// unmounts this component synchronously and the axios close completes; a full tab close /
// refresh fires beforeunload where the same call is best-effort (the server-side reaper is
// the backstop for whatever does not complete).
const handleBeforeUnload = (event) => {
	// doc 12 req 2: an UNSAVED graph raises the browser's NATIVE Leave/Stay prompt only.
	// Custom dialogs and awaited saves are forbidden during beforeunload (platform limit),
	// so the synchronous preventDefault + returnValue is the whole guard. We deliberately do
	// NOT closeGraph() here when dirty: closeGraph tears down the live clone (losing the
	// unsaved writes), which would defeat req 2 if the user then chooses Stay. If the user
	// does Leave, the server-side reaper reclaims the orphaned clone (the documented backstop).
	if (graphStore.value.isDirty) {
		event.preventDefault();
		event.returnValue = '';
		return;
	}
	// Clean exit: free the clone promptly (best-effort; the reaper covers any miss).
	graphStore.value.closeGraph();
};

// pagehide fires when the page is ACTUALLY being unloaded (window/tab close, navigation away),
// after any beforeunload Leave/Stay decision — the browser-blessed moment for sendBeacon. This
// frees the live clone promptly on a real window close; beforeunload keeps only its native prompt.
const handlePageHide = () => {
	graphStore.value.closeGraphBeacon();
};

onMounted(() => {
	window.addEventListener('beforeunload', handleBeforeUnload);
	window.addEventListener('pagehide', handlePageHide);
	if (props.autoConnect) {
		setTimeout(() => {
			graphStore.value.connect();
			emit('connected');
		}, props.connectDelay);
		setTimeout(() => {
			if (promptInput.value) promptInput.value.focus();
		}, props.connectDelay + 100);
	}
});

onUnmounted(() => {
	window.removeEventListener('beforeunload', handleBeforeUnload);
	window.removeEventListener('pagehide', handlePageHide);
	graphStore.value.closeGraph();
	graphStore.value.disconnect();
	emit('disconnected');
	if (nowTimer) clearInterval(nowTimer);
});

watch(() => graphStore.value.loading, (loading) => {
	if (loading) {
		nowTimer = setInterval(() => { now.value = Date.now(); }, 1000);
	} else {
		if (nowTimer) { clearInterval(nowTimer); nowTimer = null; }
	}
});

// -------------------------------------------------------------------------
// Scrape form values from control panel on submit

const scrapeControlData = () => {
	if (!controlPanel.value) return null;
	const forms = controlPanel.value.querySelectorAll('form');
	const inputs = controlPanel.value.querySelectorAll('input, select, textarea');
	if (forms.length === 0 && inputs.length === 0) return null;

	const data = {};

	// Scrape named forms
	forms.forEach((form) => {
		const name = form.getAttribute('name') || form.id || form.dataset.name || 'default';
		data[name] = Object.fromEntries(new FormData(form));
	});

	// Scrape loose inputs not inside a form
	inputs.forEach((el) => {
		if (el.closest('form')) return; // already captured above
		const key = el.name || el.id || el.dataset.name;
		if (!key) return;
		if (!data['default']) data['default'] = {};
		if (el.type === 'checkbox' || el.type === 'radio') {
			data['default'][key] = el.checked;
		} else {
			data['default'][key] = el.value;
		}
	});

	return Object.keys(data).length > 0 ? data : null;
};

// -------------------------------------------------------------------------
// Submit handler

const submitPrompt = () => {
	const text = promptText.value.trim();
	if (!text) return;
	promptHistory.value.unshift(text);
	historyIndex.value = -1;
	const controlData = scrapeControlData();
	const prompt = controlData
		? `[CONTROL_STATE: ${JSON.stringify(controlData)}]\n\n${text}`
		: text;
	graphStore.value.sendPrompt(prompt);
};

// Clear prompt text when response completes
watch(() => graphStore.value.loading, (loading, wasLoading) => {
	if (wasLoading && !loading) {
		promptText.value = '';
		// doc 12: an askMilo turn just finished. A User-mode write may have dirtied the live
		// clone, so refresh the authoritative status -> isDirty mirror, keeping the SYNCHRONOUS
		// unload check and the switch guard accurate. No-op (server-guarded) outside User mode.
		graphStore.value.refreshStatus();
		nextTick(() => {
			if (promptInput.value) promptInput.value.focus();
		});
	}
}, { flush: 'post' });

const onNewSessionToggle = (checked) => {
	if (checked) {
		graphStore.value.startNewSession();
		multipartMode.value = false;
		if (controlPanelRef.value) {
			controlPanelRef.value.innerHTML = '';
		}
	}
};

// Computed helpers for template readability
const currentControlHtml = computed(() => graphStore.value.currentResponse?.controlHtml ?? '');
const currentStderr = computed(() => graphStore.value.currentResponse?.stderr ?? '');
// The Activity panel's log around the working notes: cost line and "Session saved" last, heartbeats folded into
// one count line once a note has appeared. The rules live in stores/askMiloActivityParts.js.
const activityParts = computed(() => activityPartsOf(currentStderr.value, { hasWorkingNotes: splitContent.value.workingList.length > 0 }));
const showLoadingIndicator = computed(() => graphStore.value.loading && graphStore.value.isViewingLatest);
const controlPending = computed(() => graphStore.value.loading && splitContent.value.control.length > 0);

// Shared filename: first download (either panel) generates via AI, caches on the response entry.
// Second download reuses the cached name. Both panels get the same base name, different extensions.
const sharedGenerateFilename = props.generateFilename ? async (snippet) => {
	const resp = graphStore.value.currentResponse;
	if (resp && resp.generatedFilename) return resp.generatedFilename;
	const name = await props.generateFilename(snippet);
	if (name && resp) resp.generatedFilename = name;
	return name;
} : null;

// Save All: build a ZIP with numbered file pairs + prompts index
const savingAll = ref(false);

const saveAll = async () => {
	const responses = graphStore.value.responses;
	if (!responses || responses.length === 0) return;

	savingAll.value = true;
	try {
		const files = [];
		const promptLines = [];

		const needingControlHtmlIndexList = turnIndexListNeedingControlHtmlOf(responses);
		for (let i = 0; i < responses.length; i++) {
			const resp = responses[i];
			const num = String(i + 1).padStart(2, '0');

			// Generate or reuse filename for this response
			let baseName = resp.generatedFilename;
			if (!baseName && props.generateFilename && resp.stdout) {
				try {
					const snippet = answerPartsOf(resp.stdout, { isResponseComplete: true }).response.slice(0, 500);
					baseName = await props.generateFilename(snippet);
					if (baseName) {
						baseName = baseName.replace(/['"`.]/g, '').trim();
						resp.generatedFilename = baseName;
					}
				} catch (_) { /* use fallback */ }
			}
			baseName = baseName || `${props.downloadPrefix}-${num}`;

			const fileName = `${num}-${baseName}`;

			// The answer only for the .md file: <control> blocks and <working> thinking left out
			const stdoutText = answerPartsOf(resp.stdout, { isResponseComplete: true }).response.trim();

			if (stdoutText) {
				files.push({ name: `${fileName}.md`, content: stdoutText });
			}
			if (needingControlHtmlIndexList.includes(i)) {
				await ensureControlHtmlOf(resp);
			}
			if (resp.controlHtml) {
				files.push({ name: `${fileName}.html`, content: resp.controlHtml });
			}

			promptLines.push(`${num}. ${(resp.prompt || '').slice(0, 200)}`);
		}

		// Add prompts index
		files.unshift({
			name: '00-prompts.txt',
			content: `Graphinator Session — ${new Date().toLocaleString()}\n\n${promptLines.join('\n')}\n`,
		});

		const blob = await buildZip(files);
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;

		// Generate a topic-sensitive ZIP filename via AI
		let zipName = `graphinator-session-${Date.now()}`;
		if (props.generateFilename) {
			try {
				const allPrompts = responses.map(r => (r.prompt || '').slice(0, 100)).join('; ');
				const aiName = await props.generateFilename(allPrompts);
				if (aiName) {
					zipName = aiName.replace(/['"`.]/g, '').replace(/\.zip$/i, '').trim();
				}
			} catch (_) { /* use fallback */ }
		}
		anchor.download = `${zipName}.zip`;
		anchor.click();
		URL.revokeObjectURL(url);
	} finally {
		savingAll.value = false;
	}
};

// Expose for parent component access if needed
defineExpose({ submitPrompt, promptText });
</script>

<template>
	<v-container fluid class="px-4 py-2 graphinator-container">
		<!-- Top row: left column (stdout + stderr) | divider | right panel -->
		<div ref="outputRow" class="output-row" :class="{ 'is-dragging': dragging }">
			<!-- ── Response (left) column ── -->
			<div
				class="left-column"
				:style="{ flex: fullscreenPanel === 'response' || fullscreenPanel === 'activity' ? '1 1 100%' : `0 0 calc(${leftPanelPct}% - 4px)` }"
				v-show="fullscreenPanel !== 'visualization'"
			>
				<div v-show="fullscreenPanel !== 'activity'" class="output-panel" :class="{ 'panel-loading': showLoadingIndicator }" style="flex: 1; min-height: 0; position: relative;">
					<!-- Left chevron: inside Response panel, left edge -->
					<div
						v-if="graphStore.canNavigatePrev"
						class="nav-chevron nav-chevron-left"
						@click="graphStore.navigatePrev()"
					>
						<v-icon size="28">mdi-chevron-left</v-icon>
					</div>
					<div class="panel-header">
						Response
						<span v-if="graphStore.responseCount > 1" class="response-counter">
							{{ graphStore.displayIndex }} / {{ graphStore.responseCount }}
						</span>
						<DownloadButton
							:content="splitContent.response"
							:generate-filename="sharedGenerateFilename"
							:fallback-name="downloadPrefix"
							file-type="md"
							title="Download as Markdown"
						/>
						<v-btn
							v-if="graphStore.hasResponses"
							icon
							variant="text"
							size="x-small"
							class="save-all-button"
							title="Save All Responses (ZIP)"
							:loading="savingAll"
							@click="saveAll"
						>
							<v-icon size="small">mdi-folder-download</v-icon>
						</v-btn>
						<v-btn
							icon
							variant="text"
							size="x-small"
							class="save-all-button"
							:title="fullscreenPanel === 'response' ? 'Exit fullscreen' : 'Fullscreen'"
							@click="fullscreenPanel = fullscreenPanel === 'response' ? null : 'response'"
						>
							<v-icon size="small">{{ fullscreenPanel === 'response' ? 'mdi-fullscreen-exit' : 'mdi-fullscreen' }}</v-icon>
						</v-btn>
						<span v-if="showLoadingIndicator" class="loading-indicator" :class="{ 'loading-stale': heartbeatStale }">
							Thinking... ({{ heartbeatStatus }})
						</span>
						<v-tooltip
							v-if="graphStore.currentResponse?.prompt"
							:text="graphStore.currentResponse.prompt"
							location="bottom"
							max-width="500"
							content-class="big-tooltip"
						>
							<template v-slot:activator="{ props: tipProps }">
								<span v-bind="tipProps" class="prompt-display">
									{{ graphStore.currentResponse.prompt }}
								</span>
							</template>
						</v-tooltip>
					</div>
					<div ref="stdoutPanel" class="panel-content prose">
						<div v-if="graphStore.hasResponses && splitContent.response" v-html="renderedStdout"></div>
						<div v-else-if="graphStore.hasResponses && showLoadingIndicator" class="welcome-text">
							<p>Waiting for response...</p>
						</div>
						<div v-else-if="!graphStore.hasResponses" class="welcome-text">
							<slot name="welcome">
								<p>Enter a prompt to begin.</p>
							</slot>
						</div>
					</div>
				</div>
				<div
					v-if="!fullscreenPanel || fullscreenPanel === 'activity'"
					class="output-panel stderr-panel"
					:class="{ 'stderr-collapsed': !stderrExpanded && fullscreenPanel !== 'activity', 'stderr-fullscreen': fullscreenPanel === 'activity' }"
				>
					<div class="panel-header" style="cursor: pointer;" @click="stderrExpanded = !stderrExpanded">
						Activity
						<v-icon size="14" class="ml-1" style="vertical-align: middle;">{{ stderrExpanded ? 'mdi-chevron-down' : 'mdi-chevron-up' }}</v-icon>
						<!-- .stop: the header itself toggles collapse; full view must not also collapse it -->
						<v-btn
							icon
							variant="text"
							size="x-small"
							class="save-all-button"
							data-testid="activity-fullscreen-button"
							:title="fullscreenPanel === 'activity' ? 'Exit fullscreen' : 'Fullscreen'"
							@click.stop="fullscreenPanel = fullscreenPanel === 'activity' ? null : 'activity'"
						>
							<v-icon size="small">{{ fullscreenPanel === 'activity' ? 'mdi-fullscreen-exit' : 'mdi-fullscreen' }}</v-icon>
						</v-btn>
					</div>
					<div v-show="stderrExpanded || fullscreenPanel === 'activity'" ref="stderrPanel" class="panel-content">
						<pre v-if="activityParts.leadingLogHtml" v-html="activityParts.leadingLogHtml" data-testid="activity-leading-log"></pre>
						<!-- askMilo's <working> thinking: model text, so text interpolation (escaped), never v-html -->
						<div
							v-for="(workingText, workingIndex) in splitContent.workingList"
							:key="workingIndex"
							class="activity-working-block"
							data-testid="activity-working-block"
						>
							<div class="activity-working-label">Milo is working</div>
							<div class="activity-working-text">{{ workingText }}</div>
						</div>
						<!-- askMilo's cost line, query log and "Session saved": always the end of the panel -->
						<pre v-if="activityParts.closingLogHtml" v-html="activityParts.closingLogHtml" data-testid="activity-closing-log"></pre>
						<span v-if="!currentStderr && splitContent.workingList.length === 0" class="text-medium-emphasis">Process activity will appear here...</span>
					</div>
				</div>
			</div>
			<!-- ── Divider ── -->
			<div v-if="!fullscreenPanel" class="column-divider" @mousedown="startDrag"></div>
			<!-- ── Visualization (right) column ── -->
			<div
				class="output-panel"
				:style="{ flex: fullscreenPanel === 'visualization' ? '1 1 100%' : `0 0 calc(${100 - leftPanelPct}% - 4px)` }"
				style="position: relative;"
				v-show="fullscreenPanel !== 'response' && fullscreenPanel !== 'activity'"
			>
				<!-- Right chevron: inside Visualization panel, right edge -->
				<div
					v-if="graphStore.canNavigateNext"
					class="nav-chevron nav-chevron-right"
					@click="graphStore.navigateNext()"
				>
					<v-icon size="28">mdi-chevron-right</v-icon>
				</div>
				<div class="panel-header">
					{{ currentControlHtml ? 'Visualization' : '' }}
					<DownloadButton
						v-if="currentControlHtml"
						:content="currentControlHtml"
						:generate-filename="sharedGenerateFilename"
						:fallback-name="`${downloadPrefix}-control`"
						file-type="html"
						title="Download as HTML"
					/>
					<v-btn
						icon
						variant="text"
						size="x-small"
						class="save-all-button"
						:title="fullscreenPanel === 'visualization' ? 'Exit fullscreen' : 'Fullscreen'"
						@click="fullscreenPanel = fullscreenPanel === 'visualization' ? null : 'visualization'"
					>
						<v-icon size="small">{{ fullscreenPanel === 'visualization' ? 'mdi-fullscreen-exit' : 'mdi-fullscreen' }}</v-icon>
					</v-btn>
				</div>
				<div ref="controlPanel" class="panel-content control-content">
					<div v-if="vizLoading" style="text-align: center; padding: 12px; color: #888;">
						Loading diagram renderer...
					</div>
					<div v-if="controlPending && !multipartMode" style="text-align: center; padding: 24px; color: #888; font-style: italic;">
						Rendering control content...
					</div>
					<div ref="controlPanelRef" v-show="multipartMode"></div>
					<div v-if="!multipartMode && !controlPending && currentControlHtml" v-html="currentControlHtml"></div>
					<div v-if="!multipartMode && !controlPending && !currentControlHtml" class="empty-visualization">
						<v-icon size="40" color="grey-lighten-2" class="mb-2">mdi-chart-box-outline</v-icon>
						<div class="text-caption text-medium-emphasis">Diagrams and visual output will appear here</div>
					</div>
				</div>
			</div>
		</div>

		<!-- Bottom: input + controls side by side -->
		<div class="input-row">
			<!-- While a User-mode graph is opening (clone provisioning), the whole input box
			     becomes a loading indicator: querying is disabled until the workspace is ready. -->
			<div v-if="graphStore.openInFlight" class="input-loading-overlay" data-testid="input-loading-overlay">
				<v-progress-circular indeterminate size="32" width="3" color="primary" />
				<span class="input-loading-text">Opening graph... querying is disabled until your workspace is ready.</span>
			</div>
			<v-textarea
				ref="promptInput"
				v-model="promptText"
				placeholder="Ask about education data standards, cross-standard mappings, or implementation guidance..."
				variant="outlined"
				rows="3"
				auto-grow
				hide-details
				:disabled="graphStore.loading || graphStore.openInFlight"
				@keydown="handleKeydown"
				class="input-field"
				:class="{ 'prompt-ready': !showLoadingIndicator, 'prompt-waiting': showLoadingIndicator }"
			/>
			<div class="input-controls">
				<div class="controls-row graph-mode-row">
					<v-btn-toggle
						v-model="graphStore.settings.graphMode"
						mandatory
						density="compact"
						variant="outlined"
						divided
						class="graph-mode-toggle"
						data-testid="graph-mode-toggle"
					>
						<v-btn value="standard" size="small" data-testid="graph-mode-standard">
							Standard
						</v-btn>
						<v-btn value="user" size="small" data-testid="graph-mode-user">
							User
						</v-btn>
					</v-btn-toggle>
				</div>
				<div class="controls-row version-selector-row" v-if="graphStore.settings.graphMode === 'user'" data-testid="version-selector">
					<v-select
						:items="graphStore.availableVersions"
						item-title="versionName"
						item-value="refId"
						:model-value="versionSelectModel"
						@update:modelValue="onSelectVersion"
						label="Version"
						density="compact"
						variant="outlined"
						hide-details
						style="max-width: 190px"
						data-testid="version-select"
					/>
					<v-btn size="small" variant="text" @click="onClickNewVersion" data-testid="version-new">New</v-btn>
					<v-btn size="small" variant="text" :disabled="!graphStore.activeVersionRefId || graphStore.isReadOnly" @click="graphStore.saveGraph()" data-testid="version-save">Save</v-btn>
					<v-chip v-if="graphStore.isReadOnly" size="x-small" color="warning" data-testid="version-readonly">Read-only</v-chip>
					<v-chip v-else-if="graphStore.isDirty" size="x-small" color="warning" variant="tonal" data-testid="version-dirty">Unsaved</v-chip>
				</div>

				<!-- doc 12 req 2: 3-way unsaved-changes guard for version switch / New. -->
				<v-dialog v-model="unsavedDialogOpen" persistent max-width="440" data-testid="unsaved-dialog">
					<v-card>
						<v-card-title>Unsaved changes</v-card-title>
						<v-card-text>This graph has unsaved changes. Save them before switching?</v-card-text>
						<v-card-actions>
							<v-spacer />
							<v-btn variant="text" @click="onUnsavedCancel" data-testid="unsaved-cancel">Cancel</v-btn>
							<v-btn variant="text" @click="onUnsavedDontSave" data-testid="unsaved-dontsave">Don't Save</v-btn>
							<v-btn variant="flat" color="primary" @click="onUnsavedSave" data-testid="unsaved-save">Save</v-btn>
						</v-card-actions>
					</v-card>
				</v-dialog>
				<!-- Name-your-new-graph prompt: appears when the user clicks New. -->
				<v-dialog v-model="newNameDialogOpen" persistent max-width="440" data-testid="new-version-dialog">
					<v-card>
						<v-card-title>Name your new graph</v-card-title>
						<v-card-text>
							<v-text-field
								v-model="newNameValue"
								label="Graph name"
								placeholder="e.g. My data model"
								autofocus
								hide-details
								density="comfortable"
								variant="outlined"
								@keyup.enter="onNewNameCreate"
								data-testid="new-version-name-input"
							/>
							<div class="text-caption text-medium-emphasis mt-2">Leave blank to auto-name by timestamp.</div>
						</v-card-text>
						<v-card-actions>
							<v-spacer />
							<v-btn variant="text" @click="onNewNameCancel" data-testid="new-version-cancel">Cancel</v-btn>
							<v-btn variant="flat" color="primary" @click="onNewNameCreate" data-testid="new-version-create">Create</v-btn>
						</v-card-actions>
					</v-card>
				</v-dialog>
				<!-- On-open confirmation removed: the input-row loading overlay (driven by
				     openInFlight) is now the open/ready signal. -->

				<div class="controls-row">
					<v-checkbox
						v-model="graphStore.settings.newSession"
						label="New Session"
						density="compact"
						@update:modelValue="onNewSessionToggle"
						hide-details
						color="primary"
						class="new-session-checkbox"
					/>
				</div>
				<div class="controls-row">
					<div class="icon-stack">
						<v-tooltip text="Example Prompts" location="top" content-class="big-tooltip">
							<template v-slot:activator="{ props: tipProps }">
								<v-btn
									icon
									v-bind="tipProps"
									variant="text"
									size="small"
									class="settings-btn"
									@click="showExamplePrompts = true"
								>
									<v-icon>mdi-information-outline</v-icon>
								</v-btn>
							</template>
						</v-tooltip>
						<v-tooltip text="Saved Sessions" location="top" content-class="big-tooltip">
							<template v-slot:activator="{ props: tipProps }">
								<v-btn
									icon
									v-bind="tipProps"
									variant="text"
									size="small"
									class="settings-btn"
									@click="showSessionSelector = true; graphStore.fetchSessionList()"
								>
									<v-icon>mdi-history</v-icon>
								</v-btn>
							</template>
						</v-tooltip>
						<v-menu v-model="showSettings" :close-on-content-click="false" location="top">
							<template v-slot:activator="{ props: menuProps }">
								<v-tooltip text="Pipeline Settings" location="top" content-class="big-tooltip">
									<template v-slot:activator="{ props: tipProps }">
										<v-btn
											icon
											v-bind="{ ...menuProps, ...tipProps }"
											variant="text"
											size="small"
											class="settings-btn"
											:color="showSettings ? 'primary' : undefined"
										>
											<v-icon>mdi-cog</v-icon>
										</v-btn>
									</template>
								</v-tooltip>
							</template>
						<v-card min-width="340" max-width="420" class="settings-card">
							<v-card-title class="text-subtitle-1 font-weight-bold pb-1">
								Pipeline Settings
							</v-card-title>
							<v-card-text class="pt-2">
								<!-- Basic controls -->
								<v-select
									v-model="graphStore.settings.model"
									:items="modelOptions"
									label="Model"
									density="compact"
									variant="outlined"
									hide-details
									class="mb-3"
								/>
								<!-- All controls -->
								<div class="mt-2">
									<v-select
										v-model="graphStore.settings.agentModel"
										:items="modelOptions"
										label="Agent Model"
										density="compact"
										variant="outlined"
										hide-details
										class="mb-3"
									/>
									<div class="text-caption text-medium-emphasis mb-1">Tools</div>
									<div class="tools-grid mb-3">
										<v-checkbox
											v-for="tool in graphStore.availableTools"
											:key="tool"
											v-model="graphStore.settings.tools"
											:label="tool"
											:value="tool"
											density="compact"
											hide-details
											color="primary"
										/>
									</div>
									<v-select
										v-model="graphStore.settings.promptName"
										:items="promptOptions"
										label="Prompt"
										density="compact"
										variant="outlined"
										hide-details
										class="mb-3"
									/>
									<div class="d-flex align-center ga-3 mb-1">
										<v-select
											v-model="graphStore.settings.perspectives"
											:items="perspectiveOptions"
											label="Perspectives"
											density="compact"
											variant="outlined"
											hide-details
											style="max-width: 140px"
										/>
										<v-switch
											v-model="graphStore.settings.summarize"
											label="Summarize"
											density="compact"
											hide-details
											:disabled="graphStore.settings.perspectives === 0"
											color="primary"
										/>
									</div>
									<v-switch
										v-model="graphStore.settings.serialFanOut"
										label="Serial Fan-Out"
										density="compact"
										hide-details
										color="primary"
									/>
								</div>
							</v-card-text>
						</v-card>
					</v-menu>
					</div>
					<v-btn
						color="primary"
						@click="submitPrompt"
						:loading="graphStore.loading || graphStore.openInFlight"
						:disabled="!graphStore.connected || !promptText.trim() || graphStore.openInFlight"
						size="large"
						class="ml-2 submit-btn"
					>
						Submit
					</v-btn>
				</div>
			</div>
		</div>

		<!-- Status alert -->
		<v-alert
			v-if="graphStore.statusMsg"
			type="warning"
			density="compact"
			class="mt-2"
			closable
			@click:close="graphStore.statusMsg = ''"
		>
			{{ graphStore.statusMsg }}
		</v-alert>

		<!-- Session selector overlay -->
		<v-dialog
			v-model="showSessionSelector"
			max-width="500"
			scrollable
		>
			<v-card>
				<v-card-title class="d-flex align-center justify-space-between">
					<span>Saved Sessions</span>
					<v-btn icon variant="text" size="small" @click="showSessionSelector = false">
						<v-icon>mdi-close</v-icon>
					</v-btn>
				</v-card-title>
				<v-divider />
				<v-card-text style="max-height: 400px; padding: 0;">
					<v-list-item
						@click="graphStore.startNewSession(); showSessionSelector = false"
						class="session-new-item"
					>
						<template v-slot:prepend>
							<v-icon color="primary">mdi-plus-circle</v-icon>
						</template>
						<v-list-item-title class="font-weight-medium text-primary">New Session</v-list-item-title>
					</v-list-item>
					<v-divider />

					<v-list v-if="graphStore.sessionList.length > 0" density="compact">
						<v-list-item
							v-for="session in graphStore.sessionList"
							:key="session.refId"
							@click="graphStore.loadSession(session.refId); showSessionSelector = false"
							:class="{ 'session-active': session.refId === graphStore._activeSessionRefId }"
						>
							<v-list-item-title>{{ session.sessionName || 'Untitled Session' }}</v-list-item-title>
							<v-list-item-subtitle>{{ formatSessionDate(session.createdAt) }}</v-list-item-subtitle>
						</v-list-item>
					</v-list>
					<div v-else class="text-center pa-6 text-medium-emphasis">
						No saved sessions yet
					</div>
				</v-card-text>
			</v-card>
		</v-dialog>

		<!-- Example prompts panel -->
		<v-dialog v-model="showExamplePrompts" max-width="720" scrollable>
			<v-card class="example-prompts-card">
				<v-card-title class="d-flex align-center justify-space-between">
					<span>Example Prompts</span>
					<v-btn icon variant="text" size="small" @click="showExamplePrompts = false">
						<v-icon>mdi-close</v-icon>
					</v-btn>
				</v-card-title>
				<v-divider />
				<v-card-text class="example-prompts-body">
					<div class="example-prompts-intro">
						Click any prompt to copy it, then paste into the input field.
					</div>
					<div
						v-for="(prompt, index) in examplePrompts"
						:key="index"
						class="example-prompt-card"
					>
						<div class="example-prompt-text">{{ prompt }}</div>
						<v-btn
							size="small"
							variant="tonal"
							:color="copiedPromptIndex === index ? 'success' : 'primary'"
							class="example-prompt-copy"
							@click="copyPromptToClipboard(prompt, index)"
						>
							<v-icon start>{{ copiedPromptIndex === index ? 'mdi-check' : 'mdi-content-copy' }}</v-icon>
							{{ copiedPromptIndex === index ? 'Copied' : 'Copy' }}
						</v-btn>
					</div>
				</v-card-text>
			</v-card>
		</v-dialog>

		<!-- Connection indicator -->
		<div class="connection-status">
			<v-chip
				:color="graphStore.connected ? 'success' : 'error'"
				size="x-small"
				variant="tonal"
			>
				<v-icon start size="10">{{ graphStore.connected ? 'mdi-circle' : 'mdi-circle-outline' }}</v-icon>
				{{ graphStore.connected ? 'Connected' : 'Disconnected' }}
			</v-chip>
		</div>
	</v-container>
</template>

<style scoped>
.graphinator-container {
	display: flex;
	flex-direction: column;
	flex: 1;
	min-height: 0;
	overflow: hidden;
}

.output-row {
	display: flex;
	flex: 1;
	min-height: 0;
	min-width: 0;       /* allow the row to shrink below intrinsic content width */
	max-width: 100%;    /* never let a long unbreakable child push the row past the viewport */
	overflow: hidden;   /* clip children that still try — keeps the drag-bar math sane */
}

.output-row.is-dragging {
	cursor: col-resize;
	user-select: none;
}

.left-column {
	display: flex;
	flex-direction: column;
	min-height: 0;
	min-width: 0;       /* same reason as .output-row — shrink below intrinsic child width */
	gap: 6px;
}

.output-panel {
	display: flex;
	flex-direction: column;
	border: 1px solid var(--edu-gray-100, #EEF1F7);
	border-radius: var(--edu-radius-md, 12px);
	overflow: hidden;
	min-width: 0;
	background: var(--edu-surface, #fff);
}

.stderr-panel {
	flex: 0 0 auto;
	max-height: 110px;
}

.stderr-fullscreen {
	flex: 1 1 auto;
	max-height: none;
	min-height: 0;
}

.stderr-collapsed {
	max-height: none;
	flex: 0 0 auto;
}

.stderr-collapsed .panel-content {
	display: none;
}

/* Bright red errors in stderr — used by ws-error class and Pipeline error prefix */
.stderr-panel :deep(.ws-error) {
	color: #ff1744;
	font-weight: bold;
}

.stderr-panel :deep(pre) {
	white-space: pre-wrap;
	word-break: break-word;
}

/* the line that stands in for the heartbeats once Milo has written a working note */
.stderr-panel :deep(.activity-heartbeat-count) {
	opacity: 0.6;
	font-style: italic;
}

/* askMilo's <working> thinking, set apart from the process log lines above it */
.activity-working-block {
	margin: 6px 0;
	padding: 4px 8px;
	border-left: 3px solid var(--edu-teal, #00B5B8);
	background: rgba(0, 181, 184, 0.06);
}

.activity-working-label {
	font-size: 0.75em;
	font-weight: 600;
	text-transform: uppercase;
	letter-spacing: 0.04em;
	color: var(--edu-teal, #00B5B8);
}

.activity-working-text {
	font-style: italic;
	white-space: pre-wrap;
	word-break: break-word;
}

.panel-loading {
	border-color: var(--edu-teal, #00B5B8);
	border-width: 1.5px;
}

.loading-indicator {
	float: right;
	color: var(--edu-teal, #00B5B8);
	font-weight: 600;
	font-style: normal;
	font-size: 0.7rem;
	animation: pulse-text 2s ease-in-out infinite;
}

@keyframes pulse-text {
	0%, 100% { opacity: 1; }
	50% { opacity: 0.4; }
}

.loading-stale {
	color: #c62828;
	animation: none;
	font-weight: 600;
}

.column-divider {
	flex: 0 0 8px;
	cursor: col-resize;
	background: transparent;
	position: relative;
}

.column-divider::after {
	content: '';
	position: absolute;
	top: 0;
	bottom: 0;
	left: 3px;
	width: 2px;
	background: var(--edu-gray-100, #EEF1F7);
	transition: background 0.15s;
}

.column-divider:hover::after,
.is-dragging .column-divider::after {
	background: var(--edu-teal, #00B5B8);
}

.panel-header {
	background: var(--edu-gray-50, #F8F9FC);
	padding: 8px 14px;
	font-family: 'Open Sans', sans-serif;
	font-weight: 700;
	font-size: 0.7rem;
	text-transform: uppercase;
	letter-spacing: 0.1em;
	color: var(--edu-gray-500, #7A8499);
	border-bottom: 1px solid var(--edu-gray-100, #EEF1F7);
}

.panel-loading > .panel-header {
	background: rgba(0, 181, 184, 0.06);
}

.panel-content {
	flex: 1;
	overflow-y: auto;
	overflow-x: auto;      /* long unbreakable content scrolls within the panel */
	padding: 16px 18px;
	background: #fff;
	min-height: 0;
	min-width: 0;          /* allow shrinking below intrinsic child width */
	overflow-wrap: anywhere; /* prose/markdown text breaks at arbitrary points if needed */
	word-break: break-word;
}

/* Injected HTML inside the control panel must not force the panel wider.
   Tables, code blocks, and pre elements with long unbreakable lines scroll
   within themselves instead of pushing the layout. */
.control-content :deep(pre),
.control-content :deep(code) {
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	word-break: break-word;
}
.control-content :deep(table) {
	max-width: 100%;
	display: block;
	overflow-x: auto;
}
.control-content :deep(img),
.control-content :deep(svg) {
	max-width: 100%;
	height: auto;
}

/* STDERR keeps raw pre styling */
.panel-content pre {
	font-family: 'Courier New', Courier, monospace;
	font-size: 0.85rem;
	line-height: 1.5;
	margin: 0;
	white-space: pre-wrap;
	word-wrap: break-word;
	color: #1a1a1a;
}

/* Prose styles for rendered markdown in STDOUT */
.prose :deep(h1) { font-size: 1.4rem; font-weight: 700; margin: 0.8em 0 0.4em; }
.prose :deep(h2) { font-size: 1.2rem; font-weight: 600; margin: 0.7em 0 0.3em; }
.prose :deep(h3) { font-size: 1.05rem; font-weight: 600; margin: 0.6em 0 0.3em; }
.prose :deep(p) { margin: 0.4em 0; line-height: 1.6; }
.prose :deep(ul), .prose :deep(ol) { margin: 0.4em 0; padding-left: 1.5em; }
.prose :deep(li) { margin: 0.2em 0; line-height: 1.5; }
.prose :deep(code) {
	font-family: 'Courier New', Courier, monospace;
	font-size: 0.85em;
	background: rgba(0, 0, 0, 0.06);
	padding: 0.15em 0.3em;
	border-radius: 3px;
}
.prose :deep(pre) {
	background: #2d2d2d;
	color: #f8f8f2;
	padding: 0.8em 1em;
	border-radius: 4px;
	overflow-x: auto;
	margin: 0.5em 0;
}
.prose :deep(pre code) {
	background: none;
	padding: 0;
	color: inherit;
}
.prose :deep(blockquote) {
	border-left: 3px solid rgba(0, 0, 0, 0.2);
	margin: 0.5em 0;
	padding: 0.3em 0.8em;
	color: #555;
}
.prose :deep(table) {
	border-collapse: collapse;
	margin: 0.5em 0;
	width: 100%;
}
.prose :deep(th), .prose :deep(td) {
	border: 1px solid rgba(0, 0, 0, 0.12);
	padding: 0.4em 0.6em;
	text-align: left;
}
.prose :deep(th) {
	background: #f0f0f0;
	font-weight: 600;
}
.prose :deep(hr) {
	border: none;
	border-top: 1px solid rgba(0, 0, 0, 0.12);
	margin: 0.8em 0;
}
.prose :deep(strong) { font-weight: 600; }
.prose :deep(a) { color: var(--edu-teal, #00B5B8); text-decoration: none; }
.prose :deep(a:hover) { text-decoration: underline; }

/* Control panel: style injected HTML form elements */
.control-content :deep(select),
.control-content :deep(input:not([type="submit"]):not([type="button"]):not([type="hidden"])),
.control-content :deep(textarea) {
	font-family: inherit;
	font-size: 0.9rem;
	padding: 4px 8px;
	border: 1px solid rgba(0, 0, 0, 0.2);
	border-radius: 4px;
	background: #fff;
	margin: 2px 0;
}

.control-content :deep(button),
.control-content :deep(input[type="submit"]) {
	font-family: inherit;
	font-size: 0.85rem;
	padding: 6px 16px;
	border: none;
	border-radius: 4px;
	background: #1976d2;
	color: #fff;
	cursor: pointer;
	margin: 4px 2px;
}

.control-content :deep(button:hover),
.control-content :deep(input[type="submit"]:hover) {
	background: #1565c0;
}

.control-content :deep(label) {
	display: inline-block;
	margin: 4px 8px 4px 0;
	font-size: 0.9rem;
}

.input-row {
	position: relative;
	display: flex;
	align-items: stretch;
	padding-top: 12px;
	flex-shrink: 0;
	gap: 12px;
}

.input-loading-overlay {
	position: absolute;
	inset: 0;
	z-index: 5;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 14px;
	padding: 0 20px;
	background: rgba(var(--v-theme-surface), 0.94);
	border-radius: 8px;
	text-align: center;
}
.input-loading-text {
	font-size: 0.95rem;
	color: rgb(var(--v-theme-on-surface));
}
.input-field {
	flex: 1;
}

.prompt-ready :deep(.v-field__outline) {
	--v-field-border-opacity: 1;
	--v-field-border-width: 2px;
	color: rgb(var(--v-theme-primary));
	transition: all 0.3s ease;
}

.prompt-waiting :deep(.v-field__outline) {
	--v-field-border-opacity: 0.3;
	--v-field-border-width: 1px;
	transition: all 0.3s ease;
}

.input-controls {
	display: flex;
	flex-direction: column;
	justify-content: flex-end;
	flex: 0 0 auto;
	gap: 4px;
}

.controls-row {
	display: flex;
	align-items: center;
	justify-content: flex-end;
}

.new-session-checkbox {
	flex: 0 0 auto;
}

.graph-mode-row {
	margin-bottom: 4px;
}

.graph-mode-toggle {
	margin-left: auto;
}

.settings-card {
	max-height: 500px;
	overflow-y: auto;
}

.tools-grid {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 0;
}

.submit-btn {
	align-self: stretch;
	min-height: 56px;
}

.connection-status {
	display: flex;
	justify-content: flex-end;
	padding-top: 8px;
	flex-shrink: 0;
}

.control-content :deep(.cid-rendered-content) {
	margin: 12px 0;
	text-align: center;
	cursor: pointer;
}

.control-content :deep(.cid-rendered-content svg) {
	max-width: 100%;
	height: auto;
}

.control-content :deep(.cid-render-error) {
	margin: 8px 0;
}

.empty-visualization {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	height: 100%;
	min-height: 120px;
	text-align: center;
	padding: 24px;
}

.welcome-text {
	color: #555;
	padding: 8px 4px;
}

.welcome-text :deep(h2) {
	font-size: 1.3rem;
	font-weight: 600;
	color: #333;
	margin-bottom: 0.6em;
}

.welcome-text :deep(p) {
	margin: 0.6em 0;
	line-height: 1.6;
}

.welcome-text :deep(ol) {
	margin: 0.4em 0 0.8em;
	padding-left: 1.5em;
}

.welcome-text :deep(li) {
	margin: 0.3em 0;
	line-height: 1.6;
}

.welcome-text :deep(em) {
	color: #1976d2;
}

.control-content :deep(.cid-fullscreen) {
	position: fixed;
	top: 0;
	left: 0;
	width: 100vw;
	height: 100vh;
	background: rgba(255, 255, 255, 0.95);
	z-index: 1000;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 40px;
	cursor: zoom-out;
}

.control-content :deep(.cid-fullscreen svg) {
	max-width: 90vw;
	max-height: 90vh;
}

/* Response history navigation chevrons */
.nav-chevron {
	position: absolute;
	top: 50%;
	transform: translateY(-50%);
	z-index: 10;
	width: 36px;
	height: 64px;
	display: flex;
	align-items: center;
	justify-content: center;
	background: rgba(0, 0, 0, 0.06);
	border-radius: 4px;
	cursor: pointer;
	opacity: 0;
	transition: opacity 0.2s, background 0.15s;
	color: #555;
}

.output-panel:hover .nav-chevron,
.left-column:hover .nav-chevron {
	opacity: 1;
}

.nav-chevron:hover {
	background: rgba(0, 0, 0, 0.15);
	color: #222;
}

.nav-chevron-left {
	left: 4px;
}

.nav-chevron-right {
	right: 4px;
}

/* Save All button */
.save-all-button {
	opacity: 0.6;
}
.save-all-button:hover {
	opacity: 1;
}

/* Response counter in header */
.response-counter {
	font-weight: 400;
	font-size: 0.75rem;
	color: #999;
	margin-left: 8px;
}

/* Vertically stacked icon buttons */
.icon-stack {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 0;
}

/* Session selector styles */
.session-active {
	background: rgba(25, 118, 210, 0.08);
}

.session-new-item {
	cursor: pointer;
}

.session-new-item:hover {
	background: rgba(25, 118, 210, 0.04);
}

/* Prompt display in STDOUT header */
.prompt-display {
	display: inline-block;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	max-width: calc(100% - 220px);
	vertical-align: middle;
	font-weight: 400;
	font-style: italic;
	color: #888;
	font-size: 0.75rem;
	margin-left: 8px;
}
</style>

<style>
/* Unscoped: Vuetify tooltips render in a teleported overlay outside the component */
.big-tooltip {
	font-size: 1rem !important;
	padding: 8px 14px !important;
	line-height: 1.4 !important;
}

.example-prompts-card {
	font-family: Georgia, 'Times New Roman', serif;
}

.example-prompts-body {
	padding-top: 16px !important;
	padding-bottom: 16px !important;
}

.example-prompts-intro {
	font-size: 0.85rem;
	color: #666;
	margin-bottom: 14px;
	font-style: italic;
}

.example-prompt-card {
	position: relative;
	padding: 14px 16px;
	margin-bottom: 12px;
	border: 1px solid rgba(0, 0, 0, 0.12);
	border-radius: 6px;
	background: #fafafa;
	transition: background 0.15s ease;
}

.example-prompt-card:hover {
	background: #f0f4f8;
}

.example-prompt-text {
	font-size: 0.95rem;
	line-height: 1.5;
	color: #222;
	user-select: text;
	-webkit-user-select: text;
	margin-bottom: 10px;
	white-space: pre-wrap;
}

.example-prompt-copy {
	align-self: flex-end;
}
</style>
