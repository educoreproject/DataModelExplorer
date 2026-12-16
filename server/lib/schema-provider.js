#!/usr/bin/env node
'use strict';

// ============================================================================
// schema-provider.js — Live DME knowledge graph schema description.
//
// Returns a structured markdown schema by introspecting Neo4j on every call:
// queries db.labels(), db.relationshipTypes(), and db.schema.nodeTypeProperties().
// Labels are auto-grouped by naming-prefix into the standards inventory; a
// curated prose section explains cross-standard mapping edges, structural
// node categories, and example query patterns.
//
// Exported as a factory so the access point can supply neo4jDb at wire-up
// time:
//
//   const getSchemaDescription = require('./lib/schema-provider')({ neo4jDb });
//   getSchemaDescription((err, schemaText) => { ... });
//
// ============================================================================

const { pipeRunner, taskListPlus } =
	new (require('qtools-asynchronous-pipe-plus'))();
// W-D-17 (campaign P1, 2026-10-06): the live _source list is the DME's one declared query, shared with every dme_* verb
const { LIVE_SOURCE_LIST_CYPHER, OPTION_SET_EDGE_TYPE_LIST, HUB_LIST_CYPHER, HUB_DECOMPOSITION_SLOT_LIST, hubDecompositionEdgeTypeList } = require('../../cli/lib.d/data-model-explorer/lib/toolPayloadContract');
// ⟪EDUcoreDmeOntology finish, S3⟫ the ONE reader of the ontology kind word (the standard cards), shared with the dme_* verbs
const { STANDARD_CARD_LIST_CYPHER, ontologySourceListOf } = require('../../cli/lib.d/data-model-explorer/lib/ontologyScope');
// ⟪ctdlHub P7⟫ the hubs are read from the graph (every :HubDefinition), and the hub prose is generated from them: a graph
// may hold several (CEDS and CTDL), each a peer; an equivalence runs through ONE card, so never across hubs
// ⟪lane zbE, E2-3⟫ every matchBasis value the graph carries: the match edges' AND DECLARED_CORRESPONDENCE's (whose value is
// 'declared'); each is described by MATCH_BASIS_MEANING_BY_VALUE, and a value the registry does not know is refused by name
const LIVE_MATCH_BASIS_LIST_CYPHER = 'MATCH ()-[basisEdge:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH|DECLARED_CORRESPONDENCE]->() WHERE basisEdge.matchBasis IS NOT NULL RETURN DISTINCT basisEdge.matchBasis AS matchBasis ORDER BY matchBasis';
const MATCH_BASIS_MEANING_BY_VALUE = Object.freeze({
	derived: 'a judgment (a judge chose the relation and its confidence), never an established fact',
	standard: 'the source standard\'s own published mapping',
	declaredIdentity: 'the same IRI declared on both sides',
	declared: 'on DECLARED_CORRESPONDENCE only: a published statement carried verbatim from its source, never a mapping and never an \'authored mapping\'',
	// ⟪EDUcoreDmeOntology finish, S2⟫ the declared node identities (toolPayloadContract DECLARED_NODE_IDENTITY_MATCH_BASIS); without
	// this sentence getSchema refused on DEMO_currentAll_261206
	declaredNodeIdentity: 'on DECLARED_CORRESPONDENCE only: the source standard publishes its term AS the hub standard\'s own node (owl:sameAs), a declared identity carried from its source and never a judgment',
});

// ⟪lane zbE, E2-4⟫ each label's property names, from the nodes themselves. It replaces CALL db.schema.nodeTypeProperties(),
// which took 45-71 s on GOLD_EVAL_261021_ctdlHub (268k nodes) and so overran the golden handle's 30 s timeout: getSchema
// failed live (measured 2026-10-22). This scan took 13 s there and yields the identical label -> property SETS on all 194
// labels (measured; schema-provider-live-timing.test.js re-proves it). The one difference: names are ALPHABETICAL within a
// label line, where nodeTypeProperties gave its own internal order.
// The (label, propertyName) pairs are made DISTINCT before the sort, so the sort holds only the distinct pairs instead
// of one row per property of every node. The earlier form sorted every row and, on the 2 GB-heap demo container
// (GOLD_EVAL_261023_zeroBacklog, 294k nodes), hit dbms.memory.transaction.total.max (measured 2026-10-23). Output is
// byte-identical on that gold (md5 of the plain result, measured), 4 s against 10 s locally.
const LABEL_PROPERTY_NAME_LIST_CYPHER = `MATCH (n)
	UNWIND labels(n) AS label
	UNWIND keys(n) AS propertyName
	WITH DISTINCT label, propertyName
	WITH label, propertyName ORDER BY propertyName
	RETURN label, collect(propertyName) AS properties
	ORDER BY label`;

// ⟪lane zbE, E2-4⟫ the build identity a rendered schema text is cached under (per schema-provider instance, so a user
// graph, which gets its own instance per request, never reads the golden graph's text). A graph whose passport is absent
// or not singular is described afresh on every call: it has no identity to cache under.
const PASSPORT_IDENTITY_CYPHER = 'MATCH (p:GraphProvenance) RETURN p.graphName AS graphName, p.manifestRefId AS manifestRefId, p.builtAt AS builtAt, p.graphContractSha256 AS graphContractSha256 LIMIT 2';
const PASSPORT_IDENTITY_FIELD_LIST = Object.freeze(['graphName', 'manifestRefId', 'builtAt', 'graphContractSha256']);
const passportIdentityTextFor = (passportRecordList) => {
	if (passportRecordList.length !== 1) return '';
	const passportRecord = passportRecordList[0];
	if (PASSPORT_IDENTITY_FIELD_LIST.some((fieldName) => typeof passportRecord[fieldName] !== 'string' || passportRecord[fieldName] === '')) return '';
	return PASSPORT_IDENTITY_FIELD_LIST.map((fieldName) => passportRecord[fieldName]).join('|');
};

const LIVE_ROLE_LIST_CYPHER = 'MATCH (n:ForgedNode) WHERE n.role IS NOT NULL RETURN DISTINCT n.role AS role ORDER BY role';

// ⟪lane zbE, E2-1⟫ the marker for an edge type whose meaning the GRAPH defines: its line is the description on the
// graph's own SchemaView node (stableId schemaView:edgeType:<TYPE>), read at run time. REFERENCES was hand-described as
// 'intra-standard cross reference' while 227 REFERENCES edges of GOLD_EVAL_261021_ctdlHub cross _source (measured).
const MEANING_FROM_GRAPH_SCHEMA_VIEW = Object.freeze({ meaningSource: 'graphSchemaView' });
const schemaViewStableIdFor = (edgeType) => `schemaView:edgeType:${edgeType}`;
const SCHEMA_VIEW_DESCRIPTION_CYPHER = 'MATCH (schemaViewNode:SchemaView) WHERE schemaViewNode.stableId IN $stableIdList RETURN schemaViewNode.stableId AS stableId, schemaViewNode.description AS description';

