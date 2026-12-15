'use strict';
// ontology-published-files.test.js — what can be proved about the published ontologies without the forge (ontologyAddresses-121526), so GitHub holds it:
//   1. every file the registry names is the file it says (sha256); the page shows the very Turtle that is published, and can open every term in it
//   2. the delivery table: the forms each kind answers, and where each redirect goes, ?format= kept
//   3. the endpoint, over HTTP with stand-in access points: Turtle and HEAD are offered to the ontology kinds only
// The terms themselves, read by the forge's Turtle reader and asked one by one, are ontology-addresses-forge.test.js.
// Run: node server/test/ontology-published-files.test.js

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH } = require('../lib/edc-resolver/ontologyLibrary');
const { answerFormsFor, ontologyDeliveryFor, ONTOLOGY_KIND_LIST } = require('../lib/edc-resolver/ontologyDelivery');
const { startEdcServer } = require('./lib/edcHttpHarness');

let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

// 1. the files
const registry = JSON.parse(fs.readFileSync(PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH, 'utf8'));
const registryDirPath = path.dirname(PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH);
// a term's statement begins its line; read by line, on purpose not by the reader the server uses
const termNameListOf = (turtleText) => [...new Set(turtleText.split('\n').map((oneLine) => /^edc:([A-Za-z0-9_-]+)\s/.exec(oneLine)).filter(Boolean).map((found) => found[1]))];
registry.ontologyList.forEach(({ ontologyName, currentVersion, versionList }) => {
	ok(`${ontologyName}: the current version ${currentVersion} is one of its versions`, versionList.some((oneVersion) => oneVersion.ontologyVersion === currentVersion));
	versionList.forEach(({ ontologyVersion, directoryPath, ...fileRowByField }) => {
		const textByField = {};
		['ontologyFile', 'shapesFile', 'pageFile'].forEach((fieldName) => {
			const { fileName, sha256 } = fileRowByField[fieldName];
			const fileBytes = fs.readFileSync(path.join(registryDirPath, directoryPath, fileName));
			const foundSha256 = crypto.createHash('sha256').update(fileBytes).digest('hex');
			ok(`${ontologyName} ${ontologyVersion}: ${fileName} is the published file`, foundSha256 === sha256, `found ${foundSha256}`);
			textByField[fieldName] = fileBytes.toString('utf8');
		});
		const embeddedIn = (turtleText) => [turtleText, turtleText.trimEnd()].some((oneText) => textByField.pageFile.includes(JSON.stringify(oneText).slice(1, -1).replace(/<\//g, '<\\/')) || textByField.pageFile.includes(JSON.stringify(oneText).slice(1, -1)));
		ok(`${ontologyName} ${ontologyVersion}: the page shows the published ontology, character for character`, embeddedIn(textByField.ontologyFile));
		ok(`${ontologyName} ${ontologyVersion}: the page shows the published shapes, character for character`, embeddedIn(textByField.shapesFile));
		ok(`${ontologyName} ${ontologyVersion}: the page takes #rdf/<term>`, /rdf/.test(textByField.pageFile) && /location\.hash/.test(textByField.pageFile));
		ok(`${ontologyName} ${ontologyVersion}: the page sends nobody to genericwhite.com`, !/genericwhite/.test(textByField.pageFile));
		const termNameList = termNameListOf(textByField.ontologyFile).concat(termNameListOf(textByField.shapesFile));
		ok(`${ontologyName} ${ontologyVersion}: the two files state terms by line (${termNameList.length})`, termNameList.length > 0 && new Set(termNameList).size === termNameList.length);
	});
});

// 2. the delivery table
const libraryDouble = { publishedFileFor: ({ fileRole, ontologyName, ontologyVersion }) => `${fileRole} of ${ontologyName} ${ontologyVersion}`, firstShapesTermNameFor: () => 'FirstShape' };
const termBodyOf = (fileRole) => ({ kind: 'ontologyTerm', termName: 'Meaning', definedIn: { ontologyName: 'toy', fileRole } });
const deliveryOf = (parts) => ontologyDeliveryFor({ publicPathPrefix: '/edc/', ontologyLibrary: libraryDouble, partByName: { ontologyName: 'toy' }, ...parts });
const locationOf = (parts) => { const delivery = deliveryOf(parts); return delivery.httpStatus === 303 ? delivery.extraHeaderByName.Location : `no redirect: ${delivery.httpStatus}`; };
ok('the forms: five kinds answer Turtle and HEAD', ONTOLOGY_KIND_LIST.length === 5 && ONTOLOGY_KIND_LIST.every((oneKind) => answerFormsFor(oneKind).answerFormatList.join() === 'json,html,turtle' && answerFormsFor(oneKind).allowedMethodList.join() === 'GET,HEAD'));
ok('the forms: every other kind, and an address of no kind, answers what it always did', ['element', 'meaning', 'vocabularyTerm', 'scheme', undefined].every((oneKind) => answerFormsFor(oneKind).answerFormatList.join() === 'json,html' && answerFormsFor(oneKind).allowedMethodList.join() === 'GET'));
ok('json is left to the resolver for every kind', ONTOLOGY_KIND_LIST.every((oneKind) => deliveryOf({ answerFormat: 'json', answerBody: { ...termBodyOf('ontology'), kind: oneKind } }) === undefined));
ok('a version\'s Turtle is that version\'s file', deliveryOf({ answerFormat: 'turtle', partByName: { ontologyName: 'toy', ontologyVersion: '0.1' }, answerBody: { kind: 'ontologyVersion' } }).bodyText === 'ontology of toy 0.1');
ok('a term\'s Turtle is the ontology file that defines it', locationOf({ answerFormat: 'turtle', answerBody: termBodyOf('ontology') }) === '/edc/ontologies/toy');
ok('a shape\'s Turtle is the shapes file', locationOf({ answerFormat: 'turtle', answerBody: termBodyOf('shapes') }) === '/edc/ontologies/toy/shapes');
ok('a term\'s page is the ontology page opened at the term, for a shape too', locationOf({ answerFormat: 'html', answerBody: termBodyOf('shapes') }) === '/edc/ontologies/toy#rdf/Meaning');
ok('the shapes\' page is their version\'s page opened at the first shape', locationOf({ answerFormat: 'html', partByName: { ontologyName: 'toy', ontologyVersion: '0.1' }, answerBody: { kind: 'ontologyVersionShapes' } }) === '/edc/ontologies/toy/0.1#rdf/FirstShape');
ok('?format= goes along, ahead of the fragment', locationOf({ answerFormat: 'html', overrideFormat: 'html', answerBody: termBodyOf('ontology') }) === '/edc/ontologies/toy?format=html#rdf/Meaning');

// 3. the endpoint
const askedList = [];
const accessPointLibrary = {
	'edc-answer-forms': ({ edcRequestPath }, callback) => callback('', answerFormsFor(/^\/Meaning/.test(edcRequestPath) ? 'ontologyTerm' : 'element')),
	'edc-resolver': ({ edcRequestPath, answerFormat, overrideFormat }, callback) => { askedList.push({ edcRequestPath, answerFormat, overrideFormat }); callback('', { httpStatus: 200, contentType: 'text/plain', extraHeaderByName: {}, bodyText: `${answerFormat} é` }); },
};
const TURTLE = 'text/turtle';
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const ENDPOINT_CASE_LIST = [
	{ caseName: 'a term, no Accept header: json', edcPath: 'Meaning', judge: ({ httpStatus, bodyText }) => httpStatus === 200 && bodyText === 'json é' },
	{ caseName: 'a term, */*: json stays the default', edcPath: 'Meaning', acceptText: '*/*', judge: ({ bodyText }) => bodyText === 'json é' },
	{ caseName: 'a term, text/turtle: turtle', edcPath: 'Meaning', acceptText: TURTLE, judge: ({ bodyText }) => bodyText === 'turtle é' },
	{ caseName: 'a term, an RDF tool\'s Accept (RDF/XML first, Turtle next): turtle', edcPath: 'Meaning', acceptText: 'application/rdf+xml, text/turtle;q=0.9, */*;q=0.1', judge: ({ bodyText }) => bodyText === 'turtle é' },
	{ caseName: 'a term, a browser: html', edcPath: 'Meaning', acceptText: BROWSER, judge: ({ bodyText }) => bodyText === 'html é' },
	{ caseName: 'a term, ?format=turtle over a browser\'s Accept', edcPath: 'Meaning?format=turtle', acceptText: BROWSER, judge: ({ bodyText, lastAsked }) => bodyText === 'turtle é' && lastAsked.overrideFormat === 'turtle' && lastAsked.edcRequestPath === '/Meaning' },
	{ caseName: 'a term, RDF/XML only: 406 naming the three forms', edcPath: 'Meaning', acceptText: 'application/rdf+xml', judge: ({ httpStatus, bodyText }) => httpStatus === 406 && /answers json or html or turtle; .* takes none of them/.test(bodyText) },
	{ caseName: 'a term, HEAD: 200, no body, the length GET would send', edcPath: 'Meaning', method: 'HEAD', judge: ({ httpStatus, bodyText, headerByName }) => httpStatus === 200 && bodyText === '' && headerByName['content-length'] === String(Buffer.byteLength('json é')) },
	{ caseName: 'a term, POST: 405 allowing GET and HEAD', edcPath: 'Meaning', method: 'POST', judge: ({ httpStatus, headerByName }) => httpStatus === 405 && headerByName.allow === 'GET, HEAD' },
	{ caseName: 'an element, text/turtle: 406 in the words it always had', edcPath: 'X/1/x:y', acceptText: TURTLE, judge: ({ httpStatus, bodyText }) => httpStatus === 406 && bodyText === `${JSON.stringify({ error: "this resolver answers json or html; the Accept header 'text/turtle' takes neither" }, null, 2)}\n` },
	{ caseName: 'an element, ?format=turtle: 400 in the words it always had', edcPath: 'X/1/x:y?format=turtle', judge: ({ httpStatus, bodyText }) => httpStatus === 400 && bodyText === `${JSON.stringify({ error: "format='turtle' is not a form this resolver answers; give one of json, html" }, null, 2)}\n` },
	{ caseName: 'an element, HEAD: still 405', edcPath: 'X/1/x:y', method: 'HEAD', judge: ({ httpStatus, headerByName }) => httpStatus === 405 && headerByName.allow === 'GET' },
	{ caseName: 'an element, POST: 405 in the words it always had', edcPath: 'X/1/x:y', method: 'POST', judge: ({ httpStatus, bodyText }) => httpStatus === 405 && /"POST is not served; the resolver answers GET"/.test(bodyText) },
	{ caseName: 'an element keeps its ?page', edcPath: 'X/1/x:y?page=2&format=json', judge: ({ lastAsked }) => lastAsked.edcRequestPath === '/X/1/x:y?page=2' },
];
startEdcServer({ serverPath: path.join(__dirname, '..'), accessPointLibrary }, (startError, edcServer) => {
	ok('the endpoint starts over stand-in access points', !startError, startError);
	const runCase = (caseIndex) => {
		if (caseIndex >= ENDPOINT_CASE_LIST.length) {
			edcServer.stop(() => {
				console.log(`ontology-published-files: ${passedCount} passed, ${failedCount} failed`);
				process.exit(failedCount === 0 ? 0 : 1);
			});
			return;
		}
		const oneCase = ENDPOINT_CASE_LIST[caseIndex];
		edcServer.ask(oneCase, ({ httpStatus, headerByName, bodyBytes }) => {
			const bodyText = bodyBytes.toString('utf8');
			ok(oneCase.caseName, oneCase.judge({ httpStatus, headerByName, bodyText, lastAsked: askedList[askedList.length - 1] }), `${httpStatus} ${bodyText.slice(0, 200)}`);
			runCase(caseIndex + 1);
		});
	};
	runCase(0);
});
