'use strict';

// ontologyDelivery — what each form of an ontology address is (ontologyAddresses-121526): the bytes of a published file, or a 303 to the address that has them. PURE.
//
//   answerFormsFor(kind) → { answerFormatList, allowedMethodList }   the forms and methods one kind answers; every kind but the ontology kinds has the forms it always had
//   acceptTokenOf(answerFormat) → what the Accept header calls that form
//   ontologyDeliveryFor({ answerFormat, partByName, answerBody, publicPathPrefix, overrideFormat, ontologyLibrary }) → { httpStatus, contentType, extraHeaderByName, bodyText } | undefined
//       answerBody is the resolver's own 200, so the thing exists; undefined means the JSON body is the answer
// A redirect keeps ?format= when the request had it: without that, a script asking ?format=turtle for a term would land on the JSON of the file.

const TURTLE_CONTENT_TYPE = 'text/turtle; charset=utf-8';
const PAGE_CONTENT_TYPE = 'text/html; charset=utf-8';
const REDIRECT_CONTENT_TYPE = 'text/plain; charset=utf-8';
const SEE_OTHER_HTTP_STATUS = 303;

const PLAIN_ANSWER_FORMS = Object.freeze({ answerFormatList: Object.freeze(['json', 'html']), allowedMethodList: Object.freeze(['GET']) });
const ONTOLOGY_ANSWER_FORMS = Object.freeze({ answerFormatList: Object.freeze(['json', 'html', 'turtle']), allowedMethodList: Object.freeze(['GET', 'HEAD']) });
const ACCEPT_TOKEN_BY_FORMAT = Object.freeze({ json: 'json', html: 'html', turtle: 'text/turtle' });

const publishedFile = ({ fileRole, contentType }) => ({ partByName, ontologyLibrary }) => ({ httpStatus: 200, contentType, extraHeaderByName: {}, bodyText: ontologyLibrary.publishedFileFor({ ...partByName, fileRole }) });

const seeOther = (targetOf) => (deliveryContext) => {
	const { publicPathPrefix, overrideFormat } = deliveryContext;
	const { targetPath, fragmentText } = targetOf(deliveryContext);
	const targetUrl = `${publicPathPrefix}${targetPath}${overrideFormat === undefined ? '' : `?format=${overrideFormat}`}${fragmentText === undefined ? '' : `#${fragmentText}`}`;
	return { httpStatus: SEE_OTHER_HTTP_STATUS, contentType: REDIRECT_CONTENT_TYPE, extraHeaderByName: { Location: targetUrl }, bodyText: `See ${targetUrl}\n` };
};

// the page's own deep link to one term in its Turtle listing
const pageFragmentOf = (termName) => `rdf/${termName}`;
const ontologyPathOf = ({ ontologyName, ontologyVersion }) => `ontologies/${ontologyName}${ontologyVersion === undefined ? '' : `/${ontologyVersion}`}`;
const DOCUMENT_PATH_SUFFIX_BY_FILE_ROLE = Object.freeze({ ontology: '', shapes: '/shapes' });

const ontologyDocumentDelivery = Object.freeze({
	turtle: publishedFile({ fileRole: 'ontology', contentType: TURTLE_CONTENT_TYPE }),
	html: publishedFile({ fileRole: 'page', contentType: PAGE_CONTENT_TYPE }),
});
const shapesDocumentDelivery = Object.freeze({
	turtle: publishedFile({ fileRole: 'shapes', contentType: TURTLE_CONTENT_TYPE }),
	html: seeOther(({ partByName, ontologyLibrary }) => ({ targetPath: ontologyPathOf(partByName), fragmentText: pageFragmentOf(ontologyLibrary.firstShapesTermNameFor(partByName)) })),
});
const DELIVERY_BY_KIND = Object.freeze({
	ontology: ontologyDocumentDelivery,
	ontologyVersion: ontologyDocumentDelivery,
	ontologyShapes: shapesDocumentDelivery,
	ontologyVersionShapes: shapesDocumentDelivery,
	ontologyTerm: Object.freeze({
		turtle: seeOther(({ answerBody }) => ({ targetPath: `${ontologyPathOf({ ontologyName: answerBody.definedIn.ontologyName })}${DOCUMENT_PATH_SUFFIX_BY_FILE_ROLE[answerBody.definedIn.fileRole]}` })),
		html: seeOther(({ answerBody }) => ({ targetPath: ontologyPathOf({ ontologyName: answerBody.definedIn.ontologyName }), fragmentText: pageFragmentOf(answerBody.termName) })),
	}),
});
const ONTOLOGY_KIND_LIST = Object.freeze(Object.keys(DELIVERY_BY_KIND));

const answerFormsFor = (kind) => (ONTOLOGY_KIND_LIST.includes(kind) ? ONTOLOGY_ANSWER_FORMS : PLAIN_ANSWER_FORMS);
const acceptTokenOf = (answerFormat) => ACCEPT_TOKEN_BY_FORMAT[answerFormat];
const ontologyDeliveryFor = ({ answerFormat, ...deliveryContext }) => {
	const deliveryOf = DELIVERY_BY_KIND[deliveryContext.answerBody.kind][answerFormat];
	return deliveryOf === undefined ? undefined : deliveryOf(deliveryContext);
};

module.exports = { answerFormsFor, acceptTokenOf, ontologyDeliveryFor, ONTOLOGY_KIND_LIST, PLAIN_ANSWER_FORMS };