// the structural edge types the guidance explains, each with what it means; the section lists those the live graph
// holds (an edge type the graph lacks is not described as if it existed)
const STRUCTURAL_EDGE_MEANING_BY_TYPE = {
	HAS_CLASS: 'a standard root owns a class',
	SUBCLASS_OF: 'class to parent class',
	HAS_PROPERTY: 'a class owns a property (CEDS, Ed-Fi; PESC from DmeSupport); in SIF the root owns each Question',
	HAS_OPTION_SET: 'a property owns its code list (CEDS, Ed-Fi, PESC); in SIF the Question\'s instance Field points at its Codeset (read SIF code lists through the instances), and the root owns each Codeset',
	HAS_VALUE: 'an option set owns its values',
	HAS_SUPPORT: 'from a standard root, or from a support node that owns other support nodes, to support/type scaffolding',
	REFERENCES: MEANING_FROM_GRAPH_SCHEMA_VIEW,
	REFERENCES_TYPE: 'a property refers to its type (Ed-Fi, PESC)',
	REFERENCES_OBJECT: 'SIF: a Field refers to the Object it holds',
	HAS_INSTANCE: 'SIF/PESC: an element stands for each of its occurrences',
	HAS_FIELD: 'SIF: an Object has a Field',
	HAS_CHILD: 'element contains element (SIF nesting, PESC occurrences)',
	// ⟪lane DES, 2026-10-12⟫ the CEDS LAYER edges (see "CEDS Layers" below); listed only when the graph holds them
	HAS_LAYER: 'a standard root to one of its LAYERS (a separately published companion: for CEDS the Ontology Guide V14 Appendix A and the U+FFFD text repairs)',
	HAS_PRIMARY_CONCEPT: 'CEDS class to its primary Conceptual Model concept (Ontology Guide V14, Table A-1)',
	HAS_SECONDARY_CONCEPT: 'CEDS class to its secondary Conceptual Model concept (Ontology Guide V14, Table A-1)',
	HAS_EVENT_DATE_CONCEPT: 'CEDS date property to the concepts Ontology Guide V14 Table A-2 lists for it (an Event date)',
	DECLARES_CONCEPT: 'the Ontology Guide layer root to a Conceptual Model concept',
	REPAIRS_TEXT_OF: 'a text repair to the CEDS node whose U+FFFD-damaged text it repairs (shown BESIDE the faithful text, never instead)',
	DECLARES_REPAIR: 'the text-repair layer root to one repair',
};

// ----------------------------------------------------------------------------
// Standards prefix mapping. Order matters for display.
//
// Each label is assigned to the FIRST group whose prefixes match it.
// Labels not matching any prefix fall into Infrastructure (if known) or Other.

const STANDARD_GROUPS = [
	{ name: 'CEDS', prefixes: ['CEDS', 'Ceds'] },
	{ name: 'SIF', prefixes: ['Sif'] },
	{ name: 'Ed-Fi', prefixes: ['Edfi'] },
	{ name: 'PESC', prefixes: ['Pesc'] },
	{ name: 'CTDL', prefixes: ['Ctdl'] },
	{ name: 'SEDM', prefixes: ['Sedm'] },
	{ name: 'JEDx', prefixes: ['Jedx'] },
	{ name: 'CIP', prefixes: ['Cip'] },
	{ name: 'EdMatrix', prefixes: ['EdMatrix', 'EdStandard'] },
	{
		name: 'UseCase Library',
		prefixes: ['UseCase', 'DataReference', 'DataCategory'],
	},
	// ⟪EDUcoreDmeOntology finish, S3⟫ so the ontology's labels leave "Other"; a graph without them shows no such group
	{ name: 'EDUcore DME ontology', prefixes: ['Educoredmeontology'] },
];

const INFRASTRUCTURE_LABELS = new Set([
	'ForgedNode',
	'GraphHistory',
	'GraphHistoryEvent',
	'GraphSource',
	'ExternalReference',
	'Organization',
	'SerializationFormat',
	'SpecLayer',
	// Wave-B in-graph self-documentation (educoreForge finishers): the build passport, the manifest
	// recipe + its blocks, per-standard definitions, the schema-term catalog, and the :GraphMeta
	// marker every legitimately source-less node carries. Infrastructure, not standards content.
	'GraphProvenance',
	'GraphMeta',
	'ManifestRecipe',
	'RecipeBlock',
	'StandardDefinition',
	'SchemaView',
]);

// Limit per-label property listing to keep schema response compact.
const MAX_PROPERTIES_DISPLAYED = 8;

// The four SKOS mapping relations a match edge can assert, one edge type each. The
// guidance prose and the live property listing both read this list.
const MATCH_RELATION_LIST = [
	{
		edgeType: 'EXACT_MATCH',
		skosPredicate: 'exactMatch',
		assertion: 'the element and the hub tuple mean the same thing',
	},
	{
		edgeType: 'CLOSE_MATCH',
		skosPredicate: 'closeMatch',
		assertion: 'near enough to stand in for each other in some contexts, but not interchangeable',
	},
	{
		edgeType: 'BROAD_MATCH',
		skosPredicate: 'broadMatch',
		assertion: 'the hub tuple is BROADER than the element',
	},
	{
		edgeType: 'NARROW_MATCH',
		skosPredicate: 'narrowMatch',
		assertion: 'the hub tuple is NARROWER than the element',
	},
];

const MATCH_EDGE_TYPE_ALTERNATION = MATCH_RELATION_LIST.map(
	(matchRelation) => matchRelation.edgeType,
).join('|');

// ----------------------------------------------------------------------------
// Group labels by detected standard prefix.

const groupLabels = (labels) => {
	const grouped = STANDARD_GROUPS.map((g) => ({ name: g.name, prefixes: g.prefixes, labels: [] }));
	const infrastructure = [];
	const other = [];

	labels.forEach((label) => {
		if (INFRASTRUCTURE_LABELS.has(label)) {
			infrastructure.push(label);
			return;
		}
		const matchIdx = STANDARD_GROUPS.findIndex((g) =>
			g.prefixes.some((p) => label === p || label.startsWith(p)),
		);
		if (matchIdx >= 0) {
			grouped[matchIdx].labels.push(label);
		} else {
			other.push(label);
		}
	});

	return {
		grouped: grouped.filter((g) => g.labels.length > 0),
		infrastructure,
		other,
	};
};

// ----------------------------------------------------------------------------
// Render the assembled schema as markdown.

