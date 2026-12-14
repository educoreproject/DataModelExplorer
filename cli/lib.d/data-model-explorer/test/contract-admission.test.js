#!/usr/bin/env node
'use strict';

// contract-admission.test.js — EDUcoreDmeOntology finish, phase S3, ruling A (JOCULAR_EASEL, 2026-12-12): the DME carries the
// forge's g2 contract and still reads graphs built under the ONE contract it admits as a predecessor. Hermetic.
//   (a) every admitted sha is reproducible: the current contract file's bytes, with statedChange.currentText (found exactly
//       once) replaced by statedChange.predecessorText, hash to the listed sha; so no sha sits in the list unexplained
//   (b) the list holds exactly one entry, 10dbd3e1… (ruling condition 5)
//   (c) an entry lacking its reason is refused when the DME loads, by name
//   (d) a sha neither current nor listed is refused exactly as before: refusalName graphContractMismatch, the same text shape
//   (e) a passport naming the admitted predecessor is read, and the verdict carries admittedPredecessorContract with its reason
//   (f) a passport naming the current contract is read with no admission
// Each conjunct is proven able to fail: (a) by a planted second difference in the contract text; (c), (d) and (e) by twins of
// graphContract.js / passportReader.js compiled in memory with one mutation.
//
//   node cli/lib.d/data-model-explorer/test/contract-admission.test.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { loadWithMutations } = require('./lib/moduleTwin');

const LIB_DIR_PATH = path.join(__dirname, '..', 'lib');
const graphContractModule = require(path.join(LIB_DIR_PATH, 'graphContract'));
const passportReaderPath = path.join(LIB_DIR_PATH, 'passportReader.js');
const graphContractPath = path.join(LIB_DIR_PATH, 'graphContract.js');
const realPassportReader = require(passportReaderPath);
const contractText = fs.readFileSync(graphContractModule.CONTRACT_FILE_PATH, 'utf8');
const admittedList = JSON.parse(fs.readFileSync(graphContractModule.ADMITTED_PREDECESSOR_FILE_PATH, 'utf8')).admittedPredecessorList;
const ADMITTED_SHA = '10dbd3e1bf93c5ad2606b18dc8a2b5174eae78f450f7aa62c788815649156d4e';
const INVENTED_SHA = 'feedface'.repeat(8);

let passedCount = 0;
let failedCount = 0;
const report = (testName, pass, detailText) => {
	if (pass) { passedCount++; console.log(`  PASS: ${testName}`); return; }
	failedCount++;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

// a stored passport with every contract field present, built from the contract itself (as describe-graph-omissions does)
const SAMPLE_BY_TYPE = { string: 'sample', integer: 7, boolean: true, stringList: ['sample'], jsonString: '{}' };
const storedPassportFor = (graphContractSha256) => ({
	...graphContractModule.contract.passportFieldList.reduce((soFar, oneRow) => {
		if (oneRow.name === 'embeddingBasis' || oneRow.name === 'frameworkFingerprint') return soFar;
		return { ...soFar, [oneRow.name]: SAMPLE_BY_TYPE[oneRow.type] };
	}, {}),
	graphContractSha256,
});

// the recomputation, on any contract text
const recomputedShaListFor = (candidateContractText) => admittedList.map((oneEntry) => {
	const matchCount = candidateContractText.split(oneEntry.statedChange.currentText).length - 1;
	if (matchCount !== 1) return { listedSha: oneEntry.graphContractSha256, recomputedSha: `currentText found ${matchCount} times` };
	const predecessorText = candidateContractText.replace(oneEntry.statedChange.currentText, () => oneEntry.statedChange.predecessorText);
	return { listedSha: oneEntry.graphContractSha256, recomputedSha: crypto.createHash('sha256').update(predecessorText, 'utf8').digest('hex') };
});
const everyShaRecomputes = (candidateContractText) => {
	const pairList = recomputedShaListFor(candidateContractText);
	return { pass: pairList.length > 0 && pairList.every((onePair) => onePair.listedSha === onePair.recomputedSha), detail: JSON.stringify(pairList) };
};

console.log('=== contract-admission: one carried contract, one admitted predecessor ===');

// (a)
const realRecompute = everyShaRecomputes(contractText);
report('(a) every admitted sha recomputes from the current contract minus its stated change', realRecompute.pass, realRecompute.detail);
const plantedRecompute = everyShaRecomputes(contractText.replace('"hubSlotList"', '"hubSlotList" '));
report('(a) planted: a second difference in the contract text turns (a) RED', !plantedRecompute.pass, plantedRecompute.detail);

// (b)
report('(b) the list holds exactly one entry, 10dbd3e1…', admittedList.length === 1 && admittedList[0].graphContractSha256 === ADMITTED_SHA, JSON.stringify(admittedList.map((oneEntry) => oneEntry.graphContractSha256)));

// (c)
const noReasonFault = graphContractModule.admittedPredecessorFaultTextFor({ ...admittedList[0], reason: '' });
report('(c) an entry without its reason is named as lacking reason', /lacks reason/.test(noReasonFault), noReasonFault);
const temporaryDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'contractAdmission-'));
const noReasonListPath = path.join(temporaryDirPath, 'admittedPredecessorContractList.json');
fs.writeFileSync(noReasonListPath, JSON.stringify({ admittedPredecessorList: [{ ...admittedList[0], reason: '' }] }));
const loadOutcomeFor = (mutationList) => {
	let loadError = null;
	try {
		loadWithMutations({ modulePath: graphContractPath, mutationList });
	} catch (thrownError) {
		loadError = thrownError;
	}
	return loadError ? loadError.message : 'loaded';
};
const noReasonFind = "const ADMITTED_PREDECESSOR_FILE_PATH = path.join(__dirname, '..', 'contract', 'admittedPredecessorContractList.json');";
const noReasonLoad = loadOutcomeFor([{ find: noReasonFind, replace: `const ADMITTED_PREDECESSOR_FILE_PATH = ${JSON.stringify(noReasonListPath)};` }]);
report('(c) loading a list whose entry lacks its reason is refused by name', /graphContract REFUSED/.test(noReasonLoad) && /lacks reason/.test(noReasonLoad), noReasonLoad);
const twinNoReasonLoad = loadOutcomeFor([{ find: noReasonFind, replace: `const ADMITTED_PREDECESSOR_FILE_PATH = ${JSON.stringify(noReasonListPath)};` }, { find: 'if (admittedFaultTextList.length) {', replace: 'if (false) {' }]);
report('(c) twin: with the load check removed the same list loads (so the check is what refuses)', twinNoReasonLoad === 'loaded', twinNoReasonLoad);
fs.unlinkSync(noReasonListPath);
fs.rmdirSync(temporaryDirPath);

// (d), (e), (f) on a passportReader module
const verdictChecksFor = (readerModule) => {
	const inventedVerdict = readerModule.passportVerdictFor(storedPassportFor(INVENTED_SHA));
	const expectedReason = `graph contract ${INVENTED_SHA} is not the contract this reader was built against (${graphContractModule.readerSha256}) — rebuild the graph with the current educoreForge, or read it with a reader from its own era`;
	const admittedVerdict = readerModule.passportVerdictFor(storedPassportFor(ADMITTED_SHA));
	const currentVerdict = readerModule.passportVerdictFor(storedPassportFor(graphContractModule.readerSha256));
	return {
		d: { pass: inventedVerdict.refusalName === 'graphContractMismatch' && inventedVerdict.reason === expectedReason, detail: JSON.stringify(inventedVerdict).slice(0, 200) },
		e: { pass: Boolean(admittedVerdict.passport) && Boolean(admittedVerdict.admittedPredecessorContract) && admittedVerdict.admittedPredecessorContract.graphContractSha256 === ADMITTED_SHA && /Educoredmeontology/.test(admittedVerdict.admittedPredecessorContract.reason), detail: JSON.stringify(admittedVerdict).slice(0, 200) },
		f: { pass: Boolean(currentVerdict.passport) && !('admittedPredecessorContract' in currentVerdict) && !currentVerdict.refusalName, detail: JSON.stringify(currentVerdict).slice(0, 200) },
	};
};
const realVerdict = verdictChecksFor(realPassportReader);
report('(d) an invented sha is refused exactly as before (graphContractMismatch, same text)', realVerdict.d.pass, realVerdict.d.detail);
report('(e) the admitted predecessor is read, and the verdict says so with its reason', realVerdict.e.pass, realVerdict.e.detail);
report('(f) the current contract is read with no admission', realVerdict.f.pass, realVerdict.f.detail);
const acceptAnyTwin = verdictChecksFor(loadWithMutations({ modulePath: passportReaderPath, mutationList: [{ find: 'if (storedSha !== readerSha256 && !admittedPredecessorContract) {', replace: 'if (false) {' }] }));
report('(d) twin acceptAnySha turns (d) RED', !acceptAnyTwin.d.pass, acceptAnyTwin.d.detail);
const noAdmissionTwin = verdictChecksFor(loadWithMutations({ modulePath: passportReaderPath, mutationList: [{ find: 'const admittedPredecessorContract = storedSha !== readerSha256 && Object.prototype.hasOwnProperty.call(ADMITTED_PREDECESSOR_BY_SHA256, storedSha) ? ADMITTED_PREDECESSOR_BY_SHA256[storedSha] : null;', replace: 'const admittedPredecessorContract = null;' }] }));
report('(e) twin admissionIgnored turns (e) RED', !noAdmissionTwin.e.pass, noAdmissionTwin.e.detail);

console.log(`=== contract-admission — Results: ${passedCount} passed, ${failedCount} failed ===`);
process.exit(failedCount === 0 ? 0 : 1);
