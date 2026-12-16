'use strict';
// address-reader-file.test.js — what the website's own address reader (server/lib/edc-resolver/addressReader, dmeOffOldForge-121626) accepts and refuses
// in an address file, on small scratch files built from addressFileReadRules.json; no real store, no graph, so it runs on GitHub.
//   1. THE TOLERANT RULE: a file with every table, column and index the reader reads opens; extra tables, columns and indexes are ignored;
//      a missing column, table or index the reader needs is refused at open, naming it
//   2. THE FORMAT NUMBER: SQLite user_version 0 and 1 open; any other is refused at open, naming the number found and the numbers known
//   3. AN OLDER FILE: a derived table it lacks does not stop the open; only the read that needs it refuses, by name
//   4. THE matchBasis TABLE that replaced educoreForge's materialiser: each basis spells its predicate as the materialiser did; an unknown one is refused by name
//   5. THE LICENCE HOLD COPY: the list is the one whose sha256 it records (educoreForge owns the list and compares its own against that hash)
// Run: node server/test/address-reader-file.test.js

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const READER_DIR_PATH = path.join(__dirname, '..', 'lib', 'edc-resolver', 'addressReader');
const { uriContractReaderFor, ADDRESS_FILE_READ_RULES } = require(path.join(READER_DIR_PATH, 'uriContract'));
const wholeBlockOracle = require(path.join(READER_DIR_PATH, 'wholeBlockOracle'));
const LICENCE_HOLD_COPY = require(path.join(READER_DIR_PATH, 'licenceHoldList.json'));

let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

const scratchDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'addressReaderFile-'));
let fileCount = 0;

// scratchFileWith({ formatNumber, omittedTableName, omittedColumn, omittedIndexName, extraTable, extraColumn }) → the path of a new address file
const scratchFileWith = ({ formatNumber = 0, omittedTableName, omittedColumn, omittedIndexName, extraTable = false, extraColumn = false } = {}) => {
	fileCount += 1;
	const filePath = path.join(scratchDirPath, `address${fileCount}.sqlite`);
	const database = new Database(filePath);
	ADDRESS_FILE_READ_RULES.readTableList
		.filter((oneTable) => oneTable.tableName !== omittedTableName)
		.forEach((oneTable) => {
			const columnNameList = oneTable.columnNameList
				.filter((columnName) => !(omittedColumn && omittedColumn.tableName === oneTable.tableName && omittedColumn.columnName === columnName))
				.concat(extraColumn ? ['addedByALaterWriter'] : []);
			database.exec(`CREATE TABLE ${oneTable.tableName} (${columnNameList.map((columnName) => `${columnName} TEXT`).join(', ')})`);
		});
	ADDRESS_FILE_READ_RULES.requiredIndexList
		.filter((oneIndex) => oneIndex.indexName !== omittedIndexName && oneIndex.tableName !== omittedTableName)
		.forEach((oneIndex) => database.exec(`CREATE INDEX ${oneIndex.indexName} ON ${oneIndex.tableName} (rowOrdinal)`));
	if (extraTable) {
		database.exec('CREATE TABLE aTableALaterWriterAdded (anything TEXT)');
		database.exec('CREATE INDEX anIndexALaterWriterAdded ON aTableALaterWriterAdded (anything)');
	}
	database.pragma(`user_version = ${formatNumber}`);
	database.close();
	return filePath;
};
const openedFrom = (fileShape) => uriContractReaderFor({ uriContractFilePath: scratchFileWith(fileShape), Database });

// 1. the tolerant rule
const whole = openedFrom({});
ok('a file with what the reader reads opens', !whole.error, whole.error);
const added = openedFrom({ extraTable: true, extraColumn: true });
ok('a table, column and index the reader does not read are ignored', !added.error, added.error);
const lacksColumn = openedFrom({ omittedColumn: { tableName: 'schemaBlocks', columnName: 'text' } });
ok('a column the reader reads, absent, is refused at open, naming table and column', /table schemaBlocks lacks the columns text, which this reader reads/.test(lacksColumn.error), lacksColumn.error);
const lacksTable = openedFrom({ omittedTableName: 'publishedManifests' });
ok('an identity table the reader reads, absent, is refused at open, naming it', /lacks the tables publishedManifests/.test(lacksTable.error), lacksTable.error);
const lacksIndex = openedFrom({ omittedIndexName: 'derivedAssertionsBySubject' });
ok('an index the reader names in INDEXED BY, absent, is refused at open, naming it', /lacks the indexes derivedAssertionsBySubject/.test(lacksIndex.error), lacksIndex.error);
ok('a refusal names this module and where the rule lives', /^uriContract REFUSED: .* — addressFileReadRules\.json/.test(lacksColumn.error || ''), lacksColumn.error);