const renderSchema = ({
	labels,
	relationshipTypes,
	propertiesByLabel,
	propertiesByRelationshipType,
	liveRoleList,
	liveSourceList,
	hubList,
	liveMatchBasisList,
	graphDefinedMeaningByEdgeType,
	ontologySourceList,
	ontologyRoleLabelRowList,
}) => {
	const { grouped, infrastructure, other } = groupLabels(labels);

	const formatLabelLine = (label) => {
		const props = propertiesByLabel[label] || [];
		if (props.length === 0) return `- **${label}**`;
		const shown = props.slice(0, MAX_PROPERTIES_DISPLAYED).join(', ');
		const more =
			props.length > MAX_PROPERTIES_DISPLAYED
				? `, ... (+${props.length - MAX_PROPERTIES_DISPLAYED} more)`
				: '';
		return `- **${label}** — ${shown}${more}`;
	};

	const lines = [];
	lines.push('# EDUcore Education Standards Knowledge Graph Schema');
	lines.push('');
	lines.push(
		`A forge property graph of education data standards on a universal contract: every node carries the :ForgedNode super-label plus a role and a _source. Cross-standard meaning is anchored on ${hubAnchorTextFor(hubList)}. Elements resolve to hub tuples (:HubReference cards, each carrying its hub's \`hubName\`) through four match edges, one per SKOS mapping relation (EXACT_MATCH, CLOSE_MATCH, BROAD_MATCH, NARROW_MATCH). Every match edge is a judgment carrying its own confidence and source, never an established fact; see Cross-Standard Relationships below. (SPECIFIED_MAPPING/IMPLIED_MAPPING are retired — zero such edges exist.) The exact standards inventory is whatever the live introspection below reports — it grows as new standards are forged in.`,
	);
	lines.push('');

	lines.push('## Standards Inventory');
	lines.push('');
	grouped.forEach((g) => {
		lines.push(`### ${g.name}`);
		lines.push('');
		g.labels.forEach((label) => lines.push(formatLabelLine(label)));
		lines.push('');
	});

	if (infrastructure.length > 0) {
		lines.push('### Infrastructure (cross-cutting)');
		lines.push('');
		infrastructure.forEach((label) => lines.push(formatLabelLine(label)));
		lines.push('');
	}

	if (other.length > 0) {
		lines.push('### Other');
		lines.push('');
		other.forEach((label) => lines.push(formatLabelLine(label)));
		lines.push('');
	}

	lines.push('## Relationship Types');
	lines.push('');
	relationshipTypes.forEach((rt) => lines.push(`- ${rt}`));
	lines.push('');

	// The match-edge property list is read from the live graph, never written from memory:
	// prose about edge properties went stale once (rerankScore/cosineScore/owner, none of
	// which a judged edge carries).
	const liveMatchRelationList = MATCH_RELATION_LIST.filter((matchRelation) =>
		relationshipTypes.includes(matchRelation.edgeType),
	);
	if (liveMatchRelationList.length > 0) {
		lines.push('## Match Edge Properties (live)');
		lines.push('');
		liveMatchRelationList.forEach((matchRelation) => {
			const edgePropertyList =
				propertiesByRelationshipType[matchRelation.edgeType] || [];
			lines.push(
				`- **${matchRelation.edgeType}** — ${edgePropertyList.slice().sort().join(', ')}`,
			);
		});
		lines.push('');
	}

	// example native labels: the first live label of each standard group, never a literal list; a bare group label (one
	// that IS a prefix of its own group, e.g. a label named for the standard alone) is no example of a native label.
	// ⟪lane R6⟫ was the literal /^(CEDS|Ceds)$/; neither DEV_p8AllWithCtdlHub nor GOLD_EVAL_261013_jevQuestionPerBridge
	// holds any bare prefix label (measured), so the sample is unchanged
	const sampleLabelList = grouped.map((labelGroup) => labelGroup.labels.find((labelName) => labelGroup.prefixes.indexOf(labelName) === -1) || labelGroup.labels[0]).filter(Boolean).slice(0, 4);
	const structuralEdgeLineList = Object.keys(STRUCTURAL_EDGE_MEANING_BY_TYPE)
		.filter((edgeType) => relationshipTypes.includes(edgeType))
		.map((edgeType) => `- **${edgeType}** — ${STRUCTURAL_EDGE_MEANING_BY_TYPE[edgeType] === MEANING_FROM_GRAPH_SCHEMA_VIEW ? graphDefinedMeaningByEdgeType[edgeType] : STRUCTURAL_EDGE_MEANING_BY_TYPE[edgeType]}`);
	lines.push(curatedGuidanceFor({ liveRoleList, liveSourceList, sampleLabelList, structuralEdgeLineList, hubList, liveMatchBasisList, relationshipTypes, ontologySourceList, ontologyRoleLabelRowList }));

	return lines.join('\n');
};

// ----------------------------------------------------------------------------
// ⟪ctdlHub P7⟫ the hub prose, generated from the graph's :HubDefinitions

// "1 hub: CEDS 14.0.0.0" / "2 hubs: CEDS 14.0.0.0, CTDL Release 20260327"
const hubAnchorTextFor = (hubList) => `${hubList.length} hub${hubList.length === 1 ? '' : 's'}: ${hubList.map((hubRow) => `${hubRow.hubName} ${hubRow.hubVersion}`).join(', ')}`;
// what each hub's cards are keyed by, in the hub's own words (HubDefinition.canonicalKeyName)
// a HubDefinition that names no canonicalKeyName is SAID so, never given a stand-in name
const hubCardIdentifierTextFor = (hubList) => hubList.map((hubRow) => `${hubRow.hubName}: ${hubRow.canonicalKeyName ? hubRow.canonicalKeyName : 'its HubDefinition names no canonicalKeyName'}`).join('; ');
// the slot edges each hub's cards decompose through, per hub: the declared slots this graph actually holds (a hub that mints
// no term tier has no HAS_<HUB>_TERM, and the text never names an edge the graph lacks)
const hubDecompositionTextFor = (hubList, relationshipTypes) => hubList.map((hubRow) => hubDecompositionEdgeTypeList(hubRow.hubName).filter((edgeType) => relationshipTypes.includes(edgeType)).join(', ')).join('; ');
// the passages that exist only when the graph holds what they describe
const termTierTextFor = (relationshipTypes) => (relationshipTypes.includes('HAS_TERM_REFERENCE')
	? `\n\nA hub may also mint a **term** tier: one HubReference per hub-native term (\`referenceTier\` 'term', keyed by \`termIri\`, no \`canonicalKey\`), decomposing to its term by its own slot edge (e.g. HAS_CTDL_TERM). Each property-tier card points at the term card of its own property by **HAS_TERM_REFERENCE** (card to card, not a decomposition), so every match landing anywhere on one term is one hop away: \`(term:HubReference {referenceTier: 'term'})<-[:HAS_TERM_REFERENCE]-(propertyCard)\`. The graph's SchemaView nodes document both edges.`
	: '');
const declaredCorrespondenceTextFor = (relationshipTypes) => (relationshipTypes.includes('DECLARED_CORRESPONDENCE')
	? `\n\n**DECLARED_CORRESPONDENCE** is NOT a match edge: it carries a published cross-IRI assertion verbatim (\`sourcePredicate\`: owl:equivalentClass, skos:relatedMatch, rdfs:subPropertyOf, …) from one standard's term to another's, the source's own words. Never read it as EXACT/CLOSE/BROAD/NARROW and never compose it with match edges. Its edge also carries forge stamps (\`mappingKind\` 'authored', \`mappingSource\`): they say who published the statement, not that it is a mapping. Call it a declared correspondence, a published statement; never a mapping and never an 'authored mapping'.`
	: '');

// ⟪use-case forge Phase 5, 2026-10-30⟫ the use-case standard's passage, present only when the graph holds use cases (its
// roles are live), so a graph without them is described exactly as before
const USE_CASE_PRESENCE_ROLE = 'DmeUseCase';
const useCaseTextFor = (liveRoleList) => (liveRoleList.includes(USE_CASE_PRESENCE_ROLE)
	? `

## Use Cases: the EDUcore use-case standard

The graph also holds a standard of **use cases** (\`_source\` UseCase; its StandardDefinition's \`standardKind\` is 'useCaseCorpus', every data standard's is 'dataStandard' or another kind its card names; format v0.11, Enhanced Cockburn). A use case is a vetted account of who does what, in which steps, with which data. It is NOT a data standard: its nodes are never data elements, never carry match edges and are never counted with a data standard. Its roles: DmeUseCase (label UcUseCase; \`stableId\` is the corpus id such as 'uc:ler-issuance', \`shortName\` the short title, \`name\` the long one), DmeUserStory, DmeActor, DmeCondition, DmeEvent, DmeValueDriver, DmeSubject, DmeResource, and the two reference roles DmeExternalReference and DmeDataReference (both label UcDataReference). Stories, actors and conditions are SHARED: one node, reached from every case that uses it.

- **Steps**: \`(case:UcUseCase)-[step:HAS_STEP]->(story:UcUserStory)\`; the edge carries \`codedNotation\` ('7', '7a'), \`position\` (its integer part) and \`kind\` (main, exception, extension). Read a case in order: \`ORDER BY step.position, step.codedNotation\`. The story's actor is \`(story)-[:PERFORMED_BY]->(:UcActor)\`. dme_explore with the case id (\`name\` 'uc:ler-issuance') shows a case's edges, each step's in \`edgeProperties\`.
- **Citations**: a story, subject or case cites data by CONSUMES, PRODUCES, REQUIRES, COMPRISES or GOVERNS to a UcDataReference. An external reference (DmeExternalReference) carries \`citedStandard\` and \`citedIdentifier\` as the author wrote them and, when the cited element is in the graph, ONE **DECLARED_CORRESPONDENCE** edge (\`sourcePredicate\` 'edc:cites', \`declaredBy\` 'UseCase') to the cited standard's OWN node: a CEDS class, property or option value. That edge is the author's citation, not a mapping. To reach the other standards, continue from the cited CEDS node through the hub: \`(hub:HubReference)-[:HAS_CEDS_DOMAIN|HAS_CEDS_PROPERTY|HAS_CEDS_VALUE]->(cited)\`, then \`(element)-[m:EXACT_MATCH|CLOSE_MATCH|BROAD_MATCH|NARROW_MATCH]->(hub)\`, reporting each mapping as a judgment, as everywhere.
- **Walking a case to its citations**: use only \`HAS_SUBJECT|HAS_STEP|HAS_CONSTITUENT|COMPRISES|CONSUMES|PRODUCES|REQUIRES|GOVERNS\`, 1 to 3 hops. The cross-case edges (SIBLING, INVOKES, INCLUDES, DUPLICATE, PARENT, CHILD) relate cases to cases; leave them out of a citation walk or every path is multiplied.
- **The gap record**: a DmeDataReference with \`referenceKind\` 'orphan' (reached by REQUIRES_ORPHAN) is a CONFIRMED standards gap: data the case needs that no standard defines. A reference with \`resolutionAnchor\` 'graph' and no DECLARED_CORRESPONDENCE is an unresolved citation; one with \`resolutionAnchor\` 'document' (W3C-VC, W3C-DID) cites a whole standard that lives in a document, not in the graph. The gap list: \`MATCH (r:UcDataReference) WHERE r.referenceKind = 'orphan' OR (r.resolutionAnchor = 'graph' AND NOT (r)-[:DECLARED_CORRESPONDENCE]->()) RETURN r.referenceKind, r.citedStandard, r.citedIdentifier, r.name\`.`
	: '');

