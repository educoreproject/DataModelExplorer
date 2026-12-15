'use strict';
// ontology-addresses-forge.test.js — the ontology addresses over real HTTP, through the real forge and the real address store, read-only (ontologyAddresses-121526):
//   1. every row of the brief's table, in three forms, byte-exact where a file is served
//   2. EVERY term both Turtle files state answers, counted against the Turtle by a second reading that is not the forge's reader; the older vocabulary terms keep their own kind
//   3. what names nothing is refused by name: an ontology, a version, a term, in every form; and no caller takes an invented term for a real one
//   4. the library refuses whole, by name, for each planted fault (a changed byte, a wrong version, a term in two files, a name another address has, two labels)
//   5. the copies of the Turtle agree, where they are beside this checkout: with the one it was written in by bytes, with the forge's frozen snapshot by statements
//   6. with EDC_BASELINE_FORGE_CODE_PATH (and EDC_BASELINE_SERVER_PATH), the addresses that must not move answer byte for byte as that forge and that server answer them, and this
//      server over that older forge changes nothing at all
// The forge is EDUCORE_FORGE_CODE_PATH, else the qbook config's; the store is the config's. It needs both, so it cannot run on GitHub. With a forge older than the ontology kinds, it SKIPS by name.
// Run: EDUCORE_FORGE_CODE_PATH=<forge> node server/test/ontology-addresses-forge.test.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const configFileProcessor = require('qtools-config-file-processor');
const { startEdcServer } = require('./lib/edcHttpHarness');
const { openOntologyLibrary, PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH } = require('../lib/edc-resolver/ontologyLibrary');
const { openForgeAdapter } = require('../lib/edc-resolver/forgeAdapter');
const { uriMinterFor } = require('../lib/standards-query/uriMinter');

const SERVER_PATH = path.join(__dirname, '..');
const firstExistingOf = (pathList) => pathList.find((onePath) => fs.existsSync(onePath));
const systemDirPath = firstExistingOf([path.join(SERVER_PATH, '..', '..', 'configs'), path.join(SERVER_PATH, '..', '..', '..', 'configs')]);
const qbookConfig = configFileProcessor.getConfig('startApiServer.ini', path.join(systemDirPath, 'instanceSpecific', 'qbook'), { resolve: true });
const uriContractFilePath = qbookConfig['edc-resolver'].uriContractFilePath;
const educoreForgeCodePath = process.env.EDUCORE_FORGE_CODE_PATH || qbookConfig['edc-resolver'].educoreForgeCodePath;
const BASE_IRI = 'https://w3id.org/EDUcore/';
const VOCABULARY_TERM_NAME_LIST = ['bestMatch', 'alsoAcceptable', 'cites', 'revisedAs'];
const TURTLE = 'text/turtle';
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};
// work(oneItem, oneDone) for each, in order
const inOrder = (itemList, work, whenDone) => {
	const runNext = (itemIndex) => {
		if (itemIndex >= itemList.length) { whenDone(); return; }
		work(itemList[itemIndex], () => setImmediate(() => runNext(itemIndex + 1)));
	};
	runNext(0);
};

const registryDirPath = path.dirname(PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH);
const dmeRow = JSON.parse(fs.readFileSync(PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH, 'utf8')).ontologyList.find((oneOntology) => oneOntology.ontologyName === 'dme');
const currentRow = dmeRow.versionList.find((oneVersion) => oneVersion.ontologyVersion === dmeRow.currentVersion);
const bytesOf = (fieldName) => fs.readFileSync(path.join(registryDirPath, currentRow.directoryPath, currentRow[fieldName].fileName));
const ontologyBytes = bytesOf('ontologyFile');
const shapesBytes = bytesOf('shapesFile');
const pageBytes = bytesOf('pageFile');
const CURRENT_PATH = `ontologies/dme/${dmeRow.currentVersion}`;
// the second reading: a term's statement begins its line
const termNameListOf = (turtleBytes) => [...new Set(turtleBytes.toString('utf8').split('\n').map((oneLine) => /^edc:([A-Za-z0-9_-]+)\s/.exec(oneLine)).filter(Boolean).map((found) => found[1]))];
const ontologyTermNameList = termNameListOf(ontologyBytes);
const shapesTermNameList = termNameListOf(shapesBytes);

