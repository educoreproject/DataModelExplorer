'use strict';
// uri-promise-gate-own-iri.test.js — the URI promise gate's per-standard element proof (odite P6, 2026-12-05): uriPromiseGate.js elementProofFor.
// Found live on demo: Dublin Core's every stableId is another publisher's IRI (http://purl.org/dc/terms/...), which edcUri refuses as an element path, so
// the gate found no element to prove and refused EVERY standards query. Hermetic: a minter double, no graph, no store.
//   a  the first candidate that mints one of OUR URIs and resolves in process is the sample
//   b  a standard whose EVERY candidate carries its own IRI is named ownIriStandard, never sampled
//   c  own IRIs mixed with a candidate that mints nothing is still unprovable (the gate refuses it, as before)
//   d  no candidates at all is unprovable, never ownIriStandard
//   e  an own-IRI candidate is never the sample, even where it looks resolvable
//   f  one of our URIs that does not resolve in process is not the sample
//   g  a URI routed as an ontology address is resolved, never passed over (ontologyAddresses-121526: a word that parses may name nothing); the child's routes still are
// Every conjunct has a twin, a named mutation of uriPromiseGate.js, OBSERVED RED in memory.
//
// Run: node server/test/uri-promise-gate-own-iri.test.js

const fs = require('fs');
const path = require('path');
const Module = require('module');

const GATE_PATH = path.join(__dirname, '..', 'lib', 'standards-query', 'uriPromiseGate.js');
const SOURCE_TEXT = fs.readFileSync(GATE_PATH, 'utf8');
const loadGate = (mutationList) => {
	const mutatedText = mutationList.reduce((soFar, oneMutation) => {
		const matchCount = soFar.split(oneMutation.find).length - 1;
		if (matchCount !== 1) {
			throw new Error(`twin mutation find-text matched ${matchCount} times (must be once): ${oneMutation.find}`);
		}
		return soFar.replace(oneMutation.find, oneMutation.replace);
	}, SOURCE_TEXT);
	const mutatedModule = new Module(GATE_PATH, module);
	mutatedModule.filename = GATE_PATH;
	mutatedModule.paths = Module._nodeModulePaths(path.dirname(GATE_PATH));
	mutatedModule._compile(mutatedText, GATE_PATH);
	return mutatedModule.exports;
};

// the minter double: what uriMinter.uriForNode answers for each test stableId
const MINTED_BY_STABLE_ID = {
	'http://purl.org/dc/terms/abstract': { uri: 'http://purl.org/dc/terms/abstract', isOwnIri: true },
	'http://purl.org/dc/terms/Agent': { uri: 'http://purl.org/dc/terms/Agent', isOwnIri: true },
	'scd:Competency': { uri: 'https://w3id.org/EDUcore/SCD/1/scd:Competency' },
	'scd:Huge': { uri: 'https://w3id.org/EDUcore/SCD/1/scd:Huge' },
	'scd:Absent': { absentReason: 'notInManifestStore' },
};
const uriMinter = { uriForNode: ({ stableId }) => MINTED_BY_STABLE_ID[stableId] };
const isInProcessUri = (uriText) => uriText !== 'https://w3id.org/EDUcore/SCD/1/scd:Huge';
const proofOf = (lib, candidateStableIdList) => lib.elementProofFor({ candidateStableIdList, standardName: 'X', uriMinter, isInProcessUri: (uriText) => uriText.startsWith('http://purl.org/') || isInProcessUri(uriText) });

const resultList = [];
const record = (label, pass, detail) => resultList.push({ label, pass, detail });

const conjunctByRefId = {
	a_provableElementIsTheSample: (lib) => {
		const proof = proofOf(lib, ['scd:Competency', 'http://purl.org/dc/terms/abstract']);
		return { pass: proof.stableId === 'scd:Competency' && proof.verdictName === undefined, detail: JSON.stringify(proof) };
	},
	b_allOwnIriStandardIsNamed: (lib) => {
		const proof = proofOf(lib, ['http://purl.org/dc/terms/abstract', 'http://purl.org/dc/terms/Agent']);
		return { pass: proof.verdictName === 'ownIriStandard' && proof.verdictName === lib.OWN_IRI_STANDARD_VERDICT && proof.stableId === undefined, detail: JSON.stringify(proof) };
	},
	c_mixedUnprovableStillRefuses: (lib) => {
		const proof = proofOf(lib, ['http://purl.org/dc/terms/abstract', 'scd:Absent']);
		return { pass: proof.stableId === undefined && proof.verdictName === undefined, detail: JSON.stringify(proof) };
	},
	d_emptyCandidatesUnprovable: (lib) => {
		const proof = proofOf(lib, []);
		return { pass: proof.stableId === undefined && proof.verdictName === undefined, detail: JSON.stringify(proof) };
	},
	e_ownIriNeverTheSample: (lib) => {
		const proof = proofOf(lib, ['http://purl.org/dc/terms/abstract', 'scd:Absent']);
		return { pass: proof.stableId !== 'http://purl.org/dc/terms/abstract', detail: JSON.stringify(proof) };
	},
	g_ontologyAddressIsAsked: (lib) => {
		const askedList = ['inProcess', 'ontologyAddress', 'wholeBlockChild', 'directBlock', 'overCap'].filter(lib.isProvedByResolving);
		return { pass: askedList.join() === 'inProcess,ontologyAddress', detail: askedList.join() };
	},
	f_notInProcessNotTheSample: (lib) => {
		const proof = proofOf(lib, ['scd:Huge', 'scd:Absent']);
		return { pass: proof.stableId === undefined && proof.verdictName === undefined, detail: JSON.stringify(proof) };
	},
};

const TWIN_LIST = [
	{ conjunctRefId: 'g_ontologyAddressIsAsked', twinName: 'inventedTermPassedOver', find: "Object.freeze(['inProcess', 'ontologyAddress'])", replace: "Object.freeze(['inProcess'])" },
	{ conjunctRefId: 'a_provableElementIsTheSample', twinName: 'firstCandidateSkipped', find: 'const provable = mintedList.find(', replace: 'const provable = mintedList.slice(1).find(' },
	{ conjunctRefId: 'b_allOwnIriStandardIsNamed', twinName: 'ownIriStillRefused', find: '		return { verdictName: OWN_IRI_STANDARD_VERDICT };', replace: '		return {};' },
	{ conjunctRefId: 'c_mixedUnprovableStillRefuses', twinName: 'anyOwnIriIsEnough', find: 'mintedList.every(({ minted }) => minted.isOwnIri === true)', replace: 'mintedList.some(({ minted }) => minted.isOwnIri === true)' },
	{ conjunctRefId: 'd_emptyCandidatesUnprovable', twinName: 'vacuousEvery', find: 'if (mintedList.length > 0 && mintedList.every(', replace: 'if (mintedList.every(' },
	{ conjunctRefId: 'e_ownIriNeverTheSample', twinName: 'ownIriProves', find: 'minted.uri !== undefined && !minted.isOwnIri && isInProcessUri(minted.uri)', replace: 'minted.uri !== undefined && isInProcessUri(minted.uri)' },
	{ conjunctRefId: 'f_notInProcessNotTheSample', twinName: 'routeUnchecked', find: 'minted.uri !== undefined && !minted.isOwnIri && isInProcessUri(minted.uri)', replace: 'minted.uri !== undefined && !minted.isOwnIri' },
];

const realLib = loadGate([]);
console.log('BASELINE — the real elementProofFor passes every conjunct');
Object.keys(conjunctByRefId).forEach((refId) => {
	const verdict = conjunctByRefId[refId](realLib);
	record(`${refId} PASS`, verdict.pass, verdict.detail);
	console.log(`  ${verdict.pass ? 'ok  ' : 'FAIL'} ${refId}${verdict.pass ? '' : ` — ${verdict.detail}`}`);
});
console.log('THE TWIN SWEEP — every conjunct OBSERVED RED under a mutated uriPromiseGate.js (in memory)');
record('every conjunct has exactly one twin', TWIN_LIST.map((oneTwin) => oneTwin.conjunctRefId).sort().join(',') === Object.keys(conjunctByRefId).sort().join(','), '');
TWIN_LIST.forEach((oneTwin) => {
	const verdict = conjunctByRefId[oneTwin.conjunctRefId](loadGate([{ find: oneTwin.find, replace: oneTwin.replace }]));
	record(`${oneTwin.conjunctRefId} observed RED under '${oneTwin.twinName}'`, !verdict.pass, verdict.detail);
	console.log(`  --   RED-OBSERVED ${oneTwin.conjunctRefId} twin='${oneTwin.twinName}' → ${verdict.pass ? 'STILL PASSING' : 'FAIL'}: ${String(verdict.detail).slice(0, 140)}`);
});
const failedList = resultList.filter((oneResult) => !oneResult.pass);
console.log(`uri-promise-gate-own-iri: ${resultList.length - failedList.length}/${resultList.length} passed, ${failedList.length} failed.`);
failedList.forEach((oneResult) => console.log(`  - ${oneResult.label}: ${String(oneResult.detail).slice(0, 200)}`));
process.exitCode = failedList.length ? 1 : 0;
