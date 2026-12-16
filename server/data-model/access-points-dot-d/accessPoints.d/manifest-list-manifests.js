#!/usr/bin/env node
'use strict';
// @concept: [[ManifestEditor]]
// @concept: [[AccessPointPattern]]

// manifest-list-manifests — REFUSES BY NAME (dmeOffOldForge-121626). It used to shell out to educoreForge's manifestEditor through lib/educoreforge-cli-bridge.js;
// the website no longer runs any educoreForge code, so every call answers the refusal in lib/manifestEditorUnavailable.json. The endpoint
// answers it as it answers any access point error. The admin page's manifest editor tab says the same, and the editor's component and store
// are kept for the rebuild on educoreForge's graphBuilder.

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');
const MANIFEST_EDITOR_UNAVAILABLE = require('../../../lib/manifestEditorUnavailable.json');

//START OF moduleFunction() ============================================================

const moduleFunction = function ({ dotD }) {
	const serviceFunction = (requestData, callback) => {
		const done = typeof requestData === 'function' ? requestData : callback;
		done(`${moduleName}: ${MANIFEST_EDITOR_UNAVAILABLE.refusalText}`, {});
	};

	dotD.logList.push(moduleName);
	dotD.library.add(moduleName, serviceFunction);
	return {};
};

//END OF moduleFunction() ============================================================

module.exports = moduleFunction;