// ⟪EDUcoreDmeOntology finish, S3, plan item 3⟫ THE EDUCORE DME ONTOLOGY — present only when a live standard card says 'ontology'
// (ontologyScope), so a graph without one is described exactly as before. Its roles and labels are read live; no figure.
const ONTOLOGY_GENERIC_LABEL_LIST = Object.freeze(['ForgedNode', 'StandardBase']);
const ONTOLOGY_ROLE_LABEL_CYPHER = `MATCH (n:ForgedNode) WHERE n._source IN $ontologySourceList
	UNWIND [labelName IN labels(n) WHERE NOT labelName IN $genericLabelList AND labelName <> n.role] AS ownLabel
	WITH n.role AS role, ownLabel ORDER BY ownLabel
	RETURN role, collect(DISTINCT ownLabel) AS labelList ORDER BY role`;
const ontologyStandardTextFor = ({ ontologySourceList, ontologyRoleLabelRowList }) => {
	if (!ontologySourceList.length) return '';
	const ontologySourceText = ontologySourceList.join(', ');
	const exampleSource = ontologySourceList[0];
	const roleLabelText = ontologyRoleLabelRowList.map((roleRow) => `${roleRow.role} (${roleRow.labelList.join(', ')})`).join('; ');
	return `

## The EDUcore DME ontology

\`_source\` ${ontologySourceText} is EDUcore's own ontology: the written definition of this graph's model, its terms and its rules (its StandardDefinition's \`standardKind\` is 'ontology'). It is loaded the way a standard is loaded, so its terms carry the usual roles, but it is not education data. Never report its nodes as data elements; it carries no match edges, it is left out of the mapped and unmapped figures, and dme_search leaves it out unless the search names it (a search that names it also reads each term's definition text). Use it to answer what a word of the model means and what rules hold.

- **Roles and labels** (live): ${roleLabelText}. The shape nodes are those labelled …NodeShape and …PropertyShape. A shape that carries \`statesRule\` is a rule: a statement that every node or edge of some kind must satisfy. The other shapes are its parts. A rule's plain sentence is in \`shapeMessage\`, on the rule or on a part of it; some rules carry none, and none may be composed. \`proof\` records a check made on a reference graph, not necessarily this one ('data': the rule held by query on that whole graph; 'sample': the shape was also run on a sample of it; 'unproven': nothing yet exists to check it on), so quote its figures as that graph's. \`statesRule\` points into a design document that is not in the graph. A rule names what it governs by a REFERENCES edge whose \`locator\` ends in targetClass (a class) or targetSubjectsOf (everything that has a property).
- **Identity**: a term's \`stableId\` is its CURIE (e.g. edc:Judgment) and \`termIri\` its full IRI (e.g. https://w3id.org/EDUcore/Judgment). Its definition is \`description\`; \`comment\` adds notes. Quote a definition as written and name the term.
- **Edges**: SUBCLASS_OF (class to parent class), SUBPROPERTY_OF (property to parent property) and REFERENCES, whose \`locator\` is the full IRI of the RDF predicate the edge stands for (rdfs:domain, rdfs:range, sh:targetClass, sh:path, sh:class and others).
- **A term's definition**:
\`\`\`cypher
MATCH (term:ForgedNode {_source: '${exampleSource}', stableId: 'edc:Judgment'})
RETURN term.stableId, term.termIri, term.description, term.comment
\`\`\`
- **The rules that target a class**:
\`\`\`cypher
MATCH (rule:ForgedNode {_source: '${exampleSource}'})-[ref:REFERENCES {locator: 'http://www.w3.org/ns/shacl#targetClass'}]->(term:ForgedNode {stableId: 'edc:Assertion'})
OPTIONAL MATCH (rule)-[:REFERENCES]->(part:ForgedNode) WHERE part.shapeMessage IS NOT NULL
RETURN rule.stableId, rule.shapeMessage, collect(part.shapeMessage) AS partSentenceList, rule.proof
\`\`\`
- **Addresses**: a term's own IRI (\`termIri\`) opens in a browser and answers RDF tools. When you give a term's address, quote \`termIri\` as the tools give it; never build one from the CURIE.`;
};

