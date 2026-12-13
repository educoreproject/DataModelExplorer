#!/usr/bin/env node
'use strict';

// embed-text-index-check.test.js — EDUcoreDmeOntology finish, phase S3, change 2, step two (the index check): before the
// embedText leg embeds anything, checkEmbedTextIndex proves the graph can be searched that way. Hermetic: a session double
// answers the passport and SHOW INDEXES.
//   (a) a graph with the declared text index, named by its passport: { embedTextIndexName: <graph>_embedText_vector }
//   (b) no :DmeEmbedText(textEmbedding) index: refused, vectorIndexNotInPassport
//   (c) a text index the passport does not name: refused, vectorIndexNotInPassport
//   (d) two text indexes: refused, vectorIndexNotInPassport
//   (e) a passport whose embedder is not the reader's: refused embedderMismatch (the vector leg's check runs first)
//   (f) the check is the embedText row of INDEX_CHECK_BY_LEG, the table resolveSearchIndexes reads
// Each of (b) to (f) is proven able to fail by a twin (lib/hybridRetrieval.js compiled in memory with one mutation).
//
//   node cli/lib.d/data-model-explorer/test/embed-text-index-check.test.js

const path = require('path');
const { loadWithMutations } = require('./lib/moduleTwin');
const { contract, readerSha256 } = require('../lib/graphContract');

const modulePath = path.join(__dirname, '..', 'lib', 'hybridRetrieval.js');
const realModule = require(modulePath);

const GRAPH_NAME = 'DEV_s3IndexCheck';
const TEXT_INDEX_NAME = `${GRAPH_NAME}_embedText_vector`;
const NODE_INDEX_NAME = `${GRAPH_NAME}_vector`;
const SAMPLE_BY_TYPE = { string: 'sample', integer: 7, boolean: true, stringList: ['sample'], jsonString: '{}' };
const passportWith = (overrideByName = {}) => ({
	...contract.passportFieldList.reduce((soFar, oneRow) => (oneRow.name === 'embeddingBasis' || oneRow.name === 'frameworkFingerprint' ? soFar : { ...soFar, [oneRow.name]: SAMPLE_BY_TYPE[oneRow.type] }), {}),
	graphName: GRAPH_NAME, graphContractSha256: readerSha256, embeddingModelVersion: 'voyage-4-large', embeddingDims: 1024, vectorIndexNameList: [TEXT_INDEX_NAME, NODE_INDEX_NAME],
	...overrideByName,
});
const NODE_INDEX_ROW = { name: NODE_INDEX_NAME, type: 'VECTOR', entityType: 'NODE', labelsOrTypes: ['ForgedNode'], properties: ['embedding'] };
const textIndexRowOf = (indexName) => ({ name: indexName, type: 'VECTOR', entityType: 'NODE', labelsOrTypes: ['DmeEmbedText'], properties: ['textEmbedding'] });
const recordOf = (fieldValueByName) => ({ get: (fieldName) => fieldValueByName[fieldName], keys: Object.keys(fieldValueByName) });
const sessionDouble = ({ storedPassport, indexRowList }) => ({
	run: (cypherText) => {
		const answer = (rowList) => Promise.resolve({ records: rowList.map(recordOf) });
		if (/MATCH \(p:GraphProvenance\) RETURN properties\(p\)/.test(cypherText)) return answer([{ passport: storedPassport }]);
		if (/^SHOW INDEXES/.test(cypherText)) return answer(indexRowList);
		return Promise.reject(new Error(`unexpected statement: ${cypherText.slice(0, 60)}`));
	},
});
const checkOn = (retrievalModule, doubleSpecification, callback) => retrievalModule.checkEmbedTextIndex({ session: sessionDouble(doubleSpecification), verbName: 'search' }, callback);
const refusalNameOf = (checkVerdict) => (checkVerdict && checkVerdict.refusal ? checkVerdict.refusal.refusalName : '');

const conjunctList = [
	['a_theDeclaredIndexIsHandedToTheLeg', (retrievalModule, done) => checkOn(retrievalModule, { storedPassport: passportWith(), indexRowList: [NODE_INDEX_ROW, textIndexRowOf(TEXT_INDEX_NAME)] }, (err, verdict) => done(!err && verdict.embedTextIndexName === TEXT_INDEX_NAME, err || JSON.stringify(verdict)))],
	['b_noTextIndexIsRefused', (retrievalModule, done) => checkOn(retrievalModule, { storedPassport: passportWith(), indexRowList: [NODE_INDEX_ROW] }, (err, verdict) => done(!err && refusalNameOf(verdict) === 'vectorIndexNotInPassport', err || JSON.stringify(verdict)))],
	['c_anUnnamedTextIndexIsRefused', (retrievalModule, done) => checkOn(retrievalModule, { storedPassport: passportWith({ vectorIndexNameList: [NODE_INDEX_NAME] }), indexRowList: [NODE_INDEX_ROW, textIndexRowOf(TEXT_INDEX_NAME)] }, (err, verdict) => done(!err && refusalNameOf(verdict) === 'vectorIndexNotInPassport', err || JSON.stringify(verdict)))],
	['d_twoTextIndexesAreRefused', (retrievalModule, done) => checkOn(retrievalModule, { storedPassport: passportWith(), indexRowList: [NODE_INDEX_ROW, textIndexRowOf(TEXT_INDEX_NAME), textIndexRowOf('rogue_text_vector')] }, (err, verdict) => done(!err && refusalNameOf(verdict) === 'vectorIndexNotInPassport', err || JSON.stringify(verdict)))],
	['e_anotherEmbedderIsRefused', (retrievalModule, done) => checkOn(retrievalModule, { storedPassport: passportWith({ embeddingModelVersion: 'voyage-3' }), indexRowList: [NODE_INDEX_ROW, textIndexRowOf(TEXT_INDEX_NAME)] }, (err, verdict) => done(!err && refusalNameOf(verdict) === 'embedderMismatch', err || JSON.stringify(verdict)))],
	['f_theCheckIsTheLegsTableRow', (retrievalModule, done) => done(Boolean(retrievalModule.INDEX_CHECK_BY_LEG) && retrievalModule.INDEX_CHECK_BY_LEG.embedText === retrievalModule.checkEmbedTextIndex, Object.keys(retrievalModule.INDEX_CHECK_BY_LEG || {}).join(', '))],
];

const TWIN_LIST = [
	{ twinName: 'countNotChecked', mutationList: [{ find: 'if (discoveredNameList.length !== 1 || discoveredNameList[0] !== declaredName ||', replace: 'if (discoveredNameList.indexOf(declaredName) === -1 ||' }], expectedRedList: ['d_twoTextIndexesAreRefused'] },
	{ twinName: 'passportNotConsulted', mutationList: [{ find: ' || vectorIndexNameList.indexOf(declaredName) === -1) {', replace: ') {' }], expectedRedList: ['c_anUnnamedTextIndexIsRefused'] },
	{ twinName: 'presenceNotChecked', mutationList: [{ find: 'if (discoveredNameList.length !== 1 || discoveredNameList[0] !== declaredName || vectorIndexNameList.indexOf(declaredName) === -1) {', replace: 'if (vectorIndexNameList.indexOf(declaredName) === -1) {' }], expectedRedList: ['b_noTextIndexIsRefused', 'd_twoTextIndexesAreRefused'] },
	{ twinName: 'embedderNotChecked', mutationList: [{ find: '		if (contractVerdict.refusal) {\n			callback(\'\', { refusal: contractVerdict.refusal });', replace: '		if (false) {\n			callback(\'\', { refusal: contractVerdict.refusal });' }], expectedRedList: ['e_anotherEmbedderIsRefused'] },
	{ twinName: 'notInTheTable', mutationList: [{ find: '	embedText: checkEmbedTextIndex,\n});', replace: '});' }], expectedRedList: ['f_theCheckIsTheLegsTableRow'] },
];

let passedCount = 0;
let failedCount = 0;
const report = (testName, pass, detailText) => {
	if (pass) { passedCount++; console.log(`  PASS: ${testName}`); return; }
	failedCount++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};
const runConjuncts = (retrievalModule, callback) => {
	const outcomeByName = {};
	const runFrom = (conjunctIndex) => {
		if (conjunctIndex === conjunctList.length) {
			callback(outcomeByName);
			return;
		}
		const [conjunctName, conjunct] = conjunctList[conjunctIndex];
		conjunct(retrievalModule, (pass, detail) => {
			outcomeByName[conjunctName] = { pass, detail };
			runFrom(conjunctIndex + 1);
		});
	};
	runFrom(0);
};

console.log('=== embed-text-index-check: the embedText leg runs only on a graph whose text index the contract and passport name ===');
runConjuncts(realModule, (realOutcomeByName) => {
	Object.keys(realOutcomeByName).forEach((conjunctName) => report(conjunctName, realOutcomeByName[conjunctName].pass, realOutcomeByName[conjunctName].detail));
	const runTwinFrom = (twinIndex) => {
		if (twinIndex === TWIN_LIST.length) {
			console.log(`=== embed-text-index-check — Results: ${passedCount} passed, ${failedCount} failed ===`);
			process.exit(failedCount === 0 ? 0 : 1);
			return;
		}
		const { twinName, mutationList, expectedRedList } = TWIN_LIST[twinIndex];
		runConjuncts(loadWithMutations({ modulePath, mutationList }), (twinOutcomeByName) => {
			const redList = Object.keys(twinOutcomeByName).filter((conjunctName) => !twinOutcomeByName[conjunctName].pass);
			report(`twin ${twinName} turns exactly ${expectedRedList.join(', ')} RED`, JSON.stringify(redList) === JSON.stringify(expectedRedList), `red: ${JSON.stringify(redList)}`);
			runTwinFrom(twinIndex + 1);
		});
	};
	runTwinFrom(0);
});
