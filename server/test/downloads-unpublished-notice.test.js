'use strict';
// downloads-unpublished-notice.test.js — odite P6 (2026-12-06, GENTEEL_POSY's ruling): a graph with no downloads published yet
// (the server's refusal downloadsAbsentForGolden) is shown as a plain notice, "Downloads are not yet published for this graph.",
// never as red error text; every other refusal stays an error. The browser store runs here in the real Pinia, axios replaced by a
// double that refuses as the server does (the refusal's text begins with its name and a colon).
//   a  downloadsAbsentForGolden sets manifestUnpublished and leaves statusMsg empty
//   b  any other refusal (downloadsIdentityIndexUnreadable) stays an error: statusMsg holds its text, manifestUnpublished false
//   c  a later successful reload clears manifestUnpublished
//   d  the explorer's Downloads section and the Downloads page show the notice ahead of the error branch, in the vocabulary's words
//   e  the notice's words are exactly "Downloads are not yet published for this graph."
// THE TWIN SWEEP: each conjunct is run again against a copy of the store or component with its own guard broken, and must go red.
// Run: node server/test/downloads-unpublished-notice.test.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const htmlPath = path.join(__dirname, '..', '..', 'html');
const storeFilePath = path.join(htmlPath, 'stores', 'standardDownloadsStore.js');
const vocabularyFilePath = path.join(htmlPath, 'components', 'standardsExplorer', 'explorerVocabulary.js');
const sectionFilePath = path.join(htmlPath, 'components', 'standardsExplorer', 'DownloadsSection.vue');
const pageFilePath = path.join(htmlPath, 'pages', 'explore', 'standards', 'downloads.vue');
const NOTICE_TEXT = 'Downloads are not yet published for this graph.';
const UNPUBLISHED_REFUSAL_TEXT = "downloadsAbsentForGolden: no downloads are recorded for the golden 'DEMO_x' (identity abc, manifest def) in /x/downloadsIdentityIndex.json (tEsT0000)";
const UNREADABLE_REFUSAL_TEXT = 'downloadsIdentityIndexUnreadable: the index is not JSON (tEsT0001)';

let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${String(detailText).slice(0, 400)}` : ''}`);
};

const scratchDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'downloadsUnpublished-'));
let moduleSerial = 0;
const writeModule = (fileName, sourceText) => {
	moduleSerial += 1;
	const filePath = path.join(scratchDirPath, `${moduleSerial}-${fileName}`);
	fs.writeFileSync(filePath, sourceText);
	return pathToFileURL(filePath).href;
};
const rewriteOnce = (sourceText, findText, replaceText) => {
	const matchCount = sourceText.split(findText).length - 1;
	if (matchCount !== 1) throw new Error(`downloads-unpublished-notice.test: '${findText}' occurs ${matchCount} times; the test rewrites it exactly once`);
	return sourceText.replace(findText, () => replaceText);
};

const piniaUrl = pathToFileURL(path.join(htmlPath, 'node_modules', 'pinia', 'dist', 'pinia.mjs')).href;
const axiosDoubleUrl = writeModule('axiosDouble.mjs', 'export default { post: (url, body) => globalThis.downloadsAxiosDouble.answer(url, body) };\n');
const loginDoubleUrl = writeModule('loginStoreDouble.mjs', 'export const useLoginStore = () => ({ authtoken: "", getAuthTokenProperty: {} });\n');
const storeUrlOf = (storeText) => {
	let rewrittenText = rewriteOnce(storeText, "import axios from 'axios';", `import { defineStore } from '${piniaUrl}';\nimport axios from '${axiosDoubleUrl}';`);
	rewrittenText = rewriteOnce(rewrittenText, "from '@/stores/loginStore';", `from '${loginDoubleUrl}';`);
	return writeModule('standardDownloadsStore.mjs', rewrittenText);
};

// the double refuses the manifest request with the text it is set to, or answers a one-entry manifest when it is set to none
globalThis.downloadsAxiosDouble = {
	refusalText: '',
	answer() {
		const { refusalText } = globalThis.downloadsAxiosDouble;
		if (refusalText) return Promise.reject(Object.assign(new Error('Request failed with status code 400'), { response: { data: refusalText } }));
		return Promise.resolve({ data: [{ graphName: 'DEMO_x', entryList: [{ downloadId: 'one', standardKey: 'ceds', facet: 'source' }] }] });
	},
};

// each conjunct answers [isPassed, detailText] for one store module (or source text), so the twin sweep can re-run it
const storeConjunctList = [
	['a downloadsAbsentForGolden is a notice, not an error', async (store) => {
		globalThis.downloadsAxiosDouble.refusalText = UNPUBLISHED_REFUSAL_TEXT;
		await store.loadManifest({ reload: true });
		return [store.manifestUnpublished === true && store.statusMsg === '', JSON.stringify({ manifestUnpublished: store.manifestUnpublished, statusMsg: store.statusMsg })];
	}],
	['b any other refusal stays an error', async (store) => {
		globalThis.downloadsAxiosDouble.refusalText = UNREADABLE_REFUSAL_TEXT;
		await store.loadManifest({ reload: true });
		return [store.manifestUnpublished === false && store.statusMsg === UNREADABLE_REFUSAL_TEXT, JSON.stringify({ manifestUnpublished: store.manifestUnpublished, statusMsg: store.statusMsg })];
	}],
	['c a later successful reload clears the notice', async (store) => {
		globalThis.downloadsAxiosDouble.refusalText = UNPUBLISHED_REFUSAL_TEXT;
		await store.loadManifest({ reload: true });
		globalThis.downloadsAxiosDouble.refusalText = '';
		await store.loadManifest({ reload: true });
		return [store.manifestUnpublished === false && store.statusMsg === '' && Boolean(store.manifest), JSON.stringify({ manifestUnpublished: store.manifestUnpublished, statusMsg: store.statusMsg, hasManifest: Boolean(store.manifest) })];
	}],
];
const storeTwinByConjunctLetter = {
	a: ["UNPUBLISHED_REFUSAL_NAME_LIST.includes(refusalNameOf(manifestRefusalText))", 'false', 'unpublishedRefusalNotRecognised'],
	b: ["UNPUBLISHED_REFUSAL_NAME_LIST.includes(refusalNameOf(manifestRefusalText))", 'true', 'everyRefusalReadAsUnpublished'],
	c: ["			this.manifestUnpublished = false;\n", '', 'noticeNotClearedOnReload'],
};