// ⟪EDUcoreDmeOntology finish, S2 (b)⟫ READING THIS GRAPH — always present, right after the use-case passage. Sections 1, 3 and 4
// of educoreOntology-v0.4/agentsGuide.md (where to start, what may be trusted, how to walk), with no figure: a count belongs
// to one build and is read live. Every example that reads match edges reads all four, returns mappingConfidence and filters
// by hubName (this file's test holds every cypher block to that).
const READING_THIS_GRAPH_TEXT = `

## Reading this graph

EDUcore keeps a model of its own graph. Read this before you report a mapping count or an equivalence.

**The idea.** A hub standard supplies shared ideas, each called a meaning (a \`HubReference\` node). A judge looks at one element of a standard and one meaning and decides how they relate. That recorded decision is a judgment; a match edge reports one.

**Where to start.** The graph stores questions with the query that answers each, and a caveat saying what the answer must not be taken to mean. Read them first:
\`\`\`cypher
MATCH (c:UsagePattern) RETURN c.patternName, c.question, c.cypher, c.caveat
\`\`\`
Its own dictionary describes every node label, edge type, role and claim-edge property in plain words:
\`\`\`cypher
MATCH (v:SchemaView) WHERE v.kind IN ['nodeLabel', 'edgeType', 'dmeRole', 'matchEdgeProperty']
RETURN v.kind, v.name, v.description ORDER BY v.kind, v.name
\`\`\`
A node's name is \`name\`, its text \`description\` (CEDS elements also carry \`definition\`), EDUcore's key for it \`stableId\`, its role \`role\`.

**What may be trusted.**
- **Read who said it.** A claim is an edge that carries its own evidence, because the same relation is worth much or little depending on who made it. A judged claim names its judge (\`judgeIdentity\`), a declared one its declaring standard (\`declaredBy\`). Read \`mappingKind\` and \`mappingSource\` before using any claim; its confidence is \`mappingConfidence\`, its reason \`mappingRationale\`, its own address \`assertionId\`. Ask the graph which \`mappingKind\` values it holds before you say a person reviewed any mapping.
- **A DECLARED_CORRESPONDENCE is one of three things.** It joins an element to an element. Someone stated it and no judge weighed it. Read \`sourcePredicate\`. \`edc:cites\` is a use case pointing at an element and claims no shared meaning; \`edc:revisedAs\` links an element of one edition of a standard to the element it became in a later edition, and is EDUcore's own statement; anything else is a relation the standard's own publisher declared, quoted as written.
- **Count judgments, not edges.** Some standards declare a thing once and use it in many places. The judge decided once, about the declaration, and the build copies that decision onto every use. One judgment is then many edges. Where a standard carries its mappings on instances (SIF, PESC), one judgment on the declaration is copied onto every instance's edge, and each copy names the judged declaration in \`judgedSubjectStableId\`. A judgment is one judged subject and one meaning:
\`\`\`cypher
MATCH (s:ForgedNode)-[e:${MATCH_EDGE_TYPE_ALTERNATION}]->(m:HubReference {hubName: $hubName})
WITH m, coalesce(e.judgedSubjectStableId, s.stableId) AS judged, collect(DISTINCT type(e)) AS relationList, max(e.mappingConfidence) AS mappingConfidence
RETURN count(*) AS judgmentCount, sum(CASE WHEN size(relationList) > 1 THEN 1 ELSE 0 END) AS judgmentsCarryingTwoRelations, avg(mappingConfidence) AS meanConfidence
\`\`\`
A judgment holds one relation. One that carries two is a known defect of the build: report it, never choose one.
- **Only exact composes, and over judgments.** No edge says that an element of one standard equals an element of another; that is worked out from two judgments that land on one meaning. Two elements of different standards each judged EXACT_MATCH to one meaning support a DERIVED equivalence: say that it is derived, and from which two judgments. No other pair of relations composes.
\`\`\`cypher
MATCH (s:ForgedNode)-[e:${MATCH_EDGE_TYPE_ALTERNATION}]->(m:HubReference {hubName: $hubName})
WHERE type(e) = 'EXACT_MATCH'
WITH m, e.subjectSource AS standard, coalesce(e.judgedSubjectStableId, s.stableId) AS judged, min(e.mappingConfidence) AS mappingConfidence
WITH m, collect([standard, judged, mappingConfidence]) AS judgmentList WHERE size(judgmentList) > 1
UNWIND range(0, size(judgmentList) - 2) AS i UNWIND range(i + 1, size(judgmentList) - 1) AS j
WITH m, judgmentList[i] AS a, judgmentList[j] AS b WHERE a[0] <> b[0]
RETURN m.name AS meaning, a AS firstJudgment, b AS secondJudgment
\`\`\`
- **Direction.** The subject is the element, the object the meaning: NARROW_MATCH says the meaning is narrower than the element.

**How to walk it.** A standard is not one tree: some of its option sets and shared types are reached only from the properties that use them. A standard's structural edges sort under a few relations that say only how to get from here to there, never what anything means: contains (HAS_CLASS, HAS_PROPERTY, HAS_VALUE; HAS_FIELD at any depth), occurs as (HAS_INSTANCE), specializes (SUBCLASS_OF, SUBPROPERTY_OF), has type (REFERENCES_TYPE, HAS_OPTION_SET), refers to, broader concept, related to. The sorting is not yet authoritative: read an edge type's SchemaView entry before relying on it. A walk down by contains misses option sets and shared types reached only by has type; to list a standard's elements, match its \`_source\` and role. One edge name can mean different things in different standards: HAS_PROPERTY is ownership in Ed-Fi, while in CTDL one property sits under many classes.`;

// ----------------------------------------------------------------------------
// Curated prose appendix — describes the cross-cutting structure and gives
// canonical query patterns. Hand-edited; survives forge additions.

const curatedGuidanceFor = ({ liveRoleList, liveSourceList, sampleLabelList, structuralEdgeLineList, hubList, liveMatchBasisList, relationshipTypes, ontologySourceList, ontologyRoleLabelRowList }) => `## The Universal Forge Contract

Every node in the graph carries a uniform contract:

- **Super-label** \`:ForgedNode\` on every node.
- **\`role\` property** — one of ${liveRoleList.join(', ')} (live: MATCH (n:ForgedNode) RETURN DISTINCT n.role). The role tells you what a node IS, independent of which standard it came from.
- **\`_source\` property** — the standard the node belongs to; the live values are ${liveSourceList.join(', ')}. The inventory grows as standards are forged in; never assume a fixed list (dme_list_standards reads it).
- **Native labels are retained** — a node may also carry its standard-specific label (${sampleLabelList.join(', ')}, …) alongside :ForgedNode. Prefer matching on \`:ForgedNode\` + \`role\` + \`_source\` for portable queries.
- **Key properties:** \`_id\`, \`_source\`, \`name\`, \`description\`, \`path\`, \`parentId\`, \`stableId\`, \`role\`. A DmeOptionValue's value text lives in \`name\`.

## Cross-Standard Relationships

Cross-standard meaning is anchored on ${hubAnchorTextFor(hubList)} (each a :HubDefinition). A source element connects to a **HubReference** — one hub's canonical *tuple* (domain + property + range [+ value]), keyed by \`canonicalKey\` (${hubCardIdentifierTextFor(hubList)}) and carrying its hub's \`hubName\` — by one of four match edges, one per SKOS mapping relation. The edge type and its \`predicate\` property name the relation:

${MATCH_RELATION_LIST.map(
	(matchRelation) =>
		`- **${matchRelation.edgeType}** (\`predicate\` '${matchRelation.skosPredicate}') — ${matchRelation.assertion}.`,
).join('\n')}

### Every match edge is a judgment

No match edge is a fact. Each records a decision in three fields — read them, never assume them:

