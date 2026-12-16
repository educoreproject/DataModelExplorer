'use strict';

const moduleName = __filename.replace(__dirname + '/', '').replace(/.js$/, '');

// uriContract.js — THE WEBSITE'S READER of the address file (uriContract.sqlite), read-only. Copied, read side only, from educoreForge
// lib/uri-contract/uriContract.js at 4842991f (dmeOffOldForge-121626, Builder 1); the writers, the derived-index check and the materialiser chain
// stayed behind. SIBLING: educoreForge graphBuilder writes this file (toolLib/publishing, frameworkLib/stores, PLAN-publishing-121626); the two
// projects share the file's format and no code.
//
//   openUriContractFile({ uriContractFilePath, Database }) → { uriContract } | { error }   read-only; the file must exist
//   uriContractFor({ database }) → the same, over an INJECTED better-sqlite3 handle
//   uriContractReaderFor({ uriContractFilePath, Database }) → { uriContractReader, uriContract } | { error }   the callback-style reader stubResolver
//       is injected with: null = not published; err = reader failure (a hash that fails verify-on-read is an err)
//
// THE TOLERANT RULE (agreed with educoreForge, 2026-12-16): the reader requires only the tables, columns and indexes it reads
// (addressFileReadRules.json) and ignores the rest, so the writer may ADD. SQLite user_version is the format number: one the rules do not
// know is refused at open, naming it. A derived table an older file lacks is refused by name only by the reads that need it.
// VERIFY ON READ: every block text is re-hashed when read and a manifest's refId recomputed from its members; a mismatch is refused, naming the row.
// PURE over the injected handle and synchronous (better-sqlite3); attemptSql is the ONE boundary where a library exception becomes an error string.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const refuse = require(path.join(__dirname, 'refuse'));
const layerRegistryLib = require(path.join(__dirname, 'layerRegistry'));
const edcUri = require(path.join(__dirname, 'edcUri'));
const contentAddress = require(path.join(__dirname, 'contentAddress'))();
const { uriContractRelationsFor } = require(path.join(__dirname, 'uriContractRelations'));

const ADDRESS_FILE_READ_RULES = require(path.join(__dirname, 'addressFileReadRules.json'));

const sha256Hex = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const isNonEmptyString = (candidate) => typeof candidate === 'string' && candidate.length > 0;
const refusalText = (what, where) => refuse.byName({ moduleName, what, where }).message;
const parsedOrUndefined = (columnText) => (columnText === null || columnText === undefined ? undefined : JSON.parse(columnText));

// attemptSql — the ONE boundary where a better-sqlite3 exception becomes an error string
const attemptSql = (sqlWork) => {
	let result = null;
	let sqlFault = '';
	try {
		result = sqlWork();
	} catch (sqlError) {
		sqlFault = sqlError.message;
	}
	return sqlFault ? { error: sqlFault } : { result };
};

// ---------------------------------------------------------------------
// THE TOLERANT CHECK, from addressFileReadRules.json
// ---------------------------------------------------------------------

const READ_TABLE_BY_NAME = ADDRESS_FILE_READ_RULES.readTableList.reduce((soFar, oneTable) => ({ ...soFar, [oneTable.tableName]: oneTable }), {});

// absentDerivedTableNameListOf(database) → the derived tables this reader reads that the file lacks (a file indexed before they existed)
const absentDerivedTableNameListOf = (database) => {
	const heldTableNameSet = new Set(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((oneRow) => oneRow.name));
	return ADDRESS_FILE_READ_RULES.readTableList.filter((oneTable) => oneTable.rowRole === 'derived' && !heldTableNameSet.has(oneTable.tableName)).map((oneTable) => oneTable.tableName);
};

// formatRefusal(database) → '' | reason: user_version is a format number this reader knows
const formatRefusal = (database) => {
	const formatNumber = database.pragma('user_version', { simple: true });
	return ADDRESS_FILE_READ_RULES.knownFormatNumberList.includes(formatNumber) ? '' : `the file's format number (SQLite user_version) is ${formatNumber}; this reader knows ${ADDRESS_FILE_READ_RULES.knownFormatNumberList.join(', ')}`;
};