const jsonOf = ({ bodyBytes }) => JSON.parse(bodyBytes.toString('utf8'));
const isFile = (expectedBytes, contentTypePattern) => ({ httpStatus, headerByName, bodyBytes }) => httpStatus === 200 && contentTypePattern.test(headerByName['content-type']) && bodyBytes.equals(expectedBytes);
const isSeeOther = (expectedLocation) => ({ httpStatus, headerByName }) => httpStatus === 303 && headerByName.location === expectedLocation;
const isJson = (judgeBody) => (answered) => answered.httpStatus === 200 && /^application\/json/.test(answered.headerByName['content-type']) && judgeBody(jsonOf(answered));
const namesBothFiles = (body) => body.currentVersion === dmeRow.currentVersion && body.fileList.map((oneFile) => oneFile.sha256).join() === [currentRow.ontologyFile.sha256, currentRow.shapesFile.sha256].join() && body.fileList.every((oneFile) => oneFile.address.startsWith(`${BASE_IRI}${CURRENT_PATH}`));
const namesShapesFile = (body) => body.fileList.length === 1 && body.fileList[0].sha256 === currentRow.shapesFile.sha256;
const SHAPES_FRAGMENT = `#rdf/${shapesTermNameList[0]}`;
const TABLE_CASE_LIST = [
	...['ontologies/dme', CURRENT_PATH].flatMap((edcPath) => [
		{ edcPath, acceptText: TURTLE, judge: isFile(ontologyBytes, /^text\/turtle/) },
		{ edcPath, acceptText: undefined, judge: isJson(namesBothFiles) },
		{ edcPath, acceptText: BROWSER, judge: isFile(pageBytes, /^text\/html/) },
		{ edcPath: `${edcPath}/shapes`, acceptText: TURTLE, judge: isFile(shapesBytes, /^text\/turtle/) },
		{ edcPath: `${edcPath}/shapes`, acceptText: undefined, judge: isJson(namesShapesFile) },
		{ edcPath: `${edcPath}/shapes`, acceptText: BROWSER, judge: isSeeOther(`/edc/${edcPath}${SHAPES_FRAGMENT}`) },
		{ edcPath: `${edcPath}?format=turtle`, acceptText: BROWSER, judge: isFile(ontologyBytes, /^text\/turtle/) },
		{ edcPath: `${edcPath}?format=json`, acceptText: BROWSER, judge: isJson(namesBothFiles) },
		{ edcPath, method: 'HEAD', acceptText: TURTLE, judge: ({ httpStatus, headerByName, bodyBytes }) => httpStatus === 200 && bodyBytes.length === 0 && headerByName['content-length'] === String(ontologyBytes.length) },
	]),
	{ edcPath: 'Meaning', acceptText: TURTLE, judge: isSeeOther('/edc/ontologies/dme') },
	{ edcPath: 'Meaning', acceptText: undefined, judge: isJson((body) => body.term === `${BASE_IRI}Meaning` && body.label === 'Meaning' && /^One idea, addressed by a set/.test(body.definition) && body.definedIn.address === `${BASE_IRI}ontologies/dme` && body.element === `${BASE_IRI}EDUcoreDmeOntology/${dmeRow.currentVersion}/edc:Meaning`) },
	{ edcPath: 'Meaning', acceptText: BROWSER, judge: isSeeOther('/edc/ontologies/dme#rdf/Meaning') },
	{ edcPath: 'Meaning?format=turtle', acceptText: BROWSER, judge: isSeeOther('/edc/ontologies/dme?format=turtle') },
	{ edcPath: 'Meaning', method: 'HEAD', acceptText: BROWSER, judge: isSeeOther('/edc/ontologies/dme#rdf/Meaning') },
	{ edcPath: 'MeaningShape', acceptText: TURTLE, judge: isSeeOther('/edc/ontologies/dme/shapes') },
	{ edcPath: 'MeaningShape', acceptText: BROWSER, judge: isSeeOther('/edc/ontologies/dme#rdf/MeaningShape') },
	{ edcPath: 'bestMatch', acceptText: TURTLE, judge: ({ httpStatus }) => httpStatus === 406 },
	{ edcPath: 'bestMatch', method: 'HEAD', judge: ({ httpStatus }) => httpStatus === 405 },
];
const REFUSED_ADDRESS_LIST = [
	{ edcPath: 'ontologies/noSuch', errorPattern: /no published ontology is named 'noSuch'/ },
	{ edcPath: 'ontologies/noSuch/shapes', errorPattern: /no published ontology is named 'noSuch'/ },
	{ edcPath: 'ontologies/dme/0.3', errorPattern: /'dme' has no published version '0\.3'; it has 0\.4/ },
	{ edcPath: 'ontologies/dme/0.3/shapes', errorPattern: /'dme' has no published version '0\.3'/ },
	{ edcPath: 'NoSuchThing', errorPattern: /no published ontology defines a term 'NoSuchThing'/ },
	{ edcPath: 'meaning', errorPattern: /defines a term 'meaning'/ }, // the case of a letter is part of a name
	{ edcPath: 'constructor', errorPattern: /defines a term 'constructor'/ },
];