const sourceConjunctList = [
	['d the explorer section shows the notice ahead of the error, in the vocabulary\'s words', (sectionText, pageText) => {
		const noticeAt = sectionText.indexOf('v-else-if="downloadsStore.manifestUnpublished"');
		const errorAt = sectionText.indexOf('v-else-if="downloadsStore.statusMsg"');
		const pageNoticeAt = pageText.indexOf('v-else-if="downloadsStore.manifestUnpublished"');
		const pageErrorAt = pageText.indexOf('v-else-if="downloadsStore.statusMsg"');
		const isPassed = noticeAt > 0 && noticeAt < errorAt && sectionText.includes('{{ downloadsWords.unpublishedText }}') && pageNoticeAt > 0 && pageNoticeAt < pageErrorAt && pageText.includes('explorerComponentWords.downloadsSection.unpublishedText');
		return [isPassed, JSON.stringify({ noticeAt, errorAt, pageNoticeAt, pageErrorAt })];
	}],
];

const runStoreConjunct = async (storeUrl, conjunct) => {
	const [pinia, storeModule] = await Promise.all([import(piniaUrl), import(storeUrl)]);
	pinia.setActivePinia(pinia.createPinia());
	return conjunct[1](storeModule.useStandardDownloadsStore());
};

(async () => {
	const storeText = fs.readFileSync(storeFilePath, 'utf8');
	const sectionText = fs.readFileSync(sectionFilePath, 'utf8');
	const pageText = fs.readFileSync(pageFilePath, 'utf8');
	const realStoreUrl = storeUrlOf(storeText);

	console.log('\n=== conjuncts on the real store and components ===');
	for (const conjunct of storeConjunctList) {
		const [isPassed, detailText] = await runStoreConjunct(realStoreUrl, conjunct);
		ok(conjunct[0], isPassed, detailText);
	}
	for (const conjunct of sourceConjunctList) {
		const [isPassed, detailText] = conjunct[1](sectionText, pageText);
		ok(conjunct[0], isPassed, detailText);
	}
	const vocabulary = await import(pathToFileURL(vocabularyFilePath).href);
	ok(`e the notice reads exactly "${NOTICE_TEXT}"`, vocabulary.explorerComponentWords.downloadsSection.unpublishedText === NOTICE_TEXT, vocabulary.explorerComponentWords.downloadsSection.unpublishedText);

	console.log('\n=== THE TWIN SWEEP: every conjunct observed red under its own twin ===');
	for (const conjunct of storeConjunctList) {
		const conjunctLetter = conjunct[0][0];
		const [findText, replaceText, twinName] = storeTwinByConjunctLetter[conjunctLetter];
		const [isPassed, detailText] = await runStoreConjunct(storeUrlOf(rewriteOnce(storeText, findText, replaceText)), conjunct);
		ok(`RED-OBSERVED ${conjunctLetter} twin='${twinName}'`, !isPassed, `the twin stayed green: ${detailText}`);
	}
	const sectionTwinText = rewriteOnce(sectionText, 'v-else-if="downloadsStore.manifestUnpublished"', 'v-else-if="false"');
	ok("RED-OBSERVED d twin='sectionNoticeRemoved'", !sourceConjunctList[0][1](sectionTwinText, pageText)[0]);
	const pageTwinText = rewriteOnce(pageText, '<v-alert v-else-if="downloadsStore.manifestUnpublished"', '<v-alert v-if="false" data-twin="x"');
	ok("RED-OBSERVED d twin='pageNoticeRemoved'", !sourceConjunctList[0][1](sectionText, pageTwinText)[0]);
	// the twin copy lives in the scratch folder, so its sibling imports are pointed back at the real files
	const vocabularyDirUrl = pathToFileURL(path.dirname(vocabularyFilePath)).href;
	const vocabularyTwinText = rewriteOnce(fs.readFileSync(vocabularyFilePath, 'utf8'), NOTICE_TEXT, 'The downloads could not be read.').replace(/from '\.\/([^']+)'/g, (matchText, siblingFileName) => `from '${vocabularyDirUrl}/${siblingFileName}'`);
	const vocabularyTwin = await import(writeModule('explorerVocabulary.mjs', vocabularyTwinText));
	ok("RED-OBSERVED e twin='noticeReworded'", vocabularyTwin.explorerComponentWords.downloadsSection.unpublishedText !== NOTICE_TEXT);

	fs.rmSync(scratchDirPath, { recursive: true, force: true });
	console.log(`\ndownloads-unpublished-notice: ${passedCount} passed, ${failedCount} failed`);
	process.exit(failedCount === 0 ? 0 : 1);
})().catch((runFault) => {
	console.log(`downloads-unpublished-notice: FAULT ${runFault && runFault.stack ? runFault.stack : runFault}`);
	process.exit(1);
});