// readShapeRefusal(database) → '' | reason: every table this reader reads is held (a derived one may be absent) with at least the columns it reads,
// and every index it names in INDEXED BY is held. Anything else in the file is not this reader's business.
const readShapeRefusal = (database) => {
	const heldTableNameSet = new Set(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((oneRow) => oneRow.name));
	const absentIdentityTableList = ADDRESS_FILE_READ_RULES.readTableList.filter((oneTable) => oneTable.rowRole !== 'derived' && !heldTableNameSet.has(oneTable.tableName)).map((oneTable) => oneTable.tableName);
	if (absentIdentityTableList.length) {
		return `the file lacks the tables ${absentIdentityTableList.join(', ')}, which this reader reads`;
	}
	const columnFault = ADDRESS_FILE_READ_RULES.readTableList
		.filter((oneTable) => heldTableNameSet.has(oneTable.tableName))
		.map((oneTable) => {
			const heldColumnNameSet = new Set(database.prepare(`PRAGMA table_info(${oneTable.tableName})`).all().map((oneColumn) => oneColumn.name));
			const absentColumnList = oneTable.columnNameList.filter((columnName) => !heldColumnNameSet.has(columnName));
			return absentColumnList.length ? `table ${oneTable.tableName} lacks the columns ${absentColumnList.join(', ')}, which this reader reads` : '';
		})
		.find((oneFault) => oneFault !== '');
	if (columnFault !== undefined) {
		return columnFault;
	}
	const heldIndexNameSet = new Set(database.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((oneRow) => oneRow.name));
	const absentDerivedTableNameList = absentDerivedTableNameListOf(database);
	const absentIndexList = ADDRESS_FILE_READ_RULES.requiredIndexList.filter((oneIndex) => !heldIndexNameSet.has(oneIndex.indexName) && !absentDerivedTableNameList.includes(oneIndex.tableName)).map((oneIndex) => oneIndex.indexName);
	return absentIndexList.length ? `the file lacks the indexes ${absentIndexList.join(', ')}, which this reader names` : '';
};

// ---------------------------------------------------------------------
// ROW -> REGISTRY SHAPE
// ---------------------------------------------------------------------
// withOptionalFields(base, [[fieldName, columnValue]]) → base plus each field whose column is not NULL
const withOptionalFields = (base, pairList) => pairList.reduce((soFar, [fieldName, columnValue]) => (columnValue === null || columnValue === undefined ? soFar : { ...soFar, [fieldName]: columnValue }), base);

const versionFromRows = ({ versionRow, publicationRow }) =>
	withOptionalFields(
		{
			administrationRecord: { registrationAuthority: versionRow.registrationAuthorityIri, registrar: versionRow.registrarIri, submitter: versionRow.submitterAgentIri, publishedAt: versionRow.publishedAt, contentId: versionRow.contentId, versionTag: versionRow.versionTag },
			registrationStatus: publicationRow.registrationStatus,
			authorAgentIri: versionRow.authorAgentIri,
			contentIdBasis: versionRow.contentIdBasis,
			memberBlockList: JSON.parse(versionRow.memberListJson),
		},
		[
			['wholeSetBlock', parsedOrUndefined(versionRow.wholeSetBlockJson)],
			['sssomPath', versionRow.sssomPath],
			['importRecord', parsedOrUndefined(versionRow.importRecordJson)],
			['copiedFromLayerVersion', versionRow.copiedFromLayerVersion],
			['scoreList', parsedOrUndefined(publicationRow.scoreListJson)],
			['note', versionRow.note],
		],
	);
const statusChangeFromRow = (statusRow) => withOptionalFields({ versionTag: statusRow.versionTag, registrationStatus: statusRow.registrationStatus, changedAt: statusRow.changedAt, changedBy: statusRow.changedByAgentIri }, [['supersededByVersionTag', statusRow.supersededByVersionTag], ['note', statusRow.note]]);
const agentFromRow = (agentRow) => withOptionalFields({ agentIri: agentRow.agentIri, agentKind: agentRow.agentKind, displayName: agentRow.displayName }, [['description', agentRow.description], ['homepageIri', agentRow.homepageIri], ['aliasIriList', parsedOrUndefined(agentRow.aliasIriListJson)], ['judgeConfiguration', parsedOrUndefined(agentRow.judgeConfigurationJson)], ['note', agentRow.note]]);

// ---------------------------------------------------------------------
// THE STORE, over an injected handle
// ---------------------------------------------------------------------