// the addresses that must not move: JSON and page
const UNMOVED_PATH_LIST = [
	...VOCABULARY_TERM_NAME_LIST,
	`EDUcoreDmeOntology/${dmeRow.currentVersion}/edc:Meaning`,
	'CEDS/14.0.0.0/ceds:P000033',
	'JEDx/1.0.0/jedx:MilitaryServiceType/dischargeDate',
	'CEDStandards/hub/14.0.0.0/ab39501d8fb28c316fc72ba39c1658cc369796ffd35ec2a4a446e5eb0e0c013d',
	'layer/jev',
	'agent/org/educore',
	'registry/layers',
	'layer/noSuchLayer',
	'JEDx/1.0.0/jedx:NoSuchType/noSuchField',
	'',
];

const startServer = (forgePath, serverPath, done) => startEdcServer({ serverPath, educoreForgeCodePath: forgePath, uriContractFilePath }, done);

const runFaultGates = ({ edcUri, readTurtleText }) => {
	const openWith = ({ registryEdit, fileEditByField = {} }) => {
		const plantedDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ontologyLibraryFault-'));
		fs.mkdirSync(path.join(plantedDirPath, 'v'), { recursive: true });
		const versionRow = JSON.parse(JSON.stringify({ ...currentRow, directoryPath: 'v' }));
		['ontologyFile', 'shapesFile', 'pageFile'].forEach((fieldName) => {
			const { editText, isRehashed } = fileEditByField[fieldName] || {};
			const writtenBytes = editText === undefined ? bytesOf(fieldName) : Buffer.from(editText(bytesOf(fieldName).toString('utf8')), 'utf8');
			fs.writeFileSync(path.join(plantedDirPath, 'v', versionRow[fieldName].fileName), writtenBytes);
			versionRow[fieldName].sha256 = isRehashed ? require('crypto').createHash('sha256').update(writtenBytes).digest('hex') : versionRow[fieldName].sha256;
		});
		const plantedRegistry = { ontologyList: [{ ...dmeRow, versionList: [versionRow] }] };
		const registryFilePath = path.join(plantedDirPath, 'ontologyRegistry.json');
		fs.writeFileSync(registryFilePath, JSON.stringify(registryEdit === undefined ? plantedRegistry : registryEdit(plantedRegistry)));
		return openOntologyLibrary({ ontologyRegistryFilePath: registryFilePath, readTurtleText, edcUri });
	};
	const appended = (turtleText) => ({ editText: (text) => `${text}\n${turtleText}\n`, isRehashed: true });
	ok('library: the files as published open (the pair of every fault below)', openWith({}).refusalText === undefined, openWith({}).refusalText);
	const FAULT_CASE_LIST = [
		{ faultName: 'one byte of the ontology changed', fileEditByField: { ontologyFile: { editText: (text) => `${text} ` } }, expectedPattern: /educoreOntology\.ttl has sha256 .* never change/ },
		{ faultName: 'one byte of the page changed', fileEditByField: { pageFile: { editText: (text) => `${text} ` } }, expectedPattern: /educoreOntologyViewer\.html has sha256/ },
		{ faultName: 'the registry calls it another version', registryEdit: (registry) => JSON.parse(JSON.stringify(registry).split(`"${dmeRow.currentVersion}"`).join('"9.9"')), expectedPattern: /states version <.*0\.4>, and the registry publishes it as <.*9\.9>/ },
		{ faultName: 'the registry calls it another ontology', registryEdit: (registry) => JSON.parse(JSON.stringify(registry).replace('"ontologyName":"dme"', '"ontologyName":"zz"')), expectedPattern: /says it is <.*ontologies\/dme>, and it is published as <.*ontologies\/zz>/ },
		{ faultName: 'the current version is not listed', registryEdit: (registry) => ({ ontologyList: [{ ...registry.ontologyList[0], currentVersion: '0.5' }] }), expectedPattern: /is '0\.5', and lists no such version/ },
		{ faultName: 'a term in both files', fileEditByField: { shapesFile: appended('edc:Meaning a edc:ZzThing .') }, expectedPattern: /'Meaning' is defined in both/ },
		{ faultName: 'a term named as another address', fileEditByField: { ontologyFile: appended('edc:manifests a owl:Class .') }, expectedPattern: /does not read as a term \(it is a 'manifestList'\)/ },
		{ faultName: 'a term with two labels', fileEditByField: { ontologyFile: appended('edc:Meaning rdfs:label "Second"@en .') }, expectedPattern: /states 2 texts for its label/ },
		{ faultName: 'Turtle the reader does not read', fileEditByField: { ontologyFile: appended('edc:ZzThing edc:zz [ a owl:Class ] .') }, expectedPattern: /blank node property list/ },
	];
	FAULT_CASE_LIST.forEach(({ faultName, expectedPattern, ...plant }) => {
		const opened = openWith(plant);
		ok(`library FAULT: ${faultName} is refused by name`, expectedPattern.test(String(opened.refusalText)) && opened.ontologyReader === undefined, opened.refusalText);
	});
	// a refusing library closes the ontology addresses only: the adapter opens, says why, and every other address is routed as it was
	const plantedRegistryFilePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ontologyLibraryAbsent-')), 'ontologyRegistry.json');
	const adapterWithout = openForgeAdapter({ configValues: process.global.getConfig('edc-resolver'), ontologyRegistryFilePath: plantedRegistryFilePath });
	ok('library refused: the adapter still opens, and holds the refusal for the 503', adapterWithout.refusalText === undefined && adapterWithout.ontologyLibrary.isAbsent === undefined && /ontologyRegistry\.json is absent/.test(adapterWithout.ontologyLibrary.refusalText));
	ok('library refused: an older vocabulary term is routed as it was', adapterWithout.routeFor('/bestMatch').routeName === 'inProcess' && adapterWithout.routeFor('/Meaning').routeName === 'ontologyAddress');
	const added = openWith({ fileEditByField: { ontologyFile: appended('edc:ZzAddedTerm a owl:Class .') } });
	let addedTerm;
	added.ontologyReader.ontologyTermFor({ ontologyTermName: 'ZzAddedTerm' }, (readError, found) => { addedTerm = found; });
	ok('library: a term added to the Turtle answers with no list edited anywhere', addedTerm !== null && addedTerm.label === null, added.refusalText);
};