- **\`mappingKind\`** — how the mapping came to exist: \`inferred\` (a judge chose it — today an LLM judge choosing among hub candidates retrieved for the element) or \`authored\` (a document named it: a published crosswalk or the standard's own specification).
- **\`mappingSource\`** — who decided: \`bridge-<judgeName>\` for a judged edge, naming the actual judge (e.g. \`bridge-jev\`), \`crosswalk-<name>\` or \`standard-<name>\` for an authored one. **\`bridge-debug\`** means a DEBUG judge produced the edge mechanically: a placeholder that says nothing about meaning — never present it as a mapping.
- **\`matchBasis\`** — WHERE THE AUTHORITY LIES, and the one field that says it (live values: ${liveMatchBasisList.length ? liveMatchBasisList.join(', ') : 'none recorded in this graph'})${liveMatchBasisList.length ? `: ${liveMatchBasisList.map((matchBasisValue) => `\`${matchBasisValue}\` — ${MATCH_BASIS_MEANING_BY_VALUE[matchBasisValue]}`).join('; ')}` : ''}. The edge TYPE never carries authority: an EXACT_MATCH may be derived, a CLOSE_MATCH may be published. Filter on \`matchBasis\`, not on the relation.
- **\`mappingConfidence\`** — on judged edges only, the judge's confidence, 0–1. Current builds use three bands: 0.9 strong, 0.7 moderate, 0.5 weak but real; a debug judge's edges carry 0. Authored edges carry none. (Graphs built before these three fields carry the number only as \`confidence\`.)

**Relation and confidence are independent axes.** The relation says WHAT correspondence is asserted; the confidence says HOW SURE the judge is of it. An EXACT_MATCH at 0.5 is a weakly held claim of sameness; a NARROW_MATCH at 0.9 is a firmly held claim that the hub tuple is narrower. Never read EXACT_MATCH as "more certain", a high confidence as "more exact", or a mapping as authoritative unless its \`matchBasis\` is \`standard\` or \`declaredIdentity\` (on a graph that predates matchBasis: unless its \`mappingKind\` is \`authored\`). Present every mapping with its relation, confidence and source. The full live property list is in Match Edge Properties above.

### Reading two elements through one hub

Two source elements that resolve to the SAME HubReference are related through that card's hub, and the relation between them is only as good as both hops. When BOTH hops are EXACT_MATCH the pair is an equivalence composed from two judgments; report both hops' relation and confidence and never combine them into one number. A pair with a CLOSE_MATCH hop is a candidate, weaker still. BROAD_MATCH and NARROW_MATCH never compose to equivalence: two elements can both be narrower than one broad hub tuple without being the same thing.

**Hubs are peers and never chain.** Two elements are equivalent through a hub only when both reach the SAME card; a card of one hub never leads to a card of another. Name the hub of every mapping you report (\`hub.hubName\`), filter every query by it, and when an element reaches cards of two hubs, report the two hubs separately, never as one list.

A HubReference decomposes to its own hub's leaves via HAS_<HUB>_DOMAIN, HAS_<HUB>_PROPERTY, HAS_<HUB>_RANGE, HAS_<HUB>_VALUE, HAS_<HUB>_QUALIFIER (in this graph: ${hubDecompositionTextFor(hubList, relationshipTypes)}) — so a match reads back as an ordinary property/value target of that hub's standard.${termTierTextFor(relationshipTypes)}${declaredCorrespondenceTextFor(relationshipTypes)}

Match edges originate from source-standard elements (DmeProperty; in SIF and PESC, the DmeInstance nodes described below; DmeOptionSet/DmeOptionValue where a build judges codesets) and point at a :HubReference. (Legacy SPECIFIED_MAPPING/IMPLIED_MAPPING edges, which pointed directly at hub leaf nodes, are retired in the equivalence graph.)

## Node Structural Categories (by role)

- **DmeStandardRoot** — the per-standard root node. Props: _source, name, standardName, description, version, sourceUrl, stableId. Owns classes via HAS_CLASS (in SIF also its Questions via HAS_PROPERTY and its Codesets via HAS_OPTION_SET) and its scaffolding via HAS_SUPPORT; HAS_SUPPORT edges start only at a standard root.
- **DmeClass** — structural hubs. In most standards they own properties (HAS_PROPERTY) and sit under parents (SUBCLASS_OF); SIF objects own Fields by HAS_FIELD and have no HAS_PROPERTY. The standard's StandardDefinition card (standardUsageTips) says what its classes own.
- **DmeProperty** — the richest traversal targets. They carry match edges to :HubReference (directly, or on their HAS_INSTANCE instances) and may own option sets: HAS_OPTION_SET in CEDS, Ed-Fi and PESC; in SIF the code list hangs off the Question's Fields (its DmeInstance nodes) by HAS_OPTION_SET, and every SIF code set carries a name built from the elements that use it. No DmeProperty has HAS_SUPPORT.
- **DmeOptionSet** — connect to allowed values via HAS_VALUE; may carry cross-standard mappings to other option sets.
- **DmeOptionValue** — traversal-terminal. The value text is in \`name\`.
- **DmeSupport** — supplementary detail and scaffolding (HAS_SUPPORT targets, SIF Containers, PESC schema files and groups). Never a mapping unit.
- **DmeInstance** — one occurrence of a DmeProperty in a concrete context: a SIF Field inside an Object, a PESC element occurrence inside a document section. Reached from its declaration by HAS_INSTANCE; it carries that declaration's mapping edges and no vector of its own.

- **CEDS layer roles** — DmeLayerRoot, DmeConcept, DmeTextRepair. Nodes in these roles carry the label \`StandardLayer\` and \`_source\` CEDS but are NOT CEDS V14 content; see "CEDS Layers" below.

## Structural Edges

The structural edge types this graph holds (from db.relationshipTypes()), and what each means — not every standard uses every one:

${structuralEdgeLineList.join('\n')}

A SIF Question stands for one Field per object it appears in (HAS_INSTANCE); a PESC element declaration for one occurrence per place it appears in the document.

## Instance Nodes Carry the Mappings (SIF, PESC)

In SIF and PESC the element that search finds (a DmeProperty: the SIF Question, the PESC element declaration) carries **no** match edge. The bridges fan each verdict out onto the element's HAS_INSTANCE instances (DmeInstance nodes), so read its mappings THROUGH them and group them by where each instance sits: the owning SIF Object (\`(obj)-[:HAS_FIELD]->(inst)\`) or the PESC occurrence's \`sectionPath\`. Report one line per hub tuple with the groups that hold it — never one repeated line per instance. CEDS, Ed-Fi and the other standards have no instances; their mappings sit on the element itself.

## CEDS Layers: the Conceptual Model and the text repairs

CEDS publishes more than its V14 ontology, and this graph carries two of those publications as LAYERS beside it (block kind \`layer\`), never written onto a V14 node. Every layer node carries the label \`StandardLayer\` and \`_source\` CEDS; **exclude \`StandardLayer\` whenever you count or list CEDS itself** (\`AND NOT n:StandardLayer\`). Use the dme_structure tool first; it answers the concept questions without Cypher.

- **The Conceptual Model** (CEDS Ontology Guide V14, Appendix A; layerKey guide): every class's primary (and sometimes secondary) concept among Person, Organization, Resource, Membership, Asset, Event, Claim and Provenance (HAS_PRIMARY_CONCEPT, HAS_SECONDARY_CONCEPT), and the 204 date properties that record an Event (HAS_EVENT_DATE_CONCEPT).
- **Text repairs** (layerKey textRepair): some 950 CEDS terms carry U+FFFD replacement characters in the ontology itself (e.g. 'C\uFFFDTE D\'IVOIRE'). Where the CEDS IDS v14 reference data spells the same coded value correctly, a DmeTextRepair node rides BESIDE the CEDS node (REPAIRS_TEXT_OF) with faithfulText, repairedText and its source line. Show the repaired text beside the faithful one and say which is which; never silently replace the CEDS text.${useCaseTextFor(liveRoleList)}${READING_THIS_GRAPH_TEXT}${ontologyStandardTextFor({ ontologySourceList, ontologyRoleLabelRowList })}

## Conventions

- **Match on the contract**, not native labels: \`(:ForgedNode {role: 'DmeProperty', _source: $source})\`.
- **Searchable nodes carry a vector embedding** in the \`embedding\` property, indexed by one vector index on \`:ForgedNode(embedding)\` (COSINE, 1024-dim). Its name varies by build: discover it with \`SHOW VECTOR INDEXES\`. A build may add a second, on \`:DmeEmbedText(textEmbedding)\`.
- **Names and descriptions are also keyword-searchable**: one FULLTEXT (BM25) index on \`:ForgedNode\` over \`name\` and \`description\`, named \`<graphName>_fulltext\` (graphName is the passport's, shown by dme_describe_graph; query it with \`CALL db.index.fulltext.queryNodes(<name>, $text)\`). dme_search and dme_graph_retriever already fuse it with the vector index (hybrid search, the default); use it directly only for an exact-word lookup the tools do not cover.
- **Pattern and spelling search**: the DME's dme_grep tool matches a regular expression against names or descriptions, or ranks names by spelling similarity, inside a time limit it enforces. In your own read-only Cypher, of APOC ONLY these seven pure text functions may be called, each by its exact name: \`apoc.text.levenshteinSimilarity\`, \`apoc.text.levenshteinDistance\`, \`apoc.text.jaroWinklerDistance\` (a distance: 0 means identical), \`apoc.text.sorensenDiceSimilarity\`, \`apoc.text.fuzzyMatch\`, \`apoc.text.clean\`, \`apoc.text.compareCleaned\`; every other apoc function and procedure is refused. Cypher's regular-expression operator \`=~\` is refused in your own Cypher (a backtracking pattern is not stopped by the query timeout and can hold the graph); for any regex, use dme_grep, which runs it inside a time limit.
- **Use parameterized queries** (\`$param\` syntax) for any user-supplied filter values.

## Example Cypher Patterns

### List the root nodes of every standard
\`\`\`cypher
MATCH (r:DmeStandardRoot)
RETURN r._source AS source, r.standardName AS standardName, r.version AS version
ORDER BY source
\`\`\`

### Cross-standard equivalents of an element (via ONE hub card; $hubName is a hub of this graph)
\`\`\`cypher
MATCH (src:ForgedNode)-[m:${MATCH_EDGE_TYPE_ALTERNATION}]->(hub:HubReference {hubName: $hubName})
WHERE toLower(src.name) CONTAINS toLower($name)
MATCH (hub)<-[m2:${MATCH_EDGE_TYPE_ALTERNATION}]-(other:ForgedNode)
WHERE other <> src
RETURN src._source AS fromStandard, src.name AS fromElement,
       type(m) AS fromRelation, m.mappingConfidence AS fromConfidence, m.mappingSource AS fromMappingSource, m.matchBasis AS fromMatchBasis,
       hub.hubName AS hubName, hub.name AS hubConcept, hub.canonicalKey AS hubCardId,
       other._source AS otherStandard, other.name AS otherElement,
       type(m2) AS otherRelation, m2.mappingConfidence AS otherConfidence, m2.mappingSource AS otherMappingSource
\`\`\`

### Hub mappings of a SIF Question or PESC element (they live on its instances; one hub at a time)
\`\`\`cypher
MATCH (decl:ForgedNode {role: 'DmeProperty'})-[:HAS_INSTANCE]->(inst:ForgedNode)-[m:${MATCH_EDGE_TYPE_ALTERNATION}]->(hub:HubReference {hubName: $hubName})
WHERE toLower(decl.name) CONTAINS toLower($name)
OPTIONAL MATCH (obj:ForgedNode)-[:HAS_FIELD]->(inst)
RETURN decl._source AS standard, decl.name AS element,
       hub.hubName AS hubName, hub.name AS hubConcept, hub.canonicalKey AS hubCardId, type(m) AS relation,
       m.mappingConfidence AS mappingConfidence, m.mappingKind AS mappingKind, m.mappingSource AS mappingSource,
       collect(DISTINCT coalesce(obj.name, inst.sectionPath)) AS instanceGroups, count(inst) AS instanceCount
\`\`\`

### Codeset values for a property (directly, or — SIF — through its instance Fields)
\`\`\`cypher
MATCH (p:ForgedNode {role: 'DmeProperty'})
WHERE toLower(p.name) CONTAINS toLower($name)
OPTIONAL MATCH (p)-[:${OPTION_SET_EDGE_TYPE_LIST.join('|')}]->(os:ForgedNode {role: 'DmeOptionSet'})
OPTIONAL MATCH (p)-[:HAS_INSTANCE]->()-[:${OPTION_SET_EDGE_TYPE_LIST.join('|')}]->(ios:ForgedNode {role: 'DmeOptionSet'})
WITH p, coalesce(os, ios) AS optionSet
WHERE optionSet IS NOT NULL
MATCH (optionSet)-[:HAS_VALUE]->(v:ForgedNode {role: 'DmeOptionValue'})
RETURN p._source AS standard, coalesce(optionSet.name, optionSet.path) AS optionSet, v.name AS value, v.description AS description
\`\`\`

### Class hierarchy walk for a standard
(SIF: the root has no HAS_CLASS; walk \`(o:ForgedNode {role: 'DmeClass', _source: $source})-[:HAS_FIELD]->(f)\` instead.)
\`\`\`cypher
MATCH (root:DmeStandardRoot {_source: $source})-[:HAS_CLASS]->(c:ForgedNode {role: 'DmeClass'})
OPTIONAL MATCH (c)-[:HAS_PROPERTY]->(p:ForgedNode {role: 'DmeProperty'})
RETURN c.name AS class, collect(DISTINCT p.name) AS properties
\`\`\`

### Compare codesets across standards (one shared hub value card; both hops are judgments)
\`\`\`cypher
MATCH (os:ForgedNode {role: 'DmeOptionSet'})-[:HAS_VALUE]->(v:ForgedNode {role: 'DmeOptionValue'})
WHERE toLower(os.name) CONTAINS toLower($name)
MATCH (v)-[mNear:${MATCH_EDGE_TYPE_ALTERNATION}]->(hub:HubReference {hubName: $hubName})<-[mFar:${MATCH_EDGE_TYPE_ALTERNATION}]-(tv:ForgedNode {role: 'DmeOptionValue'})
WHERE tv._source <> v._source
RETURN os._source AS sourceStandard, os.name AS optionSet,
       v.name AS sourceValue, tv._source AS targetStandard, tv.name AS targetValue,
       hub.hubName AS hubName, hub.name AS hubValue,
       type(mNear) AS nearRelation, mNear.mappingConfidence AS nearConfidence,
       type(mFar) AS farRelation, mFar.mappingConfidence AS farConfidence,
       CASE WHEN type(mNear) = 'EXACT_MATCH' AND type(mFar) = 'EXACT_MATCH' THEN 'equivalentByTwoJudgments'
            WHEN type(mNear) IN ['EXACT_MATCH', 'CLOSE_MATCH'] AND type(mFar) IN ['EXACT_MATCH', 'CLOSE_MATCH'] THEN 'candidateEquivalent'
            ELSE 'relatedNotEquivalent' END AS equivalence
\`\`\`
`;

// ----------------------------------------------------------------------------
// Main: factory taking { neo4jDb }, returning callback-style schema fetcher.

const moduleFunction = ({ neo4jDb }) => {
	const schemaTextByPassportIdentity = {};
	return (callback) => {
	if (!neo4jDb) {
		callback('schema-provider: neo4jDb not available');
		return;
	}

	const taskList = new taskListPlus();

	// ⟪lane zbE, E2-4⟫ a graph already described under this passport identity is answered from the cache
	taskList.push((args, next) => {
		neo4jDb.runQuery(PASSPORT_IDENTITY_CYPHER, {}, (err, records) => {
			if (err) {
				next(`schema-provider: passport identity read failed: ${err}`, args);
				return;
			}
			const passportIdentityText = passportIdentityTextFor(records);
			if (passportIdentityText && schemaTextByPassportIdentity[passportIdentityText]) {
				next('skipRestOfPipe', { ...args, passportIdentityText, schemaText: schemaTextByPassportIdentity[passportIdentityText] });
				return;
			}
			next('', { ...args, passportIdentityText });
		});
	});

	taskList.push((args, next) => {
		neo4jDb.runQuery(
			'CALL db.labels() YIELD label RETURN label ORDER BY label',
			{},
			(err, records) => {
				if (err) {
					next(`schema-provider: db.labels() failed: ${err}`, args);
					return;
				}
				next('', { ...args, labels: records.map((r) => r.label) });
			},
		);
	});

	taskList.push((args, next) => {
		neo4jDb.runQuery(
			'CALL db.relationshipTypes() YIELD relationshipType RETURN relationshipType ORDER BY relationshipType',
			{},
			(err, records) => {
				if (err) {
					next(`schema-provider: db.relationshipTypes() failed: ${err}`, args);
					return;
				}
				next('', {
					...args,
					relationshipTypes: records.map((r) => r.relationshipType),
				});
			},
		);
	});

	taskList.push((args, next) => {
		neo4jDb.runQuery(
			LABEL_PROPERTY_NAME_LIST_CYPHER,
			{},
			(err, records) => {
				if (err) {
					next(
						`schema-provider: label property names failed: ${err}`,
						args,
					);
					return;
				}
				const propertiesByLabel = {};
				records.forEach((r) => {
					propertiesByLabel[r.label] = r.properties;
				});
				next('', { ...args, propertiesByLabel });
			},
		);
	});

	taskList.push((args, next) => {
		neo4jDb.runQuery(
			`CALL db.schema.relTypeProperties()
			   YIELD relType, propertyName
			 RETURN relType, collect(DISTINCT propertyName) AS properties`,
			{},
			(err, records) => {
				if (err) {
					next(
						`schema-provider: db.schema.relTypeProperties() failed: ${err}`,
						args,
					);
					return;
				}
				// relType arrives quoted, e.g. ":`EXACT_MATCH`"; a type with no properties
				// reports a null propertyName.
				const propertiesByRelationshipType = {};
				records.forEach((r) => {
					const relationshipTypeName = r.relType.replace(/^:`|`$/g, '');
					propertiesByRelationshipType[relationshipTypeName] =
						r.properties.filter((propertyName) => propertyName !== null);
				});
				next('', { ...args, propertiesByRelationshipType });
			},
		);
	});

	taskList.push((args, next) => {
		neo4jDb.runQuery(LIVE_ROLE_LIST_CYPHER, {}, (err, records) => {
			if (err) {
				next(`schema-provider: live role list failed: ${err}`, args);
				return;
			}
			next('', { ...args, liveRoleList: records.map((r) => r.role) });
		});
	});

	taskList.push((args, next) => {
		neo4jDb.runQuery(LIVE_SOURCE_LIST_CYPHER, {}, (err, records) => {
			if (err) {
				next(`schema-provider: live _source list failed: ${err}`, args);
				return;
			}
			next('', { ...args, liveSourceList: records.map((r) => r.source) });
		});
	});

	// ⟪S3⟫ the ontology standards (by their cards) and, when there are any, their roles and labels
	taskList.push((args, next) => {
		neo4jDb.runQuery(STANDARD_CARD_LIST_CYPHER, {}, (err, records) => {
			if (err) {
				next(`schema-provider: standard card list failed: ${err}`, args);
				return;
			}
			const ontologyRead = ontologySourceListOf(records);
			if (ontologyRead.refusalText) {
				next(`schema-provider: ${ontologyRead.refusalText}`, args);
				return;
			}
			if (!ontologyRead.ontologySourceList.length) {
				next('', { ...args, ontologySourceList: [], ontologyRoleLabelRowList: [] });
				return;
			}
			neo4jDb.runQuery(ONTOLOGY_ROLE_LABEL_CYPHER, { ontologySourceList: ontologyRead.ontologySourceList, genericLabelList: ONTOLOGY_GENERIC_LABEL_LIST }, (roleError, roleRecords) => {
				if (roleError) {
					next(`schema-provider: ontology role list failed: ${roleError}`, args);
					return;
				}
				next('', { ...args, ontologySourceList: ontologyRead.ontologySourceList, ontologyRoleLabelRowList: roleRecords.map((r) => ({ role: r.role, labelList: r.labelList })) });
			});
		});
	});

	// ⟪ctdlHub P7⟫ the hubs; a graph naming none cannot be described as anchored on anything, and says so by name
	taskList.push((args, next) => {
		neo4jDb.runQuery(HUB_LIST_CYPHER, {}, (err, records) => {
			if (err) {
				next(`schema-provider: hub list failed: ${err}`, args);
				return;
			}
			if (records.length === 0) {
				next('schema-provider: this graph holds no :HubDefinition node; the hub standard(s) cannot be named', args);
				return;
			}
			next('', { ...args, hubList: records.map((r) => ({ hubName: r.hubName, hubVersion: r.hubVersion, canonicalKeyName: r.canonicalKeyName })) });
		});
	});

	taskList.push((args, next) => {
		neo4jDb.runQuery(LIVE_MATCH_BASIS_LIST_CYPHER, {}, (err, records) => {
			if (err) {
				next(`schema-provider: live matchBasis list failed: ${err}`, args);
				return;
			}
			const liveMatchBasisList = records.map((r) => r.matchBasis);
			const undescribedMatchBasisList = liveMatchBasisList.filter((matchBasisValue) => !MATCH_BASIS_MEANING_BY_VALUE[matchBasisValue]);
			if (undescribedMatchBasisList.length) {
				next(`schema-provider: this graph carries matchBasis value(s) with no declared meaning (MATCH_BASIS_MEANING_BY_VALUE): ${undescribedMatchBasisList.join(', ')}`, args);
				return;
			}
			next('', { ...args, liveMatchBasisList });
		});
	});

	// ⟪lane zbE, E2-1⟫ the graph's own definition of each graph-defined edge type it holds; one it holds but does not
	// define is refused by name (describing it from memory is how the false REFERENCES line arose)
	taskList.push((args, next) => {
		const graphDefinedEdgeTypeList = Object.keys(STRUCTURAL_EDGE_MEANING_BY_TYPE).filter((edgeType) => STRUCTURAL_EDGE_MEANING_BY_TYPE[edgeType] === MEANING_FROM_GRAPH_SCHEMA_VIEW && args.relationshipTypes.includes(edgeType));
		if (graphDefinedEdgeTypeList.length === 0) {
			next('', { ...args, graphDefinedMeaningByEdgeType: {} });
			return;
		}
		neo4jDb.runQuery(SCHEMA_VIEW_DESCRIPTION_CYPHER, { stableIdList: graphDefinedEdgeTypeList.map(schemaViewStableIdFor) }, (err, records) => {
			if (err) {
				next(`schema-provider: SchemaView edge-type definitions failed: ${err}`, args);
				return;
			}
			const descriptionByStableId = {};
			records.forEach((r) => {
				descriptionByStableId[r.stableId] = r.description;
			});
			const undefinedStableIdList = graphDefinedEdgeTypeList.map(schemaViewStableIdFor).filter((stableId) => typeof descriptionByStableId[stableId] !== 'string' || descriptionByStableId[stableId].trim() === '');
			if (undefinedStableIdList.length > 0) {
				next(`schema-provider: this graph holds edge type(s) whose meaning only the graph defines, but has no SchemaView description for ${undefinedStableIdList.join(', ')}`, args);
				return;
			}
			const graphDefinedMeaningByEdgeType = {};
			graphDefinedEdgeTypeList.forEach((edgeType) => {
				graphDefinedMeaningByEdgeType[edgeType] = descriptionByStableId[schemaViewStableIdFor(edgeType)];
			});
			next('', { ...args, graphDefinedMeaningByEdgeType });
		});
	});

	pipeRunner(taskList.getList(), {}, (err, args) => {
		if (err === 'skipRestOfPipe') {
			callback('', args.schemaText);
			return;
		}
		if (err) {
			callback(err);
			return;
		}
		const schemaText = renderSchema(args);
		if (args.passportIdentityText) {
			schemaTextByPassportIdentity[args.passportIdentityText] = schemaText;
		}
		callback('', schemaText);
	});
	};
};

module.exports = moduleFunction;
module.exports.LABEL_PROPERTY_NAME_LIST_CYPHER = LABEL_PROPERTY_NAME_LIST_CYPHER;
