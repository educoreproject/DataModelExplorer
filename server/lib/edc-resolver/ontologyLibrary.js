'use strict';

// ontologyLibrary — the published ontologies, read once at startup (ontologyAddresses-121526, TQ Q48). It holds each version's three files as bytes, proves each
// against the sha256 in server/data-model/ontologies/ontologyRegistry.json, and reads the TERM LIST FROM THE TURTLE: no list of terms is written down anywhere.
//
//   openOntologyLibrary({ ontologyRegistryFilePath, readTurtleText, edcUri }) → { refusalText } | { ontologyReader, publishedFileFor, firstShapesTermNameFor, summaryText }
//       readTurtleText, edcUri: the forge's own (forgeAdapter hands them in; this module never requires the forge)
//       ontologyReader: the @interface the forge's stubResolver.js states (ontologyEditionFor, ontologyTermFor)
//       publishedFileFor({ ontologyName, ontologyVersion, fileRole: 'ontology' | 'shapes' | 'page' }) → Buffer; ontologyVersion undefined means the current one
//       firstShapesTermNameFor({ ontologyName, ontologyVersion }) → the first term the shapes file states, where the page opens for the rules
//
// It refuses WHOLE, by name, rather than publish part of an ontology: a file absent or changed, a document that does not say it is the version the registry says, a term
// in two files, a term whose name another address already has, a term with two labels, definitions or comments. The caller turns that refusal into a 503 that says it.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH = path.join(__dirname, '..', '..', 'data-model', 'ontologies', 'ontologyRegistry.json');

const REGISTRY_FIELD_NAME_BY_FILE_ROLE = Object.freeze({ ontology: 'ontologyFile', shapes: 'shapesFile', page: 'pageFile' });
const TURTLE_FILE_ROLE_LIST = Object.freeze(['ontology', 'shapes']);
const DOCUMENT_KIND_BY_FILE_ROLE = Object.freeze({ ontology: 'ontology', shapes: 'ontologyShapes' });
// a term's name answers as one of these, or the address scheme gives that name to something else
const TERM_KIND_LIST = Object.freeze(['ontologyTerm', 'vocabularyTerm']);

const RDF_TYPE_IRI = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const OWL_ONTOLOGY_IRI = 'http://www.w3.org/2002/07/owl#Ontology';
const VERSION_IRI_PREDICATE_IRI = 'http://www.w3.org/2002/07/owl#versionIRI';
const PREDICATE_IRI_LIST_BY_DOCUMENT_FIELD = Object.freeze({ title: ['http://purl.org/dc/terms/title'], description: ['http://purl.org/dc/terms/description'] });
const PREDICATE_IRI_LIST_BY_TERM_FIELD = Object.freeze({
	label: ['http://www.w3.org/2000/01/rdf-schema#label', 'http://www.w3.org/2004/02/skos/core#prefLabel'],
	definition: ['http://www.w3.org/2004/02/skos/core#definition'],
	comment: ['http://www.w3.org/2000/01/rdf-schema#comment'],
});

const sha256Of = (fileBytes) => crypto.createHash('sha256').update(fileBytes).digest('hex');

// the one text a subject states for each named field, null where it states none: { textByField } | { refusalText }
const statedTextsOf = ({ tripleList, predicateIriListByField, whatText }) => {
	const statedListByField = Object.keys(predicateIriListByField).reduce((soFar, fieldName) => ({ ...soFar, [fieldName]: tripleList.filter((oneTriple) => predicateIriListByField[fieldName].includes(oneTriple.predicateIri)).map((oneTriple) => oneTriple.objectTerm.lexicalForm) }), {});
	const repeatedFieldName = Object.keys(statedListByField).find((fieldName) => statedListByField[fieldName].length > 1);
	if (repeatedFieldName !== undefined) {
		return { refusalText: `${whatText} states ${statedListByField[repeatedFieldName].length} texts for its ${repeatedFieldName}, and an answer carries one` };
	}
	return { textByField: Object.keys(statedListByField).reduce((soFar, fieldName) => ({ ...soFar, [fieldName]: statedListByField[fieldName].length === 0 ? null : statedListByField[fieldName][0] }), {}) };
};

// one file's bytes, proved against the registry: { fileBytes } | { refusalText }
const provedFileOf = ({ registryDirPath, versionRow, fileRole }) => {
	const fileRow = versionRow[REGISTRY_FIELD_NAME_BY_FILE_ROLE[fileRole]];
	const filePath = path.join(registryDirPath, versionRow.directoryPath, fileRow.fileName);
	if (!fs.existsSync(filePath)) {
		return { refusalText: `${filePath} is absent` };
	}
	const fileBytes = fs.readFileSync(filePath);
	const foundSha256 = sha256Of(fileBytes);
	return foundSha256 === fileRow.sha256 ? { fileBytes } : { refusalText: `${filePath} has sha256 ${foundSha256}, and ontologyRegistry.json says ${fileRow.sha256}: a published version's files never change` };
};

// one Turtle file read into its header and its terms, in the order the file first states them: { headerTripleList, termList } | { refusalText }
const turtleFactsOf = ({ fileBytes, fileName, expectedHeaderIri, readTurtleText, edcUri }) => {
	const turtle = readTurtleText({ turtleText: fileBytes.toString('utf8'), sourceFileName: fileName });
	if (turtle.refusalText !== undefined) {
		return { refusalText: turtle.refusalText };
	}
	const tripleListBySubjectIri = new Map();
	turtle.tripleList.filter((oneTriple) => oneTriple.subjectTerm.termKind === 'iri').forEach((oneTriple) => {
		const { iri } = oneTriple.subjectTerm;
		tripleListBySubjectIri.set(iri, (tripleListBySubjectIri.get(iri) || []).concat(oneTriple));
	});
	const headerIriList = Array.from(tripleListBySubjectIri.keys()).filter((subjectIri) => tripleListBySubjectIri.get(subjectIri).some((oneTriple) => oneTriple.predicateIri === RDF_TYPE_IRI && oneTriple.objectTerm.iri === OWL_ONTOLOGY_IRI));
	if (headerIriList.length !== 1 || headerIriList[0] !== expectedHeaderIri) {
		return { refusalText: `${fileName} says it is <${headerIriList.join('>, <')}>, and it is published as <${expectedHeaderIri}>` };
	}
	const { baseIri } = edcUri.URI_SCHEME;
	const termList = [];
	for (const subjectIri of tripleListBySubjectIri.keys()) {
		if (!subjectIri.startsWith(baseIri) || subjectIri === expectedHeaderIri) {
			continue;
		}
		const parsed = edcUri.parse(subjectIri);
		if (parsed.error || !TERM_KIND_LIST.includes(parsed.kind)) {
			return { refusalText: `${fileName} defines <${subjectIri}>, which the address scheme does not read as a term (${parsed.error || `it is a '${parsed.kind}'`})` };
		}
		const stated = statedTextsOf({ tripleList: tripleListBySubjectIri.get(subjectIri), predicateIriListByField: PREDICATE_IRI_LIST_BY_TERM_FIELD, whatText: `${fileName}: <${subjectIri}>` });
		if (stated.refusalText !== undefined) {
			return stated;
		}
		termList.push({ termName: subjectIri.slice(baseIri.length), ...stated.textByField });
	}
	return { headerTripleList: tripleListBySubjectIri.get(expectedHeaderIri), termList };
};

// one version, whole: { edition } | { refusalText }
const editionOf = ({ registryDirPath, ontologyRow, versionRow, readTurtleText, edcUri }) => {
	const { ontologyName, standardName, currentVersion } = ontologyRow;
	const { ontologyVersion } = versionRow;
	const fileBytesByRole = {};
	const turtleFactsByRole = {};
	for (const fileRole of Object.keys(REGISTRY_FIELD_NAME_BY_FILE_ROLE)) {
		const proved = provedFileOf({ registryDirPath, versionRow, fileRole });
		if (proved.refusalText !== undefined) {
			return proved;
		}
		fileBytesByRole[fileRole] = proved.fileBytes;
	}
	for (const fileRole of TURTLE_FILE_ROLE_LIST) {
		const minted = edcUri.mint({ kind: DOCUMENT_KIND_BY_FILE_ROLE[fileRole], ontologyName });
		if (minted.error) {
			return { refusalText: minted.error };
		}
		const turtleFacts = turtleFactsOf({ fileBytes: fileBytesByRole[fileRole], fileName: versionRow[REGISTRY_FIELD_NAME_BY_FILE_ROLE[fileRole]].fileName, expectedHeaderIri: minted.uri, readTurtleText, edcUri });
		if (turtleFacts.refusalText !== undefined) {
			return turtleFacts;
		}
		turtleFactsByRole[fileRole] = turtleFacts;
	}
	const ontologyFileName = versionRow.ontologyFile.fileName;
	const versionIri = edcUri.mint({ kind: 'ontologyVersion', ontologyName, ontologyVersion }).uri;
	const statedVersionIriList = turtleFactsByRole.ontology.headerTripleList.filter((oneTriple) => oneTriple.predicateIri === VERSION_IRI_PREDICATE_IRI).map((oneTriple) => oneTriple.objectTerm.iri);
	if (statedVersionIriList.length !== 1 || statedVersionIriList[0] !== versionIri) {
		return { refusalText: `${ontologyFileName} states version <${statedVersionIriList.join('>, <')}>, and the registry publishes it as <${versionIri}>` };
	}
	const documentStated = statedTextsOf({ tripleList: turtleFactsByRole.ontology.headerTripleList, predicateIriListByField: PREDICATE_IRI_LIST_BY_DOCUMENT_FIELD, whatText: `${ontologyFileName}: its header` });
	if (documentStated.refusalText !== undefined) {
		return documentStated;
	}
	const ontologyTermNameSet = new Set(turtleFactsByRole.ontology.termList.map((oneTerm) => oneTerm.termName));
	const twiceDefined = turtleFactsByRole.shapes.termList.find((oneTerm) => ontologyTermNameSet.has(oneTerm.termName));
	if (twiceDefined !== undefined) {
		return { refusalText: `'${twiceDefined.termName}' is defined in both Turtle files of ${ontologyName} ${ontologyVersion}, so no one file defines it` };
	}
	const fileFactsOf = (fileRole) => {
		const { fileName, sha256 } = versionRow[REGISTRY_FIELD_NAME_BY_FILE_ROLE[fileRole]];
		return { fileName, sha256, byteCount: fileBytesByRole[fileRole].length, termCount: turtleFactsByRole[fileRole].termList.length };
	};
	return {
		edition: {
			editionFacts: Object.freeze({
				ontologyName,
				ontologyVersion,
				currentVersion,
				versionList: ontologyRow.versionList.map((oneVersionRow) => oneVersionRow.ontologyVersion),
				...documentStated.textByField,
				standardName,
				ontologyFile: fileFactsOf('ontology'),
				shapesFile: fileFactsOf('shapes'),
			}),
			fileBytesByRole,
			termFactsList: TURTLE_FILE_ROLE_LIST.flatMap((fileRole) => turtleFactsByRole[fileRole].termList.map(({ termName, label, definition, comment }) => ({ termName, termFacts: Object.freeze({ ontologyName, ontologyVersion, standardName, fileRole, fileName: versionRow[REGISTRY_FIELD_NAME_BY_FILE_ROLE[fileRole]].fileName, label, definition, comment }) }))),
			firstShapesTermName: turtleFactsByRole.shapes.termList[0].termName,
		},
	};
};

const openOntologyLibrary = ({ ontologyRegistryFilePath, readTurtleText, edcUri }) => {
	const refusal = (refusalText) => ({ refusalText: `${moduleName}: the published ontologies cannot be answered: ${refusalText}` });
	if (!fs.existsSync(ontologyRegistryFilePath)) {
		return refusal(`${ontologyRegistryFilePath} is absent`);
	}
	const { ontologyList } = JSON.parse(fs.readFileSync(ontologyRegistryFilePath, 'utf8'));
	const registryDirPath = path.dirname(ontologyRegistryFilePath);
	const ontologyByName = new Map();
	const termFactsByName = new Map();
	for (const ontologyRow of ontologyList) {
		const editionByVersion = new Map();
		for (const versionRow of ontologyRow.versionList) {
			const read = editionOf({ registryDirPath, ontologyRow, versionRow, readTurtleText, edcUri });
			if (read.refusalText !== undefined) {
				return refusal(read.refusalText);
			}
			editionByVersion.set(versionRow.ontologyVersion, read.edition);
		}
		const currentEdition = editionByVersion.get(ontologyRow.currentVersion);
		if (currentEdition === undefined) {
			return refusal(`ontologyRegistry.json says the current version of '${ontologyRow.ontologyName}' is '${ontologyRow.currentVersion}', and lists no such version`);
		}
		// a term's short address names no version, so it answers from the current one
		for (const { termName, termFacts } of currentEdition.termFactsList) {
			if (termFactsByName.has(termName)) {
				return refusal(`'${termName}' is defined by both '${termFactsByName.get(termName).ontologyName}' and '${ontologyRow.ontologyName}'`);
			}
			termFactsByName.set(termName, termFacts);
		}
		ontologyByName.set(ontologyRow.ontologyName, { currentVersion: ontologyRow.currentVersion, editionByVersion });
	}

	const editionFor = ({ ontologyName, ontologyVersion }) => {
		const held = ontologyByName.get(ontologyName);
		return held === undefined ? undefined : held.editionByVersion.get(ontologyVersion === undefined ? held.currentVersion : ontologyVersion);
	};

	return {
		ontologyReader: {
			ontologyEditionFor: (editionAddress, callback) => {
				const edition = editionFor(editionAddress);
				callback('', edition === undefined ? null : edition.editionFacts);
			},
			ontologyTermFor: ({ ontologyTermName }, callback) => callback('', termFactsByName.has(ontologyTermName) ? termFactsByName.get(ontologyTermName) : null),
		},
		publishedFileFor: ({ fileRole, ...editionAddress }) => editionFor(editionAddress).fileBytesByRole[fileRole],
		firstShapesTermNameFor: (editionAddress) => editionFor(editionAddress).firstShapesTermName,
		summaryText: Array.from(ontologyByName.entries()).map(([ontologyName, { currentVersion }]) => `${ontologyName} ${currentVersion}`).join(', ').concat(`; ${termFactsByName.size} terms`),
	};
};

module.exports = { openOntologyLibrary, PUBLISHED_ONTOLOGY_REGISTRY_FILE_PATH, moduleName };
