'use strict';

// hybridRetrieval.js — the search's two legs and their fusion (lane BM25, 2026-10-10; TQ: "No BM25/fulltext is a bug").
// dme_search and graphRetriever both rank nodes through here, so the two verbs can never disagree about what a search found.
//
//   keyword leg — BM25 over the graph's ONE fulltext index (graph-contract §10b, read from contract/graphContract.json:
//                 :ForgedNode over name and description). The query is LITERAL text: every Lucene operator character is
//                 escaped, so 'Person/BirthDate' or 'x:y' is searched for, never parsed. It asks for nodes holding EVERY
//                 word of the query (AND; the analyzer drops a stop word's clause, so 'Date of Birth' = date AND birth).
//                 MEASURED (DEVLOG-BM25, 55 questions): with OR, a paraphrase's common words filled the keyword leg with
//                 unrelated nodes and fusion pushed the right node down (RRF: paraphrase MRR 0.47 vector -> 0.32 fused);
//                 with AND the keyword leg is empty or exact for a paraphrase, and fusion equals vector there exactly,
//                 while exact-term hit@1 rises 25 -> 33 of 35. The leg is held to the nodes the vector leg can return (the
//                 declared searchedVectorSlotPropertyName is present), so the two legs rank one population.
//   vector leg  — cosine over the :ForgedNode(embedding) vector index the passport names (graphEmbeddingContract).
//   embedText leg ⟪EDUcoreDmeOntology finish, S3⟫ — cosine over the graph's :DmeEmbedText(textEmbedding) texts (a node's
//                 name, its description, its definition... each embedded on its own), returning the ForgedNode the text
//                 describes (EMBEDS_TEXT_OF), scored by its best text. Every filter (layer, sourceList, excluded standards)
//                 applies to that described node. Unfiltered it reads the text index with a window of
//                 EMBED_TEXT_WINDOW_FACTOR x the node window (the measurement is beside the constant); with a sourceList it
//                 scores every text of the named standards' nodes exactly, with no window, so a small standard (the
//                 ontology: 168 texts of 48,682) is never lost to a global top-k. Scores are the same unit either way:
//                 Neo4j's normalized cosine, (1 + cosine) / 2; the index's is read through its quantization (measured:
//                 within 8e-4 of the exact path's for the same node, test/embed-text-leg-live.test.js).
//   fusion      — reciprocal rank fusion: fusedScore = sum over the legs that found the node of 1 / (rrfConstant + rank),
//                 rank 1-based within that leg AFTER the standard filter. Ranks, not scores, are fused: a BM25 score is
//                 unbounded and query-relative, a cosine is bounded, and neither is a probability (DEVLOG-BM25: the
//                 incumbent's 0.4·bm25/max + 0.6·cos/max was measured against this on the benchmark).
// Every fused row carries its provenance: foundByLegList, and each leg's rank and raw score (null when that leg did not
// find it), so a reader can always say which leg found a node and how.
//
//   searchLegListFor(searchMode) -> leg list | null (pure)
//   escapeLuceneQueryText(queryText) -> text (pure)
//   keywordQueryTextFor(queryText) -> the Lucene query the keyword leg runs: each word escaped, joined with AND (pure)
//   fuseRankedLegs({ legRowListByName, rrfConstant }) -> fused rows (pure)
//   checkFulltextIndex({ session, verbName }, callback(err, { fulltextIndexName } | { refusal }))
//   checkEmbedTextIndex({ session, verbName }, callback(err, { embedTextIndexName } | { refusal }))
//       the embedText leg's check: everything the vector leg's check proves (passport, embedder), then exactly one VECTOR
//       index on the contract's textEmbedding slot (:DmeEmbedText(textEmbedding)), named <graph><slot suffix> and named by
//       the passport; anything else refuses by name (vectorIndexNotInPassport)
//   resolveSearchIndexes({ session, verbName, searchMode }, callback(err, { vectorIndexName?, fulltextIndexName?, embedTextIndexName? } | { refusal }))
//       the checks the mode's legs need, before anything is embedded: a vector leg needs graphEmbeddingContract (passport,
//       embedder, the passport-named vector index), a keyword leg needs checkFulltextIndex; a keyword-only mode still has
//       its passport read (passportReader's refusals), so no mode runs on a graph of another contract
//   runSearchLegs({ session, queryText, embedder, searchMode, legWindowSize, sourceList, excludedSourceList, vectorIndexName, fulltextIndexName }, callback(err, { legRowListByName }))
//       excludedSourceList (required, an array; S2 c): standards no leg returns, the caller's ontology scope. Written into the leg's
//       text as literals, so an empty list runs the exact KEYWORD_LEG_CYPHER / VECTOR_LEG_CYPHER text. The vector leg filters
//       after its top-k, as it does for sourceList: an excluded standard's nodes take window places and the leg returns fewer.
//   searchAndFuse(same specification, callback(err, { legRowListByName, fusedRowList, legHitCountByName }))
//
// Async style: callback(errString, result); neo4j-driver promises are met only in ./runCypherQuery.