// ASSERTION_INDEX_SQL_BY_NAME — the single-row reads of the assertion index. INDEXED BY is deliberate: unprompted, SQLite's planner satisfies
// ORDER BY rowOrdinal by walking the primary sequence of the whole block, which is the scan this index exists to end (measured, and gated)
const ASSERTION_INDEX_SQL_BY_NAME = Object.freeze({
	assertionRow: 'SELECT * FROM derivedAssertions INDEXED BY derivedAssertionsByAssertion WHERE decisionBlockHash = ? AND assertionId = ? AND assertionRecordJson IS NOT NULL ORDER BY rowOrdinal LIMIT 1',
	curatedAssertionRow: 'SELECT stored.* FROM derivedCuratedAssertionIds AS curated INDEXED BY derivedCuratedAssertionIdsByAssertion JOIN derivedAssertions AS stored ON stored.decisionBlockHash = curated.decisionBlockHash AND stored.rowOrdinal = curated.rowOrdinal WHERE curated.decisionBlockHash = ? AND curated.assertionId = ? AND curated.layerKey = ? AND curated.versionTag = ? ORDER BY curated.rowOrdinal LIMIT 1',
	elementAssertionRowList: (subjectCount) => `SELECT * FROM derivedAssertions INDEXED BY derivedAssertionsBySubject WHERE decisionBlockHash = ? AND subjectStableId IN (${Array.from({ length: subjectCount }, () => '?').join(', ')}) ORDER BY rowOrdinal`,
	abstainingAssertionRow: 'SELECT * FROM derivedAssertions INDEXED BY derivedAssertionsByAssertion WHERE decisionBlockHash = ? AND assertionId = ? AND assertionRecordJson IS NULL ORDER BY rowOrdinal LIMIT 1',
	abstentionRecord: 'SELECT abstentionRecordJson FROM derivedAbstentionRecords WHERE decisionBlockHash = ? AND rowOrdinal = ?',
});
// ⟪F-8 R11-H4⟫ the derived tables of the abstention records: a file indexed before them still answers everything else, and only what reads them
// refuses, by name, until -rebuildUriContractIndexes adds and fills them
const ABSTENTION_TABLE_NAME_LIST = Object.freeze(['derivedAbstentionSources', 'derivedAbstentionRecords']);
// ⟪hubGeneration phase 0, WORLDLY_CARAFE ruling (2)⟫ the derived tables of the declared correspondences onto forged nodes: the same rule, a file
// indexed before them answers everything else, and only the read that needs them refuses by name until the rebuild adds and fills them
const DECLARED_CORRESPONDENCE_TABLE_NAME_LIST = Object.freeze(['derivedDeclaredCorrespondenceSources', 'derivedDeclaredCorrespondences']);

