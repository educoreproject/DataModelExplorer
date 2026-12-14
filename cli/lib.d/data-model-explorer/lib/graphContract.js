'use strict';

// graphContract.js — the DME's reading of the graph contract (CONTRACTS-declared-100626 §0; campaign P2, W-A-3). educore has
// no require path into educoreForge, so the contract arrives as a GENERATED file, contract/graphContract.json, written byte
// for byte by educoreForge lib/vocabulary/tools/emitGraphContractJson.js. readerSha256 is the sha256 of THOSE BYTES — the same
// bytes the forge hashed into every passport it writes (graphContractSha256) — so "this reader and that graph agree on the
// contract" is one string comparison, made by passportReader before anything is rendered.
//
//   { contract, readerSha256, CONTRACT_FILE_PATH, PASSPORT_PARSER_BY_TYPE,
//     ADMITTED_PREDECESSOR_BY_SHA256, ADMITTED_PREDECESSOR_FILE_PATH, admittedPredecessorFaultTextFor }
//
// ⟪EDUcoreDmeOntology finish, S3 (ruling A)⟫ ADMITTED PREDECESSORS: contract/admittedPredecessorContractList.json names older
// contracts whose graphs this reader still reads, each with the sha, the date, who admitted it, the reason and the stated change
// (test/contract-admission.test.js recomputes each sha from this file's bytes minus that change). An entry lacking any of them
// is fatal at load, by name, like an absent contract.
//
// Loaded once per process (the CLI is spawned per call). An absent or unparseable file is fatal at load: a reader with no
// contract would read every passport as nonconforming, and saying so per call would hide the real fault.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CONTRACT_FILE_PATH = path.join(__dirname, '..', 'contract', 'graphContract.json');
const contractText = fs.readFileSync(CONTRACT_FILE_PATH, 'utf8');
const readerSha256 = crypto.createHash('sha256').update(contractText, 'utf8').digest('hex');
const contract = JSON.parse(contractText);

const ADMITTED_PREDECESSOR_FILE_PATH = path.join(__dirname, '..', 'contract', 'admittedPredecessorContractList.json');
const ADMITTED_PREDECESSOR_FIELD_NAME_LIST = Object.freeze(['graphContractSha256', 'admittedOn', 'admittedBy', 'reason', 'statedChange']);
// PURE: one entry -> '' or what is wrong with it
const admittedPredecessorFaultTextFor = (oneEntry) => {
	const absentNameList = ADMITTED_PREDECESSOR_FIELD_NAME_LIST.filter((fieldName) => !oneEntry || oneEntry[fieldName] === undefined || oneEntry[fieldName] === null || oneEntry[fieldName] === '');
	if (absentNameList.length) {
		return `an admitted predecessor lacks ${absentNameList.join(', ')} (${JSON.stringify(oneEntry && oneEntry.graphContractSha256)})`;
	}
	if (!/^[0-9a-f]{64}$/.test(oneEntry.graphContractSha256)) {
		return `an admitted predecessor's graphContractSha256 is not a sha256: ${JSON.stringify(oneEntry.graphContractSha256)}`;
	}
	if (typeof oneEntry.statedChange.currentText !== 'string' || typeof oneEntry.statedChange.predecessorText !== 'string' || !oneEntry.statedChange.currentText) {
		return `admitted predecessor ${oneEntry.graphContractSha256.slice(0, 12)}: statedChange must give currentText and predecessorText`;
	}
	return '';
};
const admittedPredecessorList = JSON.parse(fs.readFileSync(ADMITTED_PREDECESSOR_FILE_PATH, 'utf8')).admittedPredecessorList;
if (!Array.isArray(admittedPredecessorList)) {
	throw new Error(`graphContract REFUSED: ${ADMITTED_PREDECESSOR_FILE_PATH} has no admittedPredecessorList`);
}
const admittedFaultTextList = admittedPredecessorList.map(admittedPredecessorFaultTextFor).filter(Boolean);
if (admittedFaultTextList.length) {
	throw new Error(`graphContract REFUSED: ${ADMITTED_PREDECESSOR_FILE_PATH}: ${admittedFaultTextList.join('; ')}`);
}
const ADMITTED_PREDECESSOR_BY_SHA256 = Object.freeze(admittedPredecessorList.reduce((soFar, oneEntry) => ({ ...soFar, [oneEntry.graphContractSha256]: Object.freeze({ ...oneEntry }) }), {}));

// the ONE declared parse of a jsonString passport field (V1-C23); a field of any other type is read as stored
const PASSPORT_PARSER_BY_TYPE = Object.freeze({ jsonString: (storedText) => JSON.parse(storedText) });

module.exports = { contract, readerSha256, CONTRACT_FILE_PATH, PASSPORT_PARSER_BY_TYPE, ADMITTED_PREDECESSOR_BY_SHA256, ADMITTED_PREDECESSOR_FILE_PATH, admittedPredecessorFaultTextFor };