const neo4j = require('neo4j-driver');
const { pipeRunner, taskListPlus } = new (require('qtools-asynchronous-pipe-plus'))();
const { runCypherQuery } = require('./runCypherQuery');
const { contract } = require('./graphContract');
const { refusalFor, SEARCH_MODE_LEG_LIST_BY_NAME, SEARCH_RRF_CONSTANT, EMBED_TEXT_WINDOW_FACTOR } = require('./toolPayloadContract');
const { checkGraphEmbeddingContract, VECTOR_INDEX_CYPHER } = require('./graphEmbeddingContract');
const { readPassport } = require('./passportReader');
// ⟪lane DES, 2026-10-12⟫ a LAYER node is out of search by declaration (design Q3), not merely by carrying no vector today
const { notLayerNodeText } = require('./layerScope');
const { andNotOntologyNodeTextFor } = require('./ontologyScope');

const FULLTEXT_INDEX_DECLARATION = contract.fulltextIndexDeclaration;
if (!FULLTEXT_INDEX_DECLARATION || !Array.isArray(FULLTEXT_INDEX_DECLARATION.propertyNameList)) {
	throw new Error('hybridRetrieval: contract/graphContract.json declares no fulltextIndexDeclaration (graph-contract §10b) — re-emit it from educoreForge');
}

// ⟪S3⟫ the embedText leg's index: the contract's textEmbedding vector slot (graph-contract vectorIndexSlotTable)
const EMBED_TEXT_SLOT_PROPERTY_NAME = 'textEmbedding';
const EMBED_TEXT_SLOT = (contract.vectorIndexSlotTable || {})[EMBED_TEXT_SLOT_PROPERTY_NAME];
if (!EMBED_TEXT_SLOT || !EMBED_TEXT_SLOT.label || !EMBED_TEXT_SLOT.indexNameSuffix) {
	throw new Error(`hybridRetrieval: contract/graphContract.json declares no vectorIndexSlotTable.${EMBED_TEXT_SLOT_PROPERTY_NAME} { label, indexNameSuffix } — re-emit it from educoreForge`);
}

// the row both legs return for a node: the fields the search has always shown, read the same way by both legs
const NODE_ROW_FIELD_TEXT = 'standard: node._source, id: node._id, stableId: node.stableId, role: node.role, labels: labels(node), name: node.name, description: node.description';

const KEYWORD_LEG_CYPHER = `
	CALL db.index.fulltext.queryNodes($fulltextIndexName, $luceneQueryText) YIELD node, score
	WITH node, score
	WHERE node[$searchedVectorSlotPropertyName] IS NOT NULL AND ${notLayerNodeText('node')} AND ($sourceList IS NULL OR node._source IN $sourceList)
	WITH node, score ORDER BY score DESC, node.stableId LIMIT $legWindowSize
	RETURN collect({ ${NODE_ROW_FIELD_TEXT}, legScore: score }) AS rowList`;