const uriContractFor = ({ database } = {}) => {
	if (!database) {
		return { error: refusalText('a database handle is required', 'uriContractFor({ database })') };
	}
	const shapeFault = formatRefusal(database) || readShapeRefusal(database);
	if (shapeFault) {
		return { error: refusalText(shapeFault, 'addressFileReadRules.json names what this reader reads; educoreForge graphBuilder writes the file, and nothing here converts or repairs it') };
	}

	// a read-only open of a file older than a derived table: what needs the table says so, naming the action that adds it
	const absentDerivedTableNameList = absentDerivedTableNameListOf(database);
	// absentTablesFaultFor(tableNameList) — the same refusal, for a read that needs only the named tables
	const absentTablesFaultFor = (tableNameList) => {
		const absentNeededList = absentDerivedTableNameList.filter((tableName) => tableNameList.indexOf(tableName) !== -1);
		return absentNeededList.length === 0 ? '' : refusalText(`this uriContract predates the derived tables ${absentNeededList.join(', ')}`, 'graphBuilder -rebuildUriContractIndexes adds and fills them');
	};
	const PRE_ABSTENTION_DERIVED_TABLE_NAME_LIST = ADDRESS_FILE_READ_RULES.readTableList.filter((oneTable) => oneTable.rowRole === 'derived' && ABSTENTION_TABLE_NAME_LIST.indexOf(oneTable.tableName) === -1 && DECLARED_CORRESPONDENCE_TABLE_NAME_LIST.indexOf(oneTable.tableName) === -1).map((oneTable) => oneTable.tableName);

	// ----- READERS
	const registryShape = () => {
		const agentList = database.prepare('SELECT * FROM agents ORDER BY rowid').all().map(agentFromRow);
		const versionRowList = database.prepare('SELECT * FROM layerVersions ORDER BY rowid').all();
		const statusRowList = database.prepare('SELECT * FROM layerStatusChanges ORDER BY rowId').all();
		const publicationRowByVersion = statusRowList.filter((oneRow) => oneRow.statusChangeKind === 'atPublication').reduce((soFar, oneRow) => ({ ...soFar, [`${oneRow.layerKey}\u0000${oneRow.versionTag}`]: oneRow }), {});
		const layerKeyOrderList = [];
		const versionRowListByLayerKey = {};
		versionRowList.forEach((oneRow) => {
			if (versionRowListByLayerKey[oneRow.layerKey] === undefined) {
				versionRowListByLayerKey[oneRow.layerKey] = [];
				layerKeyOrderList.push(oneRow.layerKey);
			}
			versionRowListByLayerKey[oneRow.layerKey].push(oneRow);
		});
		const layerList = layerKeyOrderList.map((layerKey) => {
			const layerVersionRowList = versionRowListByLayerKey[layerKey];
			const latestRow = layerVersionRowList[layerVersionRowList.length - 1];
			return {
				layerKey,
				displayName: latestRow.displayName,
				layerKind: latestRow.layerKind,
				authorAgentIri: latestRow.layerAuthorAgentIri,
				standardList: JSON.parse(latestRow.standardListJson),
				hubList: JSON.parse(latestRow.hubListJson),
				versionList: layerVersionRowList.map((versionRow) => versionFromRows({ versionRow, publicationRow: publicationRowByVersion[`${layerKey}\u0000${versionRow.versionTag}`] })),
				statusChangeList: statusRowList.filter((oneRow) => oneRow.layerKey === layerKey && oneRow.statusChangeKind === 'appended').map(statusChangeFromRow),
			};
		});
		return { layerRegistry: { registrationAuthorityIri: ADDRESS_FILE_READ_RULES.registrationAuthorityIri, registrarIri: ADDRESS_FILE_READ_RULES.registrarIri, layerList }, agentRegistry: { agentList } };
	};
	const loadRegistry = () => layerRegistryLib.registryFor(registryShape());

	const decisionSchemaBlockTextFor = (decisionSchemaBlockHash) => {
		const row = database.prepare('SELECT frozenText FROM decisionSchemaBlocks WHERE decisionSchemaBlockHash = ?').get(decisionSchemaBlockHash);
		if (row === undefined) {
			return { frozenText: null };
		}
		return sha256Hex(row.frozenText) === decisionSchemaBlockHash ? { frozenText: row.frozenText } : { error: refusalText(`decision schema block ${decisionSchemaBlockHash} fails verify-on-read (its text hashes to ${sha256Hex(row.frozenText)})`, 'a corrupted row is a defect to report; this file is never repaired') };
	};
	// decisionSchemaBlockFor — the whole row (lane A's uriContractReader interface, AMBER_JOURNEY 2026-10-26), verified
	const decisionSchemaBlockFor = (decisionSchemaBlockHash) => {
		const row = database.prepare('SELECT decisionSchemaBlockHash, pairKey, producerKind FROM decisionSchemaBlocks WHERE decisionSchemaBlockHash = ?').get(decisionSchemaBlockHash);
		if (row === undefined) {
			return { decisionSchemaBlock: null };
		}
		const read = decisionSchemaBlockTextFor(decisionSchemaBlockHash);
		return read.error ? read : { decisionSchemaBlock: { ...row, frozenText: read.frozenText } };
	};
	// ⟪assertionIndex-110226⟫ the assertion index: one row, by primary or secondary index, with no block text read
	const assertionRowFrom = (storedRow) => ({ rowOrdinal: storedRow.rowOrdinal, subjectStableId: storedRow.subjectStableId, assertionId: storedRow.assertionId, assertionRecord: storedRow.assertionRecordJson === null ? null : JSON.parse(storedRow.assertionRecordJson), interpretationEntry: storedRow.interpretationEntryJson === null ? null : JSON.parse(storedRow.interpretationEntryJson) });
	// indexReadOf — the one boundary where a stored index row that no longer parses (a corrupted file) becomes an error string
	const indexReadOf = (decisionBlockHash, readWork) => {
		const read = attemptSql(readWork);
		return read.error ? { error: refusalText(`assertion index row of decision block ${decisionBlockHash} does not read (${read.error})`, 'a corrupted row is a defect to report; -rebuildUriContractIndexes names it; this file is never repaired') } : read.result;
	};
	const decisionBlockFormFor = (decisionBlockHash) => {
		if (absentTablesFaultFor(PRE_ABSTENTION_DERIVED_TABLE_NAME_LIST)) {
			return { error: absentTablesFaultFor(PRE_ABSTENTION_DERIVED_TABLE_NAME_LIST) };
		}
		const row = database.prepare('SELECT blockForm, subjectStandardName, subjectStandardVersion, edgeShapeFault, objectSourceVersionJson FROM derivedAssertionBlocks WHERE decisionBlockHash = ?').get(decisionBlockHash);
		if (row !== undefined) {
			return indexReadOf(decisionBlockHash, () => {
				if (row.objectSourceVersionJson !== null) {
					JSON.parse(row.objectSourceVersionJson);
				}
				return { blockForm: row };
			});
		}
		const isHeld = database.prepare('SELECT 1 FROM decisionSchemaBlocks WHERE decisionSchemaBlockHash = ?').get(decisionBlockHash) !== undefined;
		return isHeld ? { error: refusalText(`decision schema block ${decisionBlockHash} is held but was never indexed`, 'graphBuilder -rebuildUriContractIndexes fills a source never indexed') } : { blockForm: null };
	};
	const assertionRowFor = ({ decisionBlockHash, assertionIri }) => {
		const row = database.prepare(ASSERTION_INDEX_SQL_BY_NAME.assertionRow).get(decisionBlockHash, assertionIri);
		return indexReadOf(decisionBlockHash, () => ({ assertionRow: row === undefined ? null : assertionRowFrom(row) }));
	};
	// an id no abstaining row carries is null on every store; only an id that IS an abstention needs the newer tables, and refuses by name without them
	const abstentionRowFor = ({ decisionBlockHash, assertionIri }) => {
		const row = database.prepare(ASSERTION_INDEX_SQL_BY_NAME.abstainingAssertionRow).get(decisionBlockHash, assertionIri);
		if (row === undefined) {
			return { abstentionRow: null };
		}
		if (absentTablesFaultFor(ABSTENTION_TABLE_NAME_LIST)) {
			return { error: absentTablesFaultFor(ABSTENTION_TABLE_NAME_LIST) };
		}
		const recordRow = database.prepare(ASSERTION_INDEX_SQL_BY_NAME.abstentionRecord).get(decisionBlockHash, row.rowOrdinal);
		if (recordRow === undefined) {
			return { error: refusalText(`decision block ${decisionBlockHash} row ${row.rowOrdinal} abstains but has no abstention record`, 'graphBuilder -rebuildUriContractIndexes fills a source never indexed') };
		}
		return indexReadOf(decisionBlockHash, () => ({ abstentionRow: { ...assertionRowFrom(row), abstentionRecord: JSON.parse(recordRow.abstentionRecordJson) } }));
	};
	const curatedAssertionRowFor = ({ decisionBlockHash, assertionIri, layerKey, versionTag }) => {
		const row = database.prepare(ASSERTION_INDEX_SQL_BY_NAME.curatedAssertionRow).get(decisionBlockHash, assertionIri, layerKey, versionTag);
		return indexReadOf(decisionBlockHash, () => ({ assertionRow: row === undefined ? null : assertionRowFrom(row) }));
	};
	const elementAssertionRowListFor = ({ decisionBlockHash, subjectStableIdList }) => {
		const rowList = database.prepare(ASSERTION_INDEX_SQL_BY_NAME.elementAssertionRowList(subjectStableIdList.length)).all(decisionBlockHash, ...subjectStableIdList);
		return indexReadOf(decisionBlockHash, () => ({ assertionRowList: rowList.map(assertionRowFrom) }));
	};
	const schemaBlockFor = (refId) => {
		const row = database.prepare('SELECT * FROM schemaBlocks WHERE refId = ?').get(refId);
		if (row === undefined) {
			return { schemaBlock: null };
		}
		return sha256Hex(row.text) === refId ? { schemaBlock: { ...row, requires: row.requiresJson === null ? null : JSON.parse(row.requiresJson) } } : { error: refusalText(`schema block ${refId} fails verify-on-read (its text hashes to ${sha256Hex(row.text)})`, 'a corrupted row is a defect to report; this file is never repaired') };
	};
	const publishedManifestFor = ({ publicLabel, manifestRefId } = {}) => {
		const row = isNonEmptyString(manifestRefId) ? database.prepare('SELECT * FROM publishedManifests WHERE manifestRefId = ?').get(manifestRefId) : database.prepare('SELECT * FROM publishedManifests WHERE publicLabel = ?').get(publicLabel);
		if (row === undefined) {
			return { publishedManifest: null };
		}
		const memberList = database.prepare('SELECT position, schemaBlockRefId, memberDescription, producedByRecipeName FROM publishedManifestMembers WHERE manifestRefId = ? ORDER BY position').all(row.manifestRefId);
		const recomputedRefId = contentAddress.manifestKeyForMembership(memberList.map((oneMember) => ({ blockId: oneMember.schemaBlockRefId, position: oneMember.position })));
		if (recomputedRefId !== row.manifestRefId) {
			return { error: refusalText(`published manifest ${row.manifestRefId} fails verify-on-read (its members hash to ${recomputedRefId})`, 'a corrupted row is a defect to report; this file is never repaired') };
		}
		const statusChangeList = database.prepare('SELECT * FROM manifestStatusChanges WHERE manifestRefId = ? ORDER BY rowId').all(row.manifestRefId);
		return { publishedManifest: { ...row, defaultLayerByHub: row.defaultLayerByHubJson === null ? null : JSON.parse(row.defaultLayerByHubJson), manifestRecord: JSON.parse(row.manifestRecordJson), ancestorRecordList: JSON.parse(row.ancestorRecordListJson), memberList, statusChangeList, effectiveRegistrationStatus: statusChangeList[statusChangeList.length - 1].registrationStatus } };
	};
	// ⟪TQ ruling Q3⟫ agentRecordFor — the agent's PROFILE (its row) plus a RECORD computed, never stored: every layer version in which
	// it holds a role, that version's effective status and its assertion and abstention counts (summed from derivedLayerVersionCounts,
	// standard scope: the version's own member blocks, counted once at publish and verified by -rebuildUriContractIndexes), the scores
	// recorded with its versions, and its first and last contribution dates
	const countsForVersion = (layerKey, versionTag) => database.prepare("SELECT COALESCE(SUM(mappedCount), 0) AS assertionCount, COALESCE(SUM(abstainedCount), 0) AS abstentionCount, COUNT(*) AS scopeRowCount FROM derivedLayerVersionCounts WHERE layerKey = ? AND versionTag = ? AND countScope = 'standard'").get(layerKey, versionTag);
	const agentRecordFor = (agentIri) => {
		const agentRow = database.prepare('SELECT * FROM agents WHERE agentIri = ?').get(agentIri);
		if (agentRow === undefined) {
			return { agentRecord: null };
		}
		const loaded = loadRegistry();
		if (loaded.error) {
			return loaded;
		}
		const { layerRegistry } = loaded.registry;
		const layersAuthored = [];
		const scores = [];
		const contributionDateList = [];
		for (let layerIndex = 0; layerIndex < layerRegistry.layerList.length; layerIndex++) {
			const oneLayer = layerRegistry.layerList[layerIndex];
			const versionList = [];
			for (let versionIndex = 0; versionIndex < oneLayer.versionList.length; versionIndex++) {
				const oneVersion = oneLayer.versionList[versionIndex];
				const record = oneVersion.administrationRecord;
				const roleList = [['layerAuthor', oneLayer.authorAgentIri], ['versionAuthor', oneVersion.authorAgentIri], ['submitter', record.submitter], ['registrationAuthority', record.registrationAuthority], ['registrar', record.registrar]].filter(([, roleAgentIri]) => roleAgentIri === agentIri).map(([roleName]) => roleName);
				if (roleList.length === 0) {
					continue;
				}
				const counted = countsForVersion(oneLayer.layerKey, record.versionTag);
				if (counted.scopeRowCount === 0) {
					return { error: refusalText(`layer '${oneLayer.layerKey}' version '${record.versionTag}' has no derived counts`, 'graphBuilder -rebuildUriContractIndexes fills a source never indexed') };
				}
				const layerVersionUri = edcUri.mint({ kind: 'layerVersion', layerKey: oneLayer.layerKey, versionTag: record.versionTag }).uri;
				versionList.push({ versionTag: record.versionTag, layerVersionUri, contentId: record.contentId, publishedAt: record.publishedAt, effectiveRegistrationStatus: loaded.registry.effectiveStatusFor({ layerKey: oneLayer.layerKey, versionTag: record.versionTag }).registrationStatus, roleList, assertionCount: counted.assertionCount, abstentionCount: counted.abstentionCount });
				(oneVersion.scoreList || []).forEach((oneScore) => scores.push({ layerVersionUri, ...oneScore }));
				contributionDateList.push(record.publishedAt);
			}
			oneLayer.statusChangeList.filter((oneChange) => oneChange.changedBy === agentIri).forEach((oneChange) => contributionDateList.push(oneChange.changedAt));
			if (versionList.length) {
				layersAuthored.push({ layerKey: oneLayer.layerKey, layerUri: edcUri.mint({ kind: 'layer', layerKey: oneLayer.layerKey }).uri, layerKind: oneLayer.layerKind, displayName: oneLayer.displayName, versionList });
			}
		}
		const sortedDateList = contributionDateList.slice().sort();
		return { agentRecord: { profile: agentFromRow(agentRow), layersAuthored, scores, firstContributionAt: sortedDateList.length ? sortedDateList[0] : null, lastContributionAt: sortedDateList.length ? sortedDateList[sortedDateList.length - 1] : null, recordNote: 'computed from layerVersions and layerStatusChanges at resolution; never stored' } };
	};
	const publishedManifestList = () => database.prepare('SELECT manifestRefId, publicLabel, publishedAt FROM publishedManifests ORDER BY rowid').all();

	const coreReaderApi = { registryShape, loadRegistry, decisionSchemaBlockTextFor, decisionSchemaBlockFor, decisionBlockFormFor, assertionRowFor, abstentionRowFor, curatedAssertionRowFor, elementAssertionRowListFor, schemaBlockFor, agentRecordFor, publishedManifestFor, publishedManifestList, close: () => database.close() };
	return { uriContract: { ...coreReaderApi, relations: uriContractRelationsFor({ database, uriContract: coreReaderApi }) } };
};

