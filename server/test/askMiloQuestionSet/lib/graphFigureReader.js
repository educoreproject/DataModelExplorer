'use strict';

// graphFigureReader.js — reads every figure of a question set from the graph the DME CLI reads (goldenContainerName in
// dataModelExplorerSearch.ini of this checkout's own configs, the same rule liveGraphHarness.js follows), on a READ
// session. Expected figures are never typed into the question file: each is the answer of its own Cypher, read when the
// answers are produced and again when they are scored.

const os = require('os');
const path = require('path');

const codeRootPath = path.join(__dirname, '..', '..', '..', '..');
const dmeDirPath = path.join(codeRootPath, 'cli', 'lib.d', 'data-model-explorer');
const neo4j = require(path.join(dmeDirPath, 'node_modules', 'neo4j-driver'));
const configFileProcessor = require(path.join(dmeDirPath, 'node_modules', 'qtools-config-file-processor'));
const { resolveContainerConnection } = require(path.join(codeRootPath, 'server', 'data-model', 'lib', 'user-graph', 'container-connection-resolver'));
const { pipeRunner, taskListPlus } = new (require('qtools-asynchronous-pipe-plus'))();

const toPlainValue = (cypherValue) => {
	if (neo4j.isInt(cypherValue)) return cypherValue.toNumber();
	if (Array.isArray(cypherValue)) return cypherValue.map(toPlainValue);
	return cypherValue;
};

// the container the DME CLI verbs read in this checkout; refuses by name when the config does not say
const goldenContainerNameFor = () => {
	const hostName = os.hostname();
	const configName = hostName === 'qMini.local' || hostName === 'qbook.local' ? 'instanceSpecific/qbook' : '';
	const configDirPath = path.join(codeRootPath, '..', 'configs', configName) + '/';
	const dmeConfig = configFileProcessor.getConfig('dataModelExplorerSearch.ini', configDirPath).dataModelExplorerSearch || {};
	if (!dmeConfig.goldenContainerName) return { refusalText: `graphFigureReader: no goldenContainerName in ${configDirPath}dataModelExplorerSearch.ini` };
	return { goldenContainerName: dmeConfig.goldenContainerName, configDirPath };
};

// callback(errText, { figureByName, goldenContainerName })
const readFigures = ({ figureList }, callback) => {
	const { goldenContainerName, refusalText } = goldenContainerNameFor();
	if (refusalText) { callback(refusalText); return; }
	const connection = resolveContainerConnection(goldenContainerName);
	if (connection.error) { callback(`graphFigureReader: ${connection.error}`); return; }
	const driver = neo4j.driver(connection.boltUri, neo4j.auth.basic(connection.user, connection.password));
	const session = driver.session({ defaultAccessMode: neo4j.session.READ });

	const rowByCypherText = {};
	const figureByName = {};
	const taskList = new taskListPlus();
	figureList.forEach((oneFigure) => taskList.push((args, next) => {
		const rememberedRow = rowByCypherText[oneFigure.figureCypher];
		const takeRow = (firstRow) => {
			if (!firstRow || !Object.prototype.hasOwnProperty.call(firstRow, oneFigure.figureName)) {
				next(`graphFigureReader: figure '${oneFigure.figureName}' — its Cypher returned no row with that column`, args);
				return;
			}
			figureByName[oneFigure.figureName] = firstRow[oneFigure.figureName];
			next('', args);
		};
		if (rememberedRow) { takeRow(rememberedRow); return; }
		session.run(oneFigure.figureCypher).then(
			(result) => {
				const firstRecord = result.records[0];
				const firstRow = {};
				if (firstRecord) firstRecord.keys.forEach((columnName) => { firstRow[columnName] = toPlainValue(firstRecord.get(columnName)); });
				rowByCypherText[oneFigure.figureCypher] = firstRecord ? firstRow : null;
				takeRow(firstRecord ? firstRow : null);
			},
			(queryError) => next(`graphFigureReader: figure '${oneFigure.figureName}' query failed: ${queryError.message}`, args),
		);
	}));
	pipeRunner(taskList.getList(), {}, (pipeError) => {
		session.close().then(() => driver.close()).then(
			() => callback(pipeError || '', { figureByName, goldenContainerName }),
			(closeError) => callback(pipeError || `graphFigureReader: closing the session failed: ${closeError.message}`, { figureByName, goldenContainerName }),
		);
	});
};

module.exports = Object.freeze({ readFigures, goldenContainerNameFor, codeRootPath });