const VECTOR_LEG_CYPHER = `
	CALL db.index.vector.queryNodes($vectorIndexName, $legWindowSize, $embedding) YIELD node, score
	WITH node, score
	WHERE ${notLayerNodeText('node')} AND ($sourceList IS NULL OR node._source IN $sourceList)
	WITH node, score ORDER BY score DESC, node.stableId
	RETURN collect({ ${NODE_ROW_FIELD_TEXT}, legScore: score }) AS rowList`;
// the embedText leg: through the text index (no sourceList), or exactly over the named standards' nodes (a sourceList)
const EMBED_TEXT_LEG_INDEX_CYPHER = `
	CALL db.index.vector.queryNodes($embedTextIndexName, $textWindowSize, $embedding) YIELD node AS text, score
	MATCH (text)-[:EMBEDS_TEXT_OF]->(node:ForgedNode)
	WHERE ${notLayerNodeText('node')} AND ($sourceList IS NULL OR node._source IN $sourceList)
	WITH node, max(score) AS score ORDER BY score DESC, node.stableId LIMIT $legWindowSize
	RETURN collect({ ${NODE_ROW_FIELD_TEXT}, legScore: score }) AS rowList`;
const EMBED_TEXT_LEG_EXACT_CYPHER = `
	MATCH (node:ForgedNode)
	WHERE ${notLayerNodeText('node')} AND ($sourceList IS NULL OR node._source IN $sourceList)
	MATCH (text:DmeEmbedText)-[:EMBEDS_TEXT_OF]->(node)
	WITH node, max(vector.similarity.cosine(text.textEmbedding, $embedding)) AS score ORDER BY score DESC, node.stableId LIMIT $legWindowSize
	RETURN collect({ ${NODE_ROW_FIELD_TEXT}, legScore: score }) AS rowList`;
const FULLTEXT_INDEX_CYPHER = "SHOW INDEXES YIELD name, type, entityType, labelsOrTypes, properties, options WHERE type = 'FULLTEXT' RETURN name, entityType, labelsOrTypes, properties, options.indexConfig.`fulltext.analyzer` AS analyzer";

// the Lucene query syntax characters (classic QueryParser), each escaped with a backslash; && and || are covered by & and |
const LUCENE_SPECIAL_CHARACTER_PATTERN = /[+\-!(){}[\]^"~*?:\\/&|]/g;
const escapeLuceneQueryText = (queryText) => `${queryText}`.replace(LUCENE_SPECIAL_CHARACTER_PATTERN, (specialCharacter) => `\\${specialCharacter}`);
// a word spelled AND / OR / NOT would be read as an operator; lower-cased it is the word itself (the analyzer lower-cases
// every word anyway, and those three are stop words, so its clause drops like any other stop word's)
const LUCENE_OPERATOR_WORD_PATTERN = /^(AND|OR|NOT)$/;
const keywordQueryTextFor = (queryText) =>
	`${queryText}`
		.split(/\s+/)
		.filter((oneWord) => oneWord !== '')
		.map((oneWord) => (LUCENE_OPERATOR_WORD_PATTERN.test(oneWord) ? oneWord.toLowerCase() : escapeLuceneQueryText(oneWord)))
		.join(' AND ');

const searchLegListFor = (searchMode) => (Object.prototype.hasOwnProperty.call(SEARCH_MODE_LEG_LIST_BY_NAME, searchMode) ? SEARCH_MODE_LEG_LIST_BY_NAME[searchMode] : null);

const plainNumberOf = (candidate) => (candidate && typeof candidate.toNumber === 'function' ? candidate.toNumber() : candidate);

// fuseRankedLegs — each leg's rows arrive best first; a node is identified by stableId (unique on :ForgedNode). Ties in
// fusedScore go to the better single-leg rank, then to stableId, so the order is total and repeatable. Every row carries
// keywordRank/keywordScore and vectorRank/vectorScore (null when that leg did not run or did not find it), as it always has;
// a further leg's <leg>Rank/<leg>Score appear only when that leg ran, so a search that runs only the first two answers in
// exactly the bytes it did before the embedText leg existed.
const ALWAYS_REPORTED_LEG_NAME_LIST = Object.freeze(['keyword', 'vector']);
const fuseRankedLegs = ({ legRowListByName, rrfConstant }) => {
	if (!Number.isFinite(rrfConstant) || rrfConstant < 0) {
		throw new Error(`hybridRetrieval.fuseRankedLegs: rrfConstant must be a non-negative number; got ${rrfConstant}`);
	}
	const fusedRowByStableId = {};
	const reportedLegNameList = [...ALWAYS_REPORTED_LEG_NAME_LIST, ...Object.keys(legRowListByName).filter((legName) => !ALWAYS_REPORTED_LEG_NAME_LIST.includes(legName))];
	const emptyLegFieldMap = reportedLegNameList.reduce((soFar, legName) => ({ ...soFar, [`${legName}Rank`]: null, [`${legName}Score`]: null }), {});
	Object.keys(legRowListByName).forEach((legName) => {
		legRowListByName[legName].forEach((legRow, rowIndex) => {
			const legRank = rowIndex + 1;
			const { legScore, ...nodeFields } = legRow;
			const fusedRow = fusedRowByStableId[legRow.stableId] || (fusedRowByStableId[legRow.stableId] = { ...nodeFields, fusedScore: 0, foundByLegList: [], ...emptyLegFieldMap });
			fusedRow.fusedScore += 1 / (rrfConstant + legRank);
			fusedRow.foundByLegList.push(legName);
			fusedRow[`${legName}Rank`] = legRank;
			fusedRow[`${legName}Score`] = plainNumberOf(legScore);
		});
	});
	const bestLegRankOf = (fusedRow) => Math.min(...reportedLegNameList.map((legName) => fusedRow[`${legName}Rank`]).filter((oneRank) => oneRank !== null));
	return Object.values(fusedRowByStableId)
		.map((fusedRow) => ({ ...fusedRow, foundByLegList: fusedRow.foundByLegList.slice().sort() }))
		.sort((rowA, rowB) => rowB.fusedScore - rowA.fusedScore || bestLegRankOf(rowA) - bestLegRankOf(rowB) || (rowA.stableId < rowB.stableId ? -1 : rowA.stableId > rowB.stableId ? 1 : 0));
};

// checkFulltextIndex — the graph's FULLTEXT indexes against the contract's declaration: exactly one, on the declared label,
// over the declared properties, with the declared analyzer. Anything else refuses by name (fulltextIndexAbsent): a graph
// built before lane BM25 has none, and a keyword search on it must say so, not answer with vector rows.
const declaredIndexText = `:${FULLTEXT_INDEX_DECLARATION.label}(${FULLTEXT_INDEX_DECLARATION.propertyNameList.join(', ')}) analyzer ${FULLTEXT_INDEX_DECLARATION.analyzer}`;
const checkFulltextIndex = ({ session, verbName }, callback) => {
	runCypherQuery(session, FULLTEXT_INDEX_CYPHER, {}, (indexError, indexResult) => {
		if (indexError) {
			callback(`listing the graph's fulltext indexes failed: ${indexError}`);
			return;
		}
		const indexRowList = indexResult.records.map((oneRecord) => ({ name: oneRecord.get('name'), indexText: `:${(oneRecord.get('labelsOrTypes') || []).join(':')}(${(oneRecord.get('properties') || []).join(', ')}) analyzer ${oneRecord.get('analyzer')}` }));
		const declaredRowList = indexRowList.filter((oneRow) => oneRow.indexText === declaredIndexText && oneRow.name.endsWith(FULLTEXT_INDEX_DECLARATION.indexNameSuffix));
		if (indexRowList.length !== 1 || declaredRowList.length !== 1) {
			callback('', { refusal: refusalFor(verbName, 'fulltextIndexAbsent', `this graph does not carry exactly one fulltext index ${declaredIndexText} named <graph>${FULLTEXT_INDEX_DECLARATION.indexNameSuffix} (graph-contract §10b; found: ${indexRowList.map((oneRow) => `${oneRow.name} ${oneRow.indexText}`).join('; ') || 'none'}) — the keyword (BM25) leg cannot run on it; searchMode 'vector' can`, Object.keys(SEARCH_MODE_LEG_LIST_BY_NAME)) });
			return;
		}
		callback('', { fulltextIndexName: declaredRowList[0].name });
	});
};

// The Voyage query embedder is not deterministic: the same text comes back as one of two vectors about 0.001 apart (measured
// 2026-10-23, lane zbE), enough to swap near-tied rows between two identical asks. So the FIRST vector a query text gets is
// kept and reused for that text for the life of the process, and identical asks rank identically. One map serves every
// embedder because the reader has exactly one query-embedder declaration (queryEmbedderContract.js). Bounded: the oldest
// text is dropped past QUERY_EMBEDDING_CACHE_SIZE.
const QUERY_EMBEDDING_CACHE_SIZE = 1000;
const queryEmbeddingByText = new Map();

const embedQueryText = (queryText, embedder, callback) => {
	if (queryEmbeddingByText.has(queryText)) {
		callback('', queryEmbeddingByText.get(queryText));
		return;
	}
	embedder.embed([queryText], (embedderError, embeddingList) => {
		if (embedderError) {
			callback(`Embedding the query failed: ${embedderError}`);
			return;
		}
		if (queryEmbeddingByText.size >= QUERY_EMBEDDING_CACHE_SIZE) {
			queryEmbeddingByText.delete(queryEmbeddingByText.keys().next().value);
		}
		queryEmbeddingByText.set(queryText, embeddingList[0]);
		callback('', embeddingList[0]);
	});
};

// LEG_RUNNER_BY_NAME — one runner per leg; runSearchLegs runs the ones the mode names, in that order. THE LEG INTERFACE
// (every runner, and any leg added later): runner(searchSpecification, callback(errorText, rowList)) where rowList is best
// first, one row per node, each { standard, id, stableId, role, labels, name, description, legScore }; a leg's failure is
// errorText naming the leg and its index, never an empty list. A new leg also needs its INDEX_CHECK_BY_LEG row and its
// the leg's text with the excluded standards written in after its sourceList test (the anchor both legs share)
const SOURCE_LIST_ANCHOR_TEXT = '($sourceList IS NULL OR node._source IN $sourceList)';
const legCypherFor = (legCypherText, excludedSourceList) => legCypherText.replace(SOURCE_LIST_ANCHOR_TEXT, `${SOURCE_LIST_ANCHOR_TEXT}${andNotOntologyNodeTextFor('node', excludedSourceList)}`);
// <leg>Rank / <leg>Score fields in fuseRankedLegs' row and SEARCH_SCORE_UNIT_BY_FIELD.
const LEG_RUNNER_BY_NAME = Object.freeze({
	keyword: ({ session, queryText, legWindowSize, sourceList, excludedSourceList, fulltextIndexName }, callback) => {
		runCypherQuery(session, legCypherFor(KEYWORD_LEG_CYPHER, excludedSourceList), {
			fulltextIndexName,
			luceneQueryText: keywordQueryTextFor(queryText),
			searchedVectorSlotPropertyName: FULLTEXT_INDEX_DECLARATION.searchedVectorSlotPropertyName,
			sourceList,
			legWindowSize: neo4j.int(legWindowSize),
		}, (queryError, queryResult) => (queryError ? callback(`the keyword (BM25) leg failed on ${fulltextIndexName}: ${queryError}`) : callback('', queryResult.records[0].get('rowList'))));
	},
	vector: ({ session, queryText, embedder, legWindowSize, sourceList, excludedSourceList, vectorIndexName }, callback) => {
		embedQueryText(queryText, embedder, (embedError, embedding) => {
			if (embedError) {
				callback(embedError);
				return;
			}
			runCypherQuery(session, legCypherFor(VECTOR_LEG_CYPHER, excludedSourceList), { vectorIndexName, legWindowSize: neo4j.int(legWindowSize), embedding, sourceList }, (queryError, queryResult) =>
				queryError ? callback(`the vector leg failed on ${vectorIndexName}: ${queryError}`) : callback('', queryResult.records[0].get('rowList')));
		});
	},
	embedText: ({ session, queryText, embedder, legWindowSize, sourceList, excludedSourceList, embedTextIndexName }, callback) => {
		if (!embedTextIndexName) {
			callback('the embedText leg needs embedTextIndexName (resolveSearchIndexes finds it); none was given');
			return;
		}
		embedQueryText(queryText, embedder, (embedError, embedding) => {
			if (embedError) {
				callback(embedError);
				return;
			}
			const legCypherText = Array.isArray(sourceList) ? EMBED_TEXT_LEG_EXACT_CYPHER : EMBED_TEXT_LEG_INDEX_CYPHER;
			runCypherQuery(session, legCypherFor(legCypherText, excludedSourceList), { embedTextIndexName, textWindowSize: neo4j.int(legWindowSize * EMBED_TEXT_WINDOW_FACTOR), legWindowSize: neo4j.int(legWindowSize), embedding, sourceList }, (queryError, queryResult) =>
				queryError ? callback(`the embedText leg failed on ${embedTextIndexName}: ${queryError}`) : callback('', queryResult.records[0].get('rowList')));
		});
	},
});

const runSearchLegs = (searchSpecification, callback) => {
	const legNameList = searchLegListFor(searchSpecification.searchMode);
	if (!legNameList) {
		callback(`hybridRetrieval.runSearchLegs: searchMode '${searchSpecification.searchMode}' is not one of ${Object.keys(SEARCH_MODE_LEG_LIST_BY_NAME).join(', ')}`);
		return;
	}
	if (!Array.isArray(searchSpecification.excludedSourceList)) {
		callback(`hybridRetrieval.runSearchLegs: excludedSourceList must be an array (the caller's ontology scope; [] for none), got ${JSON.stringify(searchSpecification.excludedSourceList)}`);
		return;
	}
	const taskList = new taskListPlus();
	legNameList.forEach((legName) => {
		taskList.push((args, next) => {
			LEG_RUNNER_BY_NAME[legName](searchSpecification, (legError, legRowList) => (legError ? next(legError, args) : next('', { ...args, legRowListByName: { ...args.legRowListByName, [legName]: legRowList } })));
		});
	});
	pipeRunner(taskList.getList(), { legRowListByName: {} }, (err, args) => (err ? callback(err) : callback('', { legRowListByName: args.legRowListByName })));
};

const checkEmbedTextIndex = ({ session, verbName }, callback) => {
	checkGraphEmbeddingContract({ session, verbName }, (contractError, contractVerdict) => {
		if (contractError) {
			callback(contractError);
			return;
		}
		if (contractVerdict.refusal) {
			callback('', { refusal: contractVerdict.refusal });
			return;
		}
		readPassport({ session, verbName }, (passportError, passportRead) => {
			if (passportError) {
				callback(passportError);
				return;
			}
			runCypherQuery(session, VECTOR_INDEX_CYPHER, {}, (indexError, indexResult) => {
				if (indexError) {
					callback(`listing the graph's indexes failed: ${indexError}`);
					return;
				}
				const { vectorIndexNameList, graphName } = passportRead.passport;
				const discoveredNameList = indexResult.records
					.filter((oneRecord) => oneRecord.get('type') === 'VECTOR' && oneRecord.get('entityType') === 'NODE' && (oneRecord.get('labelsOrTypes') || []).includes(EMBED_TEXT_SLOT.label) && (oneRecord.get('properties') || []).includes(EMBED_TEXT_SLOT_PROPERTY_NAME))
					.map((oneRecord) => oneRecord.get('name'));
				const declaredName = `${graphName}${EMBED_TEXT_SLOT.indexNameSuffix}`;
				if (discoveredNameList.length !== 1 || discoveredNameList[0] !== declaredName || vectorIndexNameList.indexOf(declaredName) === -1) {
					callback('', { refusal: refusalFor(verbName, 'vectorIndexNotInPassport', `the graph's VECTOR index(es) on :${EMBED_TEXT_SLOT.label}(${EMBED_TEXT_SLOT_PROPERTY_NAME}) [${discoveredNameList.join(', ') || 'none'}] are not exactly the one the contract declares (${declaredName}) and the passport names (${vectorIndexNameList.join(', ')}) — the embedText leg cannot run on it; searchMode 'hybrid' can`, Object.keys(SEARCH_MODE_LEG_LIST_BY_NAME)) });
					return;
				}
				callback('', { embedTextIndexName: declaredName });
			});
		});
	});
};

// INDEX_CHECK_BY_LEG — what each leg needs proven about the graph, and the index name it hands the leg
const INDEX_CHECK_BY_LEG = Object.freeze({
	vector: ({ session, verbName }, callback) =>
		checkGraphEmbeddingContract({ session, verbName }, (contractError, contractVerdict) => (contractError ? callback(contractError) : callback('', contractVerdict.refusal ? { refusal: contractVerdict.refusal } : { vectorIndexName: contractVerdict.vectorIndexName }))),
	keyword: ({ session, verbName }, callback) =>
		readPassport({ session, verbName }, (passportError, passportRead) => {
			if (passportError) {
				callback(passportError);
				return;
			}
			if (passportRead.refusal) {
				callback('', { refusal: passportRead.refusal });
				return;
			}
			checkFulltextIndex({ session, verbName }, callback);
		}),
	embedText: checkEmbedTextIndex,
});

const resolveSearchIndexes = ({ session, verbName, searchMode }, callback) => {
	const legNameList = searchLegListFor(searchMode);
	if (!legNameList) {
		callback(`hybridRetrieval.resolveSearchIndexes: searchMode '${searchMode}' is not one of ${Object.keys(SEARCH_MODE_LEG_LIST_BY_NAME).join(', ')}`);
		return;
	}
	resolveLegIndexes({ session, verbName, legNameList }, callback);
};
// resolveLegIndexes — the checks of the named legs (S3: the ontology rule adds a leg after the mode's own were checked)
const resolveLegIndexes = ({ session, verbName, legNameList }, callback) => {
	const uncheckableList = legNameList.filter((legName) => !INDEX_CHECK_BY_LEG[legName]);
	if (uncheckableList.length) {
		callback(`hybridRetrieval.resolveLegIndexes: no index check for leg(s) ${uncheckableList.join(', ')}`);
		return;
	}
	const taskList = new taskListPlus();
	legNameList.forEach((legName) => {
		taskList.push((args, next) => {
			if (args.refusal) {
				next('', args);
				return;
			}
			INDEX_CHECK_BY_LEG[legName]({ session, verbName }, (checkError, checkVerdict) => (checkError ? next(checkError, args) : next('', { ...args, ...checkVerdict })));
		});
	});
	pipeRunner(taskList.getList(), {}, (err, args) => (err ? callback(err) : callback('', args)));
};

const searchAndFuse = (searchSpecification, callback) => {
	runSearchLegs(searchSpecification, (legError, legResult) => {
		if (legError) {
			callback(legError);
			return;
		}
		const { legRowListByName } = legResult;
		callback('', {
			legRowListByName,
			fusedRowList: fuseRankedLegs({ legRowListByName, rrfConstant: SEARCH_RRF_CONSTANT }),
			legHitCountByName: Object.keys(legRowListByName).reduce((soFar, legName) => ({ ...soFar, [legName]: legRowListByName[legName].length }), {}),
		});
	});
};

module.exports = {
	resolveSearchIndexes,
	resolveLegIndexes,
	searchAndFuse, searchLegListFor, embedQueryText, escapeLuceneQueryText, keywordQueryTextFor, fuseRankedLegs, checkFulltextIndex, runSearchLegs, KEYWORD_LEG_CYPHER, VECTOR_LEG_CYPHER, FULLTEXT_INDEX_CYPHER, LUCENE_SPECIAL_CHARACTER_PATTERN,
	LEG_RUNNER_BY_NAME, EMBED_TEXT_LEG_INDEX_CYPHER, EMBED_TEXT_LEG_EXACT_CYPHER, checkEmbedTextIndex, INDEX_CHECK_BY_LEG };