// no caller takes an invented term for a real one; each asked the question it asks
const runInventedTermGates = (forgeAdapter) => {
	const opened = forgeAdapter.openStoreReadHandle();
	const uriMinter = uriMinterFor({ edcUri: forgeAdapter.edcUri, storeHandle: opened.storeHandle, manifestLabel: '', standardVersionByName: { EDUcoreDmeOntology: dmeRow.currentVersion } });
	const mintedFor = (stableId) => uriMinter.uriForNode({ stableId, standardName: 'EDUcoreDmeOntology' });
	ok('invented term: uriMinter gives it no URI, as a CURIE or as an address', ['edc:NoSuchThing', `${BASE_IRI}NoSuchThing`].every((stableId) => mintedFor(stableId).uri === undefined && mintedFor(stableId).absentReason === 'notInManifestStore'), JSON.stringify(mintedFor('edc:NoSuchThing')));
	ok('real term: uriMinter gives it its long form', mintedFor('edc:Meaning').uri === `${BASE_IRI}EDUcoreDmeOntology/${dmeRow.currentVersion}/edc:Meaning`, JSON.stringify(mintedFor('edc:Meaning')));
	ok('invented term: a standards query reads it as no element, so it is looked up as sent', ['edc:NoSuchThing', `${BASE_IRI}NoSuchThing`].every((inputText) => forgeAdapter.edcUri.elementStableIdOfSpelling(inputText) === inputText && forgeAdapter.edcUri.parse(inputText).kind !== 'element'));
};

