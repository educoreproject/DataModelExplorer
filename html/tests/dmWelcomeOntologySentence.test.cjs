#!/usr/bin/env node
'use strict';

// dmWelcomeOntologySentence.test.cjs — EDUcoreDmeOntology finish S3, plan item 4. The DME welcome screen's per-standard line
// (hubMappingTextFor in pages/dm/explorer.vue) reads "the EDUcore model of this graph" for a standard whose card's
// standardKind is 'ontology', never "not mapped to CEDS or CTDL"; a data standard's line is unchanged. The function is cut
// from the page's own script and run with the two names it reads, so the page is tested as written. The second half runs
// dme_list_standards on the bench golden pointer: on a graph holding the ontology its row must carry standardKind 'ontology'
// (the field the page reads).
//
//   node html/tests/dmWelcomeOntologySentence.test.cjs [pathToExplorerVue]

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const explorerVuePath = process.argv[2] || path.join(__dirname, '../pages/dm/explorer.vue');
const dmeSearchFilePath = path.join(__dirname, '../../cli/lib.d/data-model-explorer/dataModelExplorerSearch.js');

let passed = 0;
let failed = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passed++; console.log(`  PASS: ${testName}`); return; }
	failed++;
	console.log(`  FAIL: ${testName}${detailText ? ' — ' + detailText : ''}`);
};
console.log('\n=== S3 the welcome screen names the ontology as the graph\'s own model ===\n');

const pageText = fs.readFileSync(explorerVuePath, 'utf8');
const functionStartIndex = pageText.indexOf('const hubMappingTextFor = ');
const functionEndIndex = pageText.indexOf('\n};\n', functionStartIndex);
const kindDeclarationMatch = pageText.match(/const ONTOLOGY_STANDARD_KIND = [^\n]*\n/);
ok('the page declares hubMappingTextFor', functionStartIndex >= 0 && functionEndIndex > functionStartIndex);
const functionText = `${kindDeclarationMatch ? kindDeclarationMatch[0] : ''}${pageText.slice(functionStartIndex, functionEndIndex + 3)}\nreturn hubMappingTextFor;`;
const hubMappingTextFor = new Function('hubNameList', 'formatCount', functionText)({ value: ['CEDS', 'CTDL'] }, (countNumber) => Number(countNumber).toLocaleString());

const ontologyLineText = hubMappingTextFor({ standardKind: 'ontology', hubMatchEdgeCountByHub: { CEDS: 0, CTDL: 0 } });
ok(`an ontology standard reads "the EDUcore model of this graph" (got "${ontologyLineText}")`, ontologyLineText === 'the EDUcore model of this graph');
ok(`an unmapped data standard still reads "not mapped to CEDS or CTDL"`, hubMappingTextFor({ standardKind: 'dataStandard', hubMatchEdgeCountByHub: { CEDS: 0, CTDL: 0 } }) === 'not mapped to CEDS or CTDL');
ok('a mapped data standard still reads its judged mappings', hubMappingTextFor({ standardKind: 'dataStandard', hubMatchEdgeCountByHub: { CEDS: 1200, CTDL: 3 } }) === '1,200 judged mappings to CEDS, 3 to CTDL');

const listText = execFileSync('node', [dmeSearchFilePath, '-listStandards'], { cwd: path.dirname(dmeSearchFilePath), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const standardList = JSON.parse(listText).standards;
const ontologyRowList = standardList.filter((oneStandard) => oneStandard.standardKind === 'ontology');
const ontologySourceRowList = standardList.filter((oneStandard) => oneStandard.source === 'EDUcoreDmeOntology');
ok(`live: every EDUcoreDmeOntology row carries standardKind 'ontology' (${ontologySourceRowList.length} row(s), ${ontologyRowList.length} ontology row(s))`, ontologySourceRowList.every((oneStandard) => oneStandard.standardKind === 'ontology'));
ok('live: no data standard is read as the graph\'s model', standardList.filter((oneStandard) => hubMappingTextFor(oneStandard) === 'the EDUcore model of this graph').every((oneStandard) => oneStandard.standardKind === 'ontology'));

console.log(`\n=== S3 welcome sentence — Results: ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);