// 2. the format number
ok('format number 1 opens', !openedFrom({ formatNumber: 1 }).error);
const formatTwo = openedFrom({ formatNumber: 2 });
ok('format number 2 is refused at open, naming what it found and what it knows', /format number \(SQLite user_version\) is 2; this reader knows 0, 1/.test(formatTwo.error), formatTwo.error);

// 3. an older file
const olderFile = openedFrom({ omittedTableName: 'derivedDeclaredCorrespondences' });
ok('a file without a derived table still opens', !olderFile.error, olderFile.error);
const indexState = olderFile.error ? {} : olderFile.uriContract.relations.declaredCorrespondenceIndexStateFor();
ok('the read that needs the absent derived table refuses, by name', indexState.answer && indexState.answer.indexPresent === false && /derivedDeclaredCorrespondences/.test(indexState.answer.refusalText), JSON.stringify(indexState));
// only an id that IS an abstention needs the newer table, so the file holds one abstaining row (a row with no assertion record)
const noAbstentionsFilePath = scratchFileWith({ omittedTableName: 'derivedAbstentionRecords' });
const seedHandle = new Database(noAbstentionsFilePath);
seedHandle.prepare('INSERT INTO derivedAssertions (decisionBlockHash, assertionId, rowOrdinal) VALUES (?, ?, ?)').run('a'.repeat(64), 'anAbstainingId', '0');
seedHandle.close();
const noAbstentions = uriContractReaderFor({ uriContractFilePath: noAbstentionsFilePath, Database });
const abstentionRead = noAbstentions.error ? {} : noAbstentions.uriContract.abstentionRowFor({ decisionBlockHash: 'a'.repeat(64), assertionIri: 'anAbstainingId' });
ok('an id no abstaining row carries is null, whatever the file lacks', !noAbstentions.error && noAbstentions.uriContract.abstentionRowFor({ decisionBlockHash: 'a'.repeat(64), assertionIri: 'x' }).abstentionRow === null);
ok('an abstention read on a file without its derived table refuses, naming it', /predates the derived tables derivedAbstentionRecords/.test(abstentionRead.error), JSON.stringify(abstentionRead));

// 4. the matchBasis table
const toyBlockText = (matchBasis) => JSON.stringify({ header: { matchBasis, sourceStandardName: 'Toy', sourceVersion: '1', targetStandardName: 'Hub', targetVersion: '1' }, decisionRecordList: [] });
['standard', 'crosswalk', 'derived', 'declaredIdentity', 'declared', 'declaredNodeIdentity'].forEach((matchBasis) => {
	const answered = wholeBlockOracle.assertionRecordFor({ frozenText: toyBlockText(matchBasis), assertionIri: 'nothing', decisionBlockHash: 'a'.repeat(64) });
	ok(`matchBasis '${matchBasis}' has an edge shape (the block is read, then the id is not found)`, answered.error === 'no edge this block writes has that assertion id', answered.error);
});
const unknownBasis = wholeBlockOracle.assertionRecordFor({ frozenText: toyBlockText('guessed'), assertionIri: 'nothing', decisionBlockHash: 'a'.repeat(64) });
ok('an unknown matchBasis is refused by name', /block matchBasis 'guessed' names no predicate spelling/.test(unknownBasis.error), unknownBasis.error);
const spellingByBasis = require(path.join(READER_DIR_PATH, 'matchBasisPredicateRules.json')).predicateSpellingByMatchBasis;
ok('the skos bases are prefixed and the declared bases are as written, as educoreForge\'s materialiser spelled them', ['standard', 'crosswalk', 'derived', 'declaredIdentity'].every((oneBasis) => spellingByBasis[oneBasis] === 'skosPrefixed') && ['declared', 'declaredNodeIdentity'].every((oneBasis) => spellingByBasis[oneBasis] === 'asWritten'));

// 5. the licence hold copy
const copiedListSha256 = crypto.createHash('sha256').update(JSON.stringify(LICENCE_HOLD_COPY.licenceHoldList)).digest('hex');
ok('the licence hold list is the one whose sha256 it records', copiedListSha256 === LICENCE_HOLD_COPY.sourceListSha256, `${copiedListSha256} against ${LICENCE_HOLD_COPY.sourceListSha256}`);
const editedListSha256 = crypto.createHash('sha256').update(JSON.stringify(LICENCE_HOLD_COPY.licenceHoldList.slice(1))).digest('hex');
ok('a list with one hold removed has another sha256 (the comparison can fail)', editedListSha256 !== LICENCE_HOLD_COPY.sourceListSha256);

fs.rmSync(scratchDirPath, { recursive: true, force: true });
console.log(`address-reader-file: ${passedCount} passed, ${failedCount} failed`);
process.exit(failedCount === 0 ? 0 : 1);