if (educoreForgeCodePath === undefined || !fs.existsSync(educoreForgeCodePath) || !fs.existsSync(uriContractFilePath)) {
	console.log(`  SKIP: ontology-addresses-forge: no forge at ${educoreForgeCodePath} or no store at ${uriContractFilePath}; this test proved nothing`);
	process.exit(0);
}
startServer(educoreForgeCodePath, SERVER_PATH, (startError, edcServer) => {
	if (startError) {
		console.log(`  FAIL: the server would not start: ${startError}`);
		process.exit(1);
	}
	const forgeAdapter = openForgeAdapter({ configValues: process.global.getConfig('edc-resolver') }); // as the standards query core opens it: no ontologies
	if (forgeAdapter.refusalText) {
		console.log(`  FAIL: the forge adapter would not open: ${forgeAdapter.refusalText}`);
		process.exit(1);
	}
	if (!forgeAdapter.edcUri.KIND_LIST.includes('ontologyTerm')) {
		console.log(`  SKIP: ontology-addresses-forge: the forge at ${educoreForgeCodePath} has no ontology kinds; give EDUCORE_FORGE_CODE_PATH`);
		process.exit(0);
	}
	const finish = () => edcServer.stop(() => {
		console.log(`ontology-addresses-forge: ${passedCount} passed, ${failedCount} failed`);
		process.exit(failedCount === 0 ? 0 : 1);
	});
	ok('the server started with the ontologies open', edcServer.errorTextList.every((oneText) => !/ontolog/i.test(oneText)) && edcServer.statusTextList.some((oneText) => new RegExp(`ontologies dme ${dmeRow.currentVersion}; ${ontologyTermNameList.length + shapesTermNameList.length} terms`).test(oneText)), JSON.stringify([edcServer.errorTextList, edcServer.statusTextList]));

	const runTable = (next) => inOrder(TABLE_CASE_LIST, (oneCase, oneDone) => edcServer.ask(oneCase, (answered) => {
		ok(`table: ${oneCase.method || 'GET'} ${oneCase.edcPath} as ${oneCase.acceptText === BROWSER ? 'a browser' : oneCase.acceptText || 'no preference'}`, oneCase.judge(answered), `${answered.httpStatus} ${answered.headerByName.location || ''} ${answered.bodyBytes.toString('utf8').slice(0, 200)}`);
		oneDone();
	}), next);

	const runEveryTerm = (next) => {
		const faultList = [];
		const countByKind = {};
		const termRowList = ontologyTermNameList.map((termName) => ({ termName, definingPath: 'ontologies/dme' })).concat(shapesTermNameList.map((termName) => ({ termName, definingPath: 'ontologies/dme/shapes' })));
		inOrder(termRowList, ({ termName, definingPath }, oneDone) => edcServer.ask({ edcPath: termName }, (jsonAnswered) => {
			const body = jsonOf(jsonAnswered);
			countByKind[body.kind] = (countByKind[body.kind] || 0) + 1;
			if (VOCABULARY_TERM_NAME_LIST.includes(termName)) {
				if (jsonAnswered.httpStatus !== 200 || body.kind !== 'vocabularyTerm') { faultList.push(termName); }
				oneDone();
				return;
			}
			edcServer.ask({ edcPath: termName, acceptText: TURTLE }, (turtleAnswered) => edcServer.ask({ edcPath: termName, acceptText: BROWSER }, (pageAnswered) => {
				const isRight = jsonAnswered.httpStatus === 200 && body.kind === 'ontologyTerm' && body.term === `${BASE_IRI}${termName}` && body.definedIn.address === `${BASE_IRI}${definingPath}`
					&& isSeeOther(`/edc/${definingPath}`)(turtleAnswered) && isSeeOther(`/edc/ontologies/dme#rdf/${termName}`)(pageAnswered)
					&& forgeAdapter.edcUri.parse(body.element).partByName.elementStableId === `edc:${termName}`;
				if (!isRight) { faultList.push(termName); }
				oneDone();
			}));
		}), () => {
			ok(`every term: all ${termRowList.length} the two files state answer, in three forms`, termRowList.length > 0 && faultList.length === 0, faultList.slice(0, 10).join(', '));
			ok(`every term: ${VOCABULARY_TERM_NAME_LIST.length} are the older vocabulary terms and the rest are ontology terms`, countByKind.vocabularyTerm === VOCABULARY_TERM_NAME_LIST.length && countByKind.ontologyTerm === termRowList.length - VOCABULARY_TERM_NAME_LIST.length, JSON.stringify(countByKind));
			next();
		});
	};

	const runRefusals = (next) => inOrder(REFUSED_ADDRESS_LIST.flatMap((oneAddress) => [undefined, BROWSER, TURTLE].map((acceptText) => ({ ...oneAddress, acceptText }))), ({ edcPath, acceptText, errorPattern }, oneDone) => edcServer.ask({ edcPath, acceptText }, ({ httpStatus, headerByName, bodyBytes }) => {
		const bodyText = bodyBytes.toString('utf8').replace(/&#39;/g, "'");
		ok(`refused by name: ${edcPath} as ${acceptText === BROWSER ? 'a browser' : acceptText || 'no preference'}`, httpStatus === 404 && headerByName.location === undefined && errorPattern.test(bodyText) && new RegExp(acceptText === BROWSER ? '^text/html' : '^application/json').test(headerByName['content-type']), `${httpStatus} ${bodyText.slice(0, 250)}`);
		oneDone();
	}), () => edcServer.ask({ edcPath: 'Meaning?page=2' }, ({ httpStatus }) => {
		ok('a query a term does not take is refused, as on every other address', httpStatus === 400, String(httpStatus));
		next();
	}));

	const runCopies = (next) => {
		// The authoring copy must be this one byte for byte. The forge's snapshot is FROZEN: the live graphs were built from it, so its bytes and hashes never move, not even for
		// a comment line corrected here before publication. What must agree with it is what the files STATE, so those two are compared triple by triple.
		const { readTurtleText } = require(path.join(educoreForgeCodePath, 'lib', 'turtle-reader', 'turtle-reader'));
		const statementListOf = (turtleBytes) => readTurtleText({ turtleText: turtleBytes.toString('utf8'), sourceFileName: 'compared copy' }).tripleList.map(({ subjectTerm, predicateIri, objectTerm }) => JSON.stringify([subjectTerm, predicateIri, objectTerm])).sort();
		const statesTheSame = (leftBytes, rightBytes) => { const leftList = statementListOf(leftBytes); return leftList.length > 0 && leftList.join('\n') === statementListOf(rightBytes).join('\n'); };
		const copyRowList = [
			{ copyDirPath: path.join(systemDirPath, '..', 'management', 'zNotesPlansDocs', `educoreOntology-v${dmeRow.currentVersion}`), ruleText: 'the authoring copy, byte for byte', agrees: (leftBytes, rightBytes) => leftBytes.equals(rightBytes) },
			{ copyDirPath: path.join(educoreForgeCodePath, 'forges', 'educoredmeontology', 'assets', 'standardSourceData', '02'), ruleText: 'the forge\'s frozen snapshot, statement for statement', agrees: statesTheSame },
		];
		copyRowList.forEach(({ copyDirPath, ruleText, agrees }) => {
			if (!fs.existsSync(copyDirPath)) {
				console.log(`  not here, so not compared: ${copyDirPath}`);
				return;
			}
			['ontologyFile', 'shapesFile'].forEach((fieldName) => ok(`copies: ${currentRow[fieldName].fileName} agrees with ${ruleText}`, agrees(fs.readFileSync(path.join(copyDirPath, currentRow[fieldName].fileName)), bytesOf(fieldName))));
		});
		ok('copies: one more statement is seen as a difference (the comparison can fail)', !statesTheSame(ontologyBytes, Buffer.concat([ontologyBytes, Buffer.from('\nedc:ZzAdded a owl:Class .\n')])));
		next();
	};

	const runUnmoved = (next) => {
		const baselineForgePath = process.env.EDC_BASELINE_FORGE_CODE_PATH;
		if (baselineForgePath === undefined) {
			console.log('  not asked: the comparison with an older forge and server (EDC_BASELINE_FORGE_CODE_PATH, EDC_BASELINE_SERVER_PATH)');
			next();
			return;
		}
		startServer(baselineForgePath, process.env.EDC_BASELINE_SERVER_PATH || SERVER_PATH, (baselineError, baselineServer) => startServer(baselineForgePath, SERVER_PATH, (olderForgeError, olderForgeServer) => {
			ok('the baseline servers start', !baselineError && !olderForgeError, baselineError || olderForgeError);
			const formList = [{}, { acceptText: BROWSER }, { acceptText: TURTLE }, { method: 'HEAD' }, { method: 'POST' }];
			const sameAnswer = (leftAnswer, rightAnswer) => leftAnswer.httpStatus === rightAnswer.httpStatus && leftAnswer.headerByName['content-type'] === rightAnswer.headerByName['content-type'] && leftAnswer.headerByName['content-length'] === rightAnswer.headerByName['content-length'] && leftAnswer.bodyBytes.equals(rightAnswer.bodyBytes);
			inOrder(UNMOVED_PATH_LIST.flatMap((edcPath) => formList.map((oneForm) => ({ edcPath, ...oneForm }))), (request, oneDone) => baselineServer.ask(request, (baselineAnswer) => edcServer.ask(request, (answered) => {
				ok(`unmoved: ${request.method || 'GET'} /${request.edcPath} (${baselineAnswer.httpStatus}) as ${request.acceptText === BROWSER ? 'a browser' : request.acceptText || 'no preference'}`, sameAnswer(baselineAnswer, answered), `${answered.httpStatus} ${answered.bodyBytes.toString('utf8').slice(0, 200)}`);
				oneDone();
			})), () => inOrder(UNMOVED_PATH_LIST.concat(['scheme', 'Meaning', 'NoSuchThing', 'ontologies/dme', CURRENT_PATH, 'ontologies/dme/shapes']).flatMap((edcPath) => formList.map((oneForm) => ({ edcPath, ...oneForm }))), (request, oneDone) => baselineServer.ask(request, (baselineAnswer) => olderForgeServer.ask(request, (answered) => {
				ok(`older forge, this server: ${request.method || 'GET'} /${request.edcPath} (${baselineAnswer.httpStatus}) unchanged`, sameAnswer(baselineAnswer, answered), `${answered.httpStatus} ${answered.bodyBytes.toString('utf8').slice(0, 200)}`);
				oneDone();
			})), () => baselineServer.stop(() => olderForgeServer.stop(next))));
		}));
	};

	runTable(() => runEveryTerm(() => runRefusals(() => runCopies(() => {
		runFaultGates({ edcUri: forgeAdapter.edcUri, readTurtleText: require(path.join(educoreForgeCodePath, 'lib', 'turtle-reader', 'turtle-reader')).readTurtleText });
		runInventedTermGates(forgeAdapter);
		runUnmoved(finish);
	}))));
});
