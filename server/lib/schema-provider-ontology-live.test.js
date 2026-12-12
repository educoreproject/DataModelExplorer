#!/usr/bin/env node
'use strict';

// schema-provider-ontology-live.test.js — EDUcoreDmeOntology finish S3, plan item 3, LIVE against the bench golden pointer, READ
// session. getSchema's passage "The EDUcore DME ontology" is present exactly when a live StandardDefinition says 'ontology',
// names that card's sourceKey, and lists every live role of it; a graph without such a card (the demo copy) gets no passage
// and no ontology inventory group.
//
//   node server/lib/schema-provider-ontology-live.test.js [pathToSchemaProvider]

process.global = { xLog: { status: () => {}, error: () => {}, verbose: () => {} } };
const schemaProvider = require(process.argv[2] || './schema-provider');
const { resolveContainerConnection } = require('../data-model/lib/user-graph/container-connection-resolver');
const { readGoldenContainerName } = require('../test/lib/goldenContainerName');
const neo4jGen = require('../data-model/lib/neo4j-instance/neo4j-instance')({ unused: true });

const ONTOLOGY_ROLE_CYPHER = "MATCH (card:StandardDefinition {standardKind: 'ontology'}) OPTIONAL MATCH (n:ForgedNode {_source: card.sourceKey}) RETURN card.sourceKey AS sourceKey, collect(DISTINCT n.role) AS roleList";

let passed = 0;
let failed = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passed++; console.log(`  PASS: ${testName}`); return; }
	failed++;
	console.log(`  FAIL: ${testName}${detailText ? ' — ' + detailText : ''}`);
};
const goldenContainerName = readGoldenContainerName();
console.log(`\n=== S3 getSchema's ontology passage follows the live cards (${goldenContainerName}) ===\n`);

const connection = resolveContainerConnection(goldenContainerName);
neo4jGen.initDatabaseInstance({ neo4jBoltUri: connection.boltUri, neo4jUser: connection.user, neo4jPassword: connection.password, readOnly: true, queryTimeoutMs: 60000 }, (initError, neo4jDb) => {
	if (initError) { console.error(initError); process.exit(1); }
	neo4jDb.runQuery(ONTOLOGY_ROLE_CYPHER, {}, (cardError, ontologyRowList) => {
		if (cardError) { console.error(cardError); process.exit(1); }
		schemaProvider({ neo4jDb })((schemaError, schemaText) => {
			const text = `${schemaText}`;
			const passageText = text.includes('## The EDUcore DME ontology') ? text.split('## The EDUcore DME ontology')[1].split('\n## ')[0] : '';
			ok(`renders (${schemaError || 'no error'})`, !schemaError && typeof schemaText === 'string');
			if (ontologyRowList.length === 0) {
				ok('no ontology card: no ontology passage', !passageText);
				ok('no ontology card: no ontology inventory group', !text.includes('### EDUcore DME ontology'));
			} else {
				ok(`${ontologyRowList.length} ontology card(s): the passage is present`, !!passageText);
				ontologyRowList.forEach(({ sourceKey, roleList }) => {
					ok(`it names ${sourceKey}`, passageText.includes(`\`_source\` ${sourceKey}`));
					ok(`it lists every live role of ${sourceKey} (${roleList.join(', ')})`, roleList.length > 0 && roleList.every((roleName) => passageText.includes(`${roleName} (`)));
				});
				ok('its labels have their own inventory group', text.includes('### EDUcore DME ontology'));
			}
			neo4jDb.close();
			console.log(`\n=== S3 ontology passage — Results: ${passed} passed, ${failed} failed ===\n`);
			process.exit(failed > 0 ? 1 : 0);
		});
	});
});