// openUriContractFile — the ONE place this website opens the address file: read-only, the path REQUIRED (no default), the file must exist.
// Database is the website's own better-sqlite3, handed in.
const openUriContractFile = ({ uriContractFilePath, Database } = {}) => {
	if (!isNonEmptyString(uriContractFilePath) || typeof Database !== 'function') {
		return { error: refusalText(`uriContractFilePath and Database are required (got ${JSON.stringify(uriContractFilePath)}, ${typeof Database})`, 'there is no default address file') };
	}
	if (!fs.existsSync(uriContractFilePath)) {
		return { error: refusalText(`uriContract ${uriContractFilePath} does not exist`, 'educoreForge publishes the address file; this website only reads it') };
	}
	const opened = attemptSql(() => new Database(uriContractFilePath, { readonly: true, fileMustExist: true }));
	if (opened.error) {
		return { error: refusalText(`opening ${uriContractFilePath}: ${opened.error}`, 'openUriContractFile') };
	}
	const built = attemptSql(() => uriContractFor({ database: opened.result }));
	if (built.error || built.result.error) {
		opened.result.close();
		return { error: built.error ? refusalText(`reading ${uriContractFilePath}: ${built.error}`, 'openUriContractFile') : built.result.error };
	}
	return built.result;
};

// uriContractReaderFor — THE uriContractReader lane A's stubResolver kind cases are injected with, VERBATIM as declared in
// lib/edc-uri/stubResolver.js on ml/m31a-respell (AMBER_JOURNEY relay 2026-10-26). Callback style; null = not published; err =
// reader failure (a hash that fails verify-on-read is an err); nothing else is exposed.
//   schemaBlockFor(schemaBlockRefId, cb(err, { schemaBlockRefId, blockKind, subject, version, text } | null))
//   decisionSchemaBlockFor(decisionBlockHash, cb(err, { decisionBlockHash, pairKey, frozenText } | null))
//   publishedManifestFor({ publicLabel } | { manifestRefId }, cb(err, { manifestRefId, publicLabel, publishedAt, memberList: [{ schemaBlockRefId,
//       position }], defaultLayerByHub: null | { <hubSegment>: { decisionBlockHashList } }, latestStatus: { registrationStatus, changedAt } } | null))
//   agentRecordFor(agentIri, cb(err, { profile, layersAuthored, scores, firstContributionAt, lastContributionAt } | null))
const uriContractReaderFor = ({ uriContractFilePath, Database } = {}) => {
	const opened = openUriContractFile({ uriContractFilePath, Database });
	if (opened.error) {
		return opened;
	}
	const { uriContract } = opened;
	const answerWith = (read, shapeFor, callback) => (read.error ? callback(read.error) : callback('', shapeFor(read)));
	const uriContractReader = {
		schemaBlockFor: (schemaBlockRefId, callback) => answerWith(uriContract.schemaBlockFor(schemaBlockRefId), ({ schemaBlock }) => (schemaBlock === null ? null : { schemaBlockRefId: schemaBlock.refId, blockKind: schemaBlock.kind, subject: schemaBlock.subject, version: schemaBlock.version, text: schemaBlock.text }), callback),
		decisionBlockFormFor: (decisionBlockHash, callback) => answerWith(uriContract.decisionBlockFormFor(decisionBlockHash), ({ blockForm }) => blockForm, callback),
		assertionRowFor: (assertionSelector, callback) => answerWith(uriContract.assertionRowFor(assertionSelector), ({ assertionRow }) => assertionRow, callback),
		abstentionRowFor: (assertionSelector, callback) => answerWith(uriContract.abstentionRowFor(assertionSelector), ({ abstentionRow }) => abstentionRow, callback),
		decisionBlockPublicationFor: (decisionBlockHash, callback) => answerWith(uriContract.relations.decisionBlockPublicationFor(decisionBlockHash), ({ answer }) => answer, callback),
		curatedAssertionRowFor: (assertionSelector, callback) => answerWith(uriContract.curatedAssertionRowFor(assertionSelector), ({ assertionRow }) => assertionRow, callback),
		elementAssertionRowListFor: (elementSelector, callback) => answerWith(uriContract.elementAssertionRowListFor(elementSelector), ({ assertionRowList }) => assertionRowList, callback),
		decisionSchemaBlockFor: (decisionBlockHash, callback) => answerWith(uriContract.decisionSchemaBlockFor(decisionBlockHash), ({ decisionSchemaBlock }) => (decisionSchemaBlock === null ? null : { decisionBlockHash: decisionSchemaBlock.decisionSchemaBlockHash, pairKey: decisionSchemaBlock.pairKey, frozenText: decisionSchemaBlock.frozenText }), callback),
		publishedManifestFor: (manifestSelector, callback) =>
			answerWith(
				uriContract.publishedManifestFor(manifestSelector),
				({ publishedManifest }) => {
					if (publishedManifest === null) {
						return null;
					}
					const latestStatusRow = publishedManifest.statusChangeList[publishedManifest.statusChangeList.length - 1];
					return { manifestRefId: publishedManifest.manifestRefId, publicLabel: publishedManifest.publicLabel, publishedAt: publishedManifest.publishedAt, memberList: publishedManifest.memberList.map((oneMember) => ({ schemaBlockRefId: oneMember.schemaBlockRefId, position: oneMember.position })), defaultLayerByHub: publishedManifest.defaultLayerByHub, latestStatus: { registrationStatus: latestStatusRow.registrationStatus, changedAt: latestStatusRow.changedAt } };
				},
				callback,
			),
		agentRecordFor: (agentIri, callback) => answerWith(uriContract.agentRecordFor(agentIri), ({ agentRecord }) => agentRecord, callback),
		// the COMPUTED RELATIONS (uriContractRelations.js), lane A's shapes, VERBATIM
		elementRecordFor: (elementSelector, callback) => answerWith(uriContract.relations.elementRecordFor(elementSelector), ({ answer }) => answer, callback),
		publishedLayerVersionListForStandard: (standardSelector, callback) => answerWith(uriContract.relations.publishedLayerVersionListForStandard(standardSelector), ({ answer }) => answer, callback),
		mappingsToMeaningFor: (meaningIri, callback) => answerWith(uriContract.relations.mappingsToMeaningFor(meaningIri), ({ answer }) => answer, callback),
		meaningCardFor: (meaningIri, callback) => answerWith(uriContract.relations.meaningCardFor(meaningIri), ({ answer }) => answer, callback),
		mappedElementPageFor: (meaningIri, pageSpec, callback) => answerWith(uriContract.relations.mappedElementPageFor(meaningIri, pageSpec), ({ answer }) => answer, callback),
		manifestListHoldingElementFor: (elementSelector, callback) => answerWith(uriContract.relations.manifestListHoldingElementFor(elementSelector), ({ answer }) => answer, callback),
		declaredCorrespondenceListFor: (elementSelector, callback) => answerWith(uriContract.relations.declaredCorrespondenceListFor(elementSelector), ({ answer }) => answer, callback),
		declaredCorrespondenceIndexStateFor: (callback) => answerWith(uriContract.relations.declaredCorrespondenceIndexStateFor(), ({ answer }) => answer, callback),
		manifestHoldsHubFor: (manifestSelector, hubSelector, callback) => answerWith(uriContract.relations.manifestHoldsHubFor(manifestSelector, hubSelector), ({ answer }) => answer, callback),
		layerHistoryFor: (layerKey, callback) => answerWith(uriContract.relations.layerHistoryFor(layerKey), ({ answer }) => answer, callback),
		layerVersionRecordFor: (layerVersionSelector, callback) => answerWith(uriContract.relations.layerVersionRecordFor(layerVersionSelector), ({ answer }) => answer, callback),
		manifestInventoryFor: (manifestSelector, callback) => answerWith(uriContract.relations.manifestInventoryFor(manifestSelector), ({ answer }) => answer, callback),
		rootCountsFor: (callback) => answerWith(uriContract.relations.rootCountsFor(), ({ answer }) => answer, callback),
		publishedManifestListFor: (pageSpec, callback) => answerWith(uriContract.relations.publishedManifestListFor(pageSpec), ({ answer }) => answer, callback),
		manifestStandardListFor: (manifestSelector, callback) => answerWith(uriContract.relations.manifestStandardListFor(manifestSelector), ({ answer }) => answer, callback),
		manifestElementListFor: (manifestSelector, listSpec, callback) => answerWith(uriContract.relations.manifestElementListFor(manifestSelector, listSpec), ({ answer }) => answer, callback),
		agentListFor: (pageSpec, callback) => answerWith(uriContract.relations.agentListFor(pageSpec), ({ answer }) => answer, callback),
		layerListFor: (callback) => answerWith(uriContract.relations.layerListFor(), ({ answer }) => answer, callback),
		manifestHubListFor: (manifestSelector, callback) => answerWith(uriContract.relations.manifestHubListFor(manifestSelector), ({ answer }) => answer, callback),
		hubDomainListFor: (manifestSelector, listSpec, callback) => answerWith(uriContract.relations.hubDomainListFor(manifestSelector, listSpec), ({ answer }) => answer, callback),
		hubDomainCardListFor: (manifestSelector, listSpec, callback) => answerWith(uriContract.relations.hubDomainCardListFor(manifestSelector, listSpec), ({ answer }) => answer, callback),
	};
	return { uriContractReader, uriContract };
};

module.exports = { openUriContractFile, uriContractFor, uriContractReaderFor, ASSERTION_INDEX_SQL_BY_NAME, ADDRESS_FILE_READ_RULES, moduleName };