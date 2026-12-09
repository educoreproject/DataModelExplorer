<script setup>
// Developer Resources: the landing page of the sidebar's Developer Resources section (BD 2026-12-05). EDUcore is plumbing: the graph, its mappings and
// its permanent URIs are meant to be built on. This page says how the mappings are made (the federated hub approach, CEDS and CTDL as peer hubs), how to
// connect a developer environment to the MCP server, and what has been built on it so far (the EDUcore Quiz app). Meanings, Rosetta and the MCP Access
// Guide live in the same sidebar section; their routes stay under /explore so existing links keep working.

useHead({
	title: 'Developer Resources',
	meta: [{ name: 'description', content: 'Build on EDUcore: connect your development environment to the EDUcore MCP server, learn the federated hub approach that maps every standard to CEDS and CTDL, and see applications built on the graph.' }],
});

const MCP_SERVER_URL = 'https://ed-core.org/mcp';
const SUPPORT_EMAIL_ADDRESS = 'support@educore.org';

// what EDUcore supplies to an application built on it
const pipeList = [
	{ icon: 'mdi-graph-outline', head: 'The federated knowledge graph', text: 'Every standard, class, property and code set, each kept in its own words, with its mappings to the hub meanings.' },
	{ icon: 'mdi-hexagon-multiple-outline', head: 'Meanings with permanent URIs', text: 'Each hub card names one idea once, with an EDUcore URI you can store, cite and join on.' },
	{ icon: 'mdi-connection', head: 'An MCP server for agents', text: 'Read-only access for Claude, Gemini, ChatGPT and any MCP client, so an agent can build from the graph itself.' },
	{ icon: 'mdi-api', head: 'A REST API and downloads', text: 'Public endpoints for the schema, specifications and walk, plus SSSOM mapping sets and hub cards to download.' },
];

// the four match edges: one per SKOS relation
const matchEdgeList = [
	{ name: 'EXACT_MATCH', skos: 'skos:exactMatch', text: 'The element and the meaning are the same idea; either can stand in for the other.' },
	{ name: 'CLOSE_MATCH', skos: 'skos:closeMatch', text: 'Close enough to exchange in most uses, with a difference worth knowing.' },
	{ name: 'BROAD_MATCH', skos: 'skos:broadMatch', text: 'The meaning is broader than the element.' },
	{ name: 'NARROW_MATCH', skos: 'skos:narrowMatch', text: 'The meaning is narrower than the element.' },
];

const devSetupList = [
	{ name: 'Claude Code', command: `claude mcp add --transport http educore-standards ${MCP_SERVER_URL}`, after: 'Then run /mcp and choose educore-standards to sign in.' },
	{ name: 'Gemini CLI', command: `gemini mcp add --transport http educore-standards ${MCP_SERVER_URL}`, after: 'Then run /mcp auth educore-standards to sign in.' },
	{ name: 'Codex CLI', command: `codex mcp add educore-standards --url ${MCP_SERVER_URL}`, after: 'Then run codex mcp login educore-standards to sign in.' },
];

const mcpJsonExample = `{
  "mcpServers": {
    "educore-standards": {
      "type": "http",
      "url": "${MCP_SERVER_URL}"
    }
  }
}`;

// the tool families the server offers, for an agent writing code against it
const toolFamilyList = [
	{ name: 'standards_*', text: 'Answers from the graph with no Cypher: search, grep, an element and its neighbourhood, mappings, code sets, unmapped elements, statistics, and how the server works (standards_about).' },
	{ name: 'rosetta_*', text: 'Submit your own fields and fetch a judged draft of the hub meaning each one expresses.' },
	{ name: 'getSchema / cypherQuery', text: 'The graph\'s labels, relationships and example queries; then read-only, parameterised Cypher for anything the other tools do not ask.' },
];

const devPromptList = [
	'Use the educore-standards MCP to list every CEDS meaning that SIF and Ed-Fi both map to, with each element\'s URI.',
	'Generate a TypeScript type for a learner record whose fields are the CTDL meanings for a credential, with the EDUcore URI of each field in a comment.',
	'Build a crosswalk table from my JSON Schema to CEDS, keeping only exact and close matches, and flag anything unmapped.',
];

// applications built on the graph
const builtAppList = [
	{
		name: 'EDUcore Mastery — the Quiz app',
		icon: 'mdi-school-outline',
		url: 'https://github.com/educoreproject/quiz_app_poc',
		summary: 'A daily quiz for learning the education data standards, tracking what you know of each one across three layers: Data Model, Transport and API.',
		pointList: [
			'303 multiple-choice questions mined from the live graph through the MCP server, across 16 standards.',
			'Every correct answer and explanation is grounded in real graph nodes: entities, properties, code-set values, serialization formats and operations.',
			'Wrong answers are drawn from sibling nodes in the same standard, so they are plausible rather than invented.',
			'An agent with EDUcore MCP access can regenerate the whole question bank in one session as the graph grows.',
		],
	},
];

const buildIdeaList = [
	{ icon: 'mdi-swap-horizontal', text: 'Crosswalk and transformation services between two standards, joined through one hub meaning.' },
	{ icon: 'mdi-check-decagram-outline', text: 'Validators that check a payload\'s fields against the meanings they claim to carry.' },
	{ icon: 'mdi-card-account-details-outline', text: 'Credential and learner-record translators that read CTDL, CLR or Open Badges and write CEDS.' },
	{ icon: 'mdi-robot-outline', text: 'Agents and copilots that answer standards questions from the graph rather than from memory.' },
];
</script>

<template>
	<v-container class="py-8" style="max-width: 960px;" data-testid="developer-resources">
		<!-- Page header -->
		<h1 class="text-h4 font-weight-bold text-primary mb-2">Developer Resources</h1>
		<p class="text-body-1 text-medium-emphasis mb-6">
			Everything you need to build on EDUcore: how the mappings are made, how to connect your development environment, and what others have built.
		</p>

		<!-- ═══════════════ EDUcore is plumbing ═══════════════ -->
		<v-card variant="tonal" color="primary" class="mb-10" data-testid="developer-plumbing">
			<v-card-text class="pa-6">
				<h2 class="text-h6 font-weight-bold mb-2">
					<v-icon icon="mdi-pipe" class="mr-1" />EDUcore is plumbing
				</h2>
				<p class="text-body-1 mb-4">
					EDUcore isn't the end product. It's the infrastructure underneath: the pipes that carry meaning between education data standards.
					We keep the standards, the mappings between them and the identifiers for what they mean, and we expect you to build on them.
					Apps, agents, crosswalks, validators: the graph is there for you to build on.
				</p>
				<v-row dense>
					<v-col v-for="onePipe in pipeList" :key="onePipe.head" cols="12" sm="6">
						<div class="d-flex align-start ga-3">
							<v-icon :icon="onePipe.icon" color="primary" class="mt-1" />
							<div>
								<div class="text-body-2 font-weight-bold">{{ onePipe.head }}</div>
								<div class="text-body-2">{{ onePipe.text }}</div>
							</div>
						</div>
					</v-col>
				</v-row>
			</v-card-text>
		</v-card>

		<!-- ═══════════════ The federated ontological approach ═══════════════ -->
		<section class="mb-12" data-testid="developer-federated">
			<h2 class="text-h5 font-weight-bold mb-3">The federated approach to mapping</h2>
			<p class="text-body-1 mb-4">
				Most crosswalk projects try to force every standard into one master schema. EDUcore doesn't. Each standard keeps its own model, in its own words,
				and is <strong>federated</strong> through shared <strong>hubs</strong>. A hub is a standard chosen to name ideas once.
				Every other standard's elements point at the hub's ideas, so no standard has to change.
			</p>

			<v-row class="mb-4">
				<v-col cols="12" md="6" class="d-flex">
					<v-card variant="outlined" class="flex-grow-1">
						<v-card-title class="text-subtitle-1 font-weight-bold">
							<v-icon icon="mdi-database-outline" color="primary" class="mr-1" />CEDS hub
						</v-card-title>
						<v-card-text class="text-body-2">
							The Common Education Data Standards: the shared vocabulary for P-20W data, covering students, staff, organizations, enrollment, assessment and more.
							Most of what SIF, Ed-Fi, PESC and OneRoster carry about learners and schools lands on a CEDS card.
						</v-card-text>
					</v-card>
				</v-col>
				<v-col cols="12" md="6" class="d-flex">
					<v-card variant="outlined" class="flex-grow-1">
						<v-card-title class="text-subtitle-1 font-weight-bold">
							<v-icon icon="mdi-certificate-outline" color="primary" class="mr-1" />CTDL hub
						</v-card-title>
						<v-card-text class="text-body-2">
							The Credential Transparency Description Language: the shared vocabulary for credentials, competencies, learning opportunities and pathways.
							Achievements, credentials and competencies in CLR, Open Badges, CASE and the transcript standards land on a CTDL card.
						</v-card-text>
					</v-card>
				</v-col>
			</v-row>

			<p class="text-body-2 text-medium-emphasis mb-4">
				A standard isn't assigned to one hub. Every mapped standard maps to both, element by element, to whichever hub names that idea.
				Ed-Fi, for example, has over a thousand edges to CEDS cards and a few hundred to CTDL cards.
			</p>

			<h3 class="text-subtitle-1 font-weight-bold mb-2">How it fits together</h3>
			<ol class="federated-steps text-body-2 mb-4">
				<li>
					<strong>A meaning is a hub card.</strong> Each idea a hub names, like a person's birth date or a credential's issuer, becomes one card with a
					permanent EDUcore URI. Browse them on the <NuxtLink to="/explore/meanings">Meanings</NuxtLink> page.
				</li>
				<li>
					<strong>Elements map to meanings, not to each other.</strong> An element in any standard points at a hub card through one of four match edges,
					one per <a href="https://www.w3.org/TR/skos-reference/#mapping" target="_blank" rel="noopener">SKOS mapping relation</a>.
				</li>
				<li>
					<strong>Every mapping says where it came from.</strong> Each edge carries its own confidence, kind and source. Its basis says whether the
					authority is the standard's publisher, a curated review or a derivation, so a derived edge is never presented as fact.
				</li>
				<li>
					<strong>Hubs are peers.</strong> CEDS and CTDL don't outrank each other, and the graph never chains across them. Two elements correspond only
					when they map to the <em>same</em> card, so every answer names the hub it came through.
				</li>
			</ol>

			<v-table density="compact" class="mb-4 match-edge-table">
				<thead>
					<tr>
						<th>Match edge</th>
						<th>SKOS relation</th>
						<th>What it says</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="oneEdge in matchEdgeList" :key="oneEdge.name">
						<td><code>{{ oneEdge.name }}</code></td>
						<td><code>{{ oneEdge.skos }}</code></td>
						<td class="text-body-2">{{ oneEdge.text }}</td>
					</tr>
				</tbody>
			</v-table>

			<v-alert type="info" variant="tonal" density="compact">
				<strong>Why federate?</strong> Adding a standard means mapping it to a hub once, not to every other standard. With <em>n</em> standards that's
				<em>n</em> sets of mappings instead of <em>n²</em>. Each standard's publisher keeps control of its own model, and your application joins
				data from any two standards through one stable URI.
			</v-alert>
		</section>

		<!-- ═══════════════ Connect your development environment ═══════════════ -->
		<section class="mb-12" data-testid="developer-mcp-setup">
			<h2 class="text-h5 font-weight-bold mb-3">Add the MCP server to your development environment</h2>
			<p class="text-body-1 mb-3">
				The graph is served over the <a href="https://modelcontextprotocol.io" target="_blank" rel="noopener">Model Context Protocol</a>. Connect your coding agent
				and it can read the standards, meanings and mappings directly while it writes your code. Every client uses the same address:
			</p>
			<pre class="code-block mb-4">{{ MCP_SERVER_URL }}</pre>

			<v-row class="mb-2">
				<v-col v-for="oneSetup in devSetupList" :key="oneSetup.name" cols="12" md="4" class="d-flex">
					<v-card variant="outlined" class="flex-grow-1">
						<v-card-title class="text-subtitle-1 font-weight-bold">{{ oneSetup.name }}</v-card-title>
						<v-card-text>
							<pre class="code-block code-block--wrap mb-2">{{ oneSetup.command }}</pre>
							<p class="text-caption text-medium-emphasis mb-0">{{ oneSetup.after }}</p>
						</v-card-text>
					</v-card>
				</v-col>
			</v-row>

			<p class="text-body-2 text-medium-emphasis mb-2">
				For Cursor, Claude Desktop, VS Code or any other MCP client, add this to your project's <code>.mcp.json</code> (or the client's MCP settings):
			</p>
			<pre class="code-block mb-4">{{ mcpJsonExample }}</pre>

			<v-alert type="info" variant="tonal" density="compact" class="mb-5">
				The first connection opens an EDUcore sign-in page in your browser (OAuth). The server is read-only.
				No account yet? Email <a :href="`mailto:${SUPPORT_EMAIL_ADDRESS}?subject=EDUcore%20developer%20account%20request`">{{ SUPPORT_EMAIL_ADDRESS }}</a>.
			</v-alert>

			<h3 class="text-subtitle-1 font-weight-bold mb-2">What your agent can call</h3>
			<v-table density="compact" class="mb-5">
				<tbody>
					<tr v-for="oneFamily in toolFamilyList" :key="oneFamily.name">
						<td style="width: 200px;"><code>{{ oneFamily.name }}</code></td>
						<td class="text-body-2">{{ oneFamily.text }}</td>
					</tr>
				</tbody>
			</v-table>

			<h3 class="text-subtitle-1 font-weight-bold mb-2">Prompts to try while building</h3>
			<ul class="prompt-list text-body-2 mb-4">
				<li v-for="onePrompt in devPromptList" :key="onePrompt"><code>{{ onePrompt }}</code></li>
			</ul>

			<v-btn variant="outlined" color="primary" to="/explore/access-guide" prepend-icon="mdi-compass-outline">
				Full MCP Access Guide (Gemini, Claude, ChatGPT apps)
			</v-btn>
		</section>

		<!-- ═══════════════ Built on EDUcore ═══════════════ -->
		<section class="mb-12" data-testid="developer-built-on">
			<h2 class="text-h5 font-weight-bold mb-3">Built on EDUcore</h2>
			<p class="text-body-1 mb-4">
				Because the mappings and meanings are machine-readable and permanent, an agent connected to the MCP server can build an application straight from them.
				This is what we've built so far.
			</p>

			<v-card v-for="oneApp in builtAppList" :key="oneApp.name" variant="outlined" class="mb-4">
				<v-card-title class="d-flex align-center ga-2 text-subtitle-1 font-weight-bold">
					<v-icon :icon="oneApp.icon" color="primary" />
					{{ oneApp.name }}
				</v-card-title>
				<v-card-text>
					<p class="text-body-2 mb-3">{{ oneApp.summary }}</p>
					<ul class="built-points text-body-2 mb-4">
						<li v-for="onePoint in oneApp.pointList" :key="onePoint">{{ onePoint }}</li>
					</ul>
					<v-btn :href="oneApp.url" target="_blank" rel="noopener" variant="tonal" color="primary" size="small" prepend-icon="mdi-github">
						View the source <v-icon icon="mdi-open-in-new" size="14" class="ml-1" />
					</v-btn>
				</v-card-text>
			</v-card>

			<h3 class="text-subtitle-1 font-weight-bold mb-2">What you could build next</h3>
			<v-row dense>
				<v-col v-for="oneIdea in buildIdeaList" :key="oneIdea.text" cols="12" sm="6">
					<div class="d-flex align-start ga-2">
						<v-icon :icon="oneIdea.icon" color="primary" size="20" class="mt-1" />
						<span class="text-body-2">{{ oneIdea.text }}</span>
					</div>
				</v-col>
			</v-row>
		</section>

		<!-- ═══════════════ More in this section ═══════════════ -->
		<section data-testid="developer-more">
			<h2 class="text-h5 font-weight-bold mb-3">More developer resources</h2>
			<v-row>
				<v-col cols="12" md="4" class="d-flex">
					<v-card variant="outlined" to="/explore/meanings" class="flex-grow-1">
						<v-card-title class="text-subtitle-1 font-weight-bold">
							<v-icon icon="mdi-hexagon-multiple-outline" color="primary" class="mr-1" />Meanings
						</v-card-title>
						<v-card-text class="text-body-2">
							Browse the hub cards: each meaning, its permanent URI, and every element in every standard that expresses it.
						</v-card-text>
					</v-card>
				</v-col>
				<v-col cols="12" md="4" class="d-flex">
					<v-card variant="outlined" to="/explore/rosetta" class="flex-grow-1">
						<v-card-title class="text-subtitle-1 font-weight-bold">
							<v-icon icon="mdi-translate" color="primary" class="mr-1" />Rosetta
						</v-card-title>
						<v-card-text class="text-body-2">
							Map your own data fields: paste field names, a table, a JSON Schema or a JSON-LD context, and get a judged draft of the CEDS or CTDL meaning each expresses.
						</v-card-text>
					</v-card>
				</v-col>
				<v-col cols="12" md="4" class="d-flex">
					<v-card variant="outlined" to="/explore/standards/downloads" class="flex-grow-1">
						<v-card-title class="text-subtitle-1 font-weight-bold">
							<v-icon icon="mdi-download-outline" color="primary" class="mr-1" />Downloads
						</v-card-title>
						<v-card-text class="text-body-2">
							Each standard's source and its round-trip from the graph, plus the published SSSOM mapping sets and hub cards.
						</v-card-text>
					</v-card>
				</v-col>
			</v-row>
		</section>
	</v-container>
</template>

<style scoped>
.code-block {
	background: #1e293b;
	color: #f8fafc;
	padding: 16px 20px;
	border-radius: 8px;
	font-size: 0.82rem;
	line-height: 1.6;
	overflow-x: auto;
	white-space: pre;
	font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace;
}

/* a command in a narrow column wraps instead of scrolling */
.code-block--wrap {
	white-space: pre-wrap;
	word-break: break-all;
	padding: 10px 12px;
	font-size: 0.76rem;
}

.federated-steps,
.built-points,
.prompt-list {
	padding-left: 1.3em;
}

.federated-steps li,
.built-points li,
.prompt-list li {
	margin-bottom: 8px;
}

.match-edge-table td {
	vertical-align: top;
	padding-top: 6px;
	padding-bottom: 6px;
}
</style>
