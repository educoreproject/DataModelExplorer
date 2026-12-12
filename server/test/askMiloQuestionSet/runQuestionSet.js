#!/usr/bin/env node
'use strict';

// runQuestionSet.js — puts the askMilo question set through the real askMilo (EDUcoreDmeOntology finish, phase S0).
// See HELP_TEXT below, or run with -help.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const commandLineParser = require('qtools-parse-command-line');
const { pipeRunner, taskListPlus } = new (require('qtools-asynchronous-pipe-plus'))();
const { readQuestionSet, questionListForStage } = require('./lib/questionSetFile');
const { readFigures, codeRootPath, goldenContainerNameFor } = require('./lib/graphFigureReader');
const { askOnceThroughMcp, mcpDoorRefusalFor } = require('./lib/mcpDoor');
const { resumeRefusalFor, answerIsAlreadyPresent, answerFileNameFor } = require('./lib/runResume');

const ASK_MILO_FILE_PATH = path.join(codeRootPath, 'server', 'data-model', 'lib', 'ask-milo-multitool', 'askMilo.js');
const DEFAULT_QUESTION_SET_FILE_PATH = path.join(__dirname, 'questionSet.json');
const DEFAULT_RUNS_DIR_PATH = path.join(codeRootPath, '..', 'dataStores', 'askMiloQuestionSetRuns');
const SPEND_LEDGER_FILE_NAME = 'spendLedger.jsonl';
const LABEL_PATTERN = /^[A-Za-z0-9_-]+$/;
// a tool call, as askMilo's tool loop reports it on stderr under -verbose
const TOOL_CALL_LINE_PATTERN = /\[SingleCallTools\] Executing \d+ tool call\(s\): (.*)$/;

const HELP_TEXT = `
NAME
    runQuestionSet.js — put the askMilo question set through the real askMilo, several times each

SYNOPSIS
    node runQuestionSet.js --stage=one|two|mcp --label=LABEL [--questionSetFile=PATH] [--runsDirPath=PATH]
                           [--questionRefIdList=q01,q09] [--runCount=N] [-figuresOnly] [-mockApi] [-resume] [-help]
                           [--door=askMilo|mcp --mcpBaseUrl=URL --mcpCredentialFile=PATH]

DESCRIPTION
    For each question of the stage, runs askMilo.js (this checkout's, so this checkout's configs and prompt) as the
    web DME does in Standard mode: --firstPrompt from the question file, the per-user graph tools suppressed, one
    fixed model (the question file's modelName), -noSave. Each question is asked runCount times. Each answer is saved
    as <runsDirPath>/<label>/<questionRefId>_run<N>.json with the answer text, the tools called in order, the cost
    and token counts askMilo read from the API's responses, and the stop reason.

    Before the first question it reads every figure of the question file from the graph the DME CLI reads and writes
    them to <label>/figures.json, with the container name, so the scorer can say when the graph changed between a run
    and its scoring.

    The MCP door (--door=mcp, phase S2) puts each question instead to a FRESH agent connected to a running server's MCP
    door: it logs in through that server's own OAuth flow (client registration, PKCE, the login and consent pages) as the
    user in --mcpCredentialFile, receives the server's instructions and tools as any MCP client does, and answers with the
    question file's model, its mcpDoor.agentSystemText followed by those instructions as the system text. The model's API
    key is askMilo.ini's, from this checkout's configs. The answer file is the same shape, with door 'mcp' and the sha256
    of the instructions received. lib/mcpDoor.js, lib/mcpBenchLogin.js.

    Spend: every answer's cost is appended to <runsDirPath>/spendLedger.jsonl, which is shared by every label. Before
    each question the runner refuses to go on if the ledger's total plus the dearest answer so far would pass the
    question file's spendCapUsd. A stopped run keeps the answers it has.

OPTIONS
    --stage=one|two|mcp      required. Which of the question file's stages to ask.
    --label=LABEL            required. Names the run's folder (letters, digits, _ and -). The folder must not
                             exist yet: a label is never overwritten.
    --questionSetFile=PATH   optional; default questionSet.json beside this script.
    --runsDirPath=PATH       optional; default <system>/dataStores/askMiloQuestionSetRuns, where <system> is the
                             folder holding this checkout's code folder.
    --questionRefIdList=LIST optional; ask only these questions of the stage (comma separated), for a trial.
    --runCount=N             optional; default the question file's runCount. Asks each question N times (a whole number,
                             at least 1, at most the file's runCount).
    --door=askMilo|mcp       optional; default askMilo (this checkout's askMilo.js, as above). mcp: the MCP door.
    --mcpBaseUrl=URL         required with --door=mcp: the running server, e.g. http://localhost:7792 (the bench).
    --mcpCredentialFile=PATH required with --door=mcp: a 0600 JSON file { username, password } of a user of THAT
                             server. The password and the token are never printed or written.
    -figuresOnly             read and print the figures, write nothing, ask nothing.
    -resume                  go on with a label that exists (a run stopped by the spend cap): answer files already
                             there are kept and not asked again. Refused unless the graph, every figure, the model,
                             the prompt name and every question and check equal the label's own records.
    -mockApi                 pass -mockApi to askMilo: canned answers, no API call, no spend. For trying the runner.
    -help, --help, -h        print this page.

EXAMPLES
    node runQuestionSet.js --stage=one --label=x -figuresOnly
        prints every figure read from the graph; writes nothing
    node runQuestionSet.js --stage=one --label=mockTrial -mockApi --questionRefIdList=q01
        WRITES <runsDirPath>/mockTrial/ with three canned answers; spends nothing
    node runQuestionSet.js --stage=one --label=afterS1 -resume
        WRITES the answer files afterS1 lacks, after a stop at the spend cap; SPENDS
    node runQuestionSet.js --stage=one --label=before
        WRITES <runsDirPath>/before/: questions 1 to 10, three runs each, through the real model; SPENDS
    node runQuestionSet.js --stage=mcp --label=mcpBeforeS2 --runCount=1 --door=mcp --mcpBaseUrl=http://localhost:7792 \
                           --mcpCredentialFile=<bench>/dataStores/benchSetup/benchMcpUser.json
        WRITES <runsDirPath>/mcpBeforeS2/: the MCP stage's questions once each, through the bench's MCP door; SPENDS

EXIT STATUS
    0 every answer written; 1 a refusal or a failure (the message names it); 2 bad arguments.

FILES
    questionSet.json, lib/questionSetFile.js, lib/graphFigureReader.js, lib/answerChecks.js, lib/mcpDoor.js,
    lib/mcpBenchLogin.js

NOTES
    Answers vary from run to run. The runner records; scoreQuestionSet.js judges.

SEE ALSO
    scoreQuestionSet.js, README.md
`;

const commandLineParameters = commandLineParser.getParameters({ noFunctions: true });
const { switches, values } = commandLineParameters;

if (switches.help || switches.h || values.help) {
	console.log(HELP_TEXT);
	process.exit(0);
}

const badArguments = (problemText) => {
	console.error(`runQuestionSet: ${problemText}\n  usage: node runQuestionSet.js --stage=one|two --label=LABEL [-figuresOnly] [-mockApi]\n  (runQuestionSet.js -help for the full page)`);
	process.exit(2);
};
const stageName = (values.stage || [])[0];
const runLabel = (values.label || [])[0];
if (!stageName) badArguments('--stage is required');
if (!runLabel || !LABEL_PATTERN.test(runLabel)) badArguments(`--label is required, letters, digits, _ and - only (got ${JSON.stringify(runLabel)})`);
const questionSetFilePath = path.resolve((values.questionSetFile || [])[0] || DEFAULT_QUESTION_SET_FILE_PATH);
const runsDirPath = path.resolve((values.runsDirPath || [])[0] || DEFAULT_RUNS_DIR_PATH);
const labelDirPath = path.join(runsDirPath, runLabel);
const spendLedgerFilePath = path.join(runsDirPath, SPEND_LEDGER_FILE_NAME);
const onlyQuestionRefIdList = values.questionRefIdList ? values.questionRefIdList.join(',').split(',').filter(Boolean) : null;
const DOOR_NAME_LIST = ['askMilo', 'mcp'];
const doorName = (values.door || ['askMilo'])[0];
if (!DOOR_NAME_LIST.includes(doorName)) badArguments(`--door must be one of ${DOOR_NAME_LIST.join(', ')} (got ${JSON.stringify(doorName)})`);
const mcpBaseUrl = (values.mcpBaseUrl || [])[0];
const mcpCredentialFilePath = (values.mcpCredentialFile || [])[0];
if (doorName === 'mcp' && (!mcpBaseUrl || !mcpCredentialFilePath)) badArguments('--door=mcp needs --mcpBaseUrl and --mcpCredentialFile');
if (doorName === 'mcp' && switches.mockApi) badArguments("-mockApi is askMilo's; the MCP door has no canned answers");
const runCountText = (values.runCount || [])[0];
if (runCountText !== undefined && !/^[1-9][0-9]*$/.test(runCountText)) badArguments(`--runCount must be a whole number of at least 1 (got ${JSON.stringify(runCountText)})`);

// the model API key for the MCP door: askMilo.ini's own, from this checkout's configs (the file askMilo itself reads); never printed
const anthropicApiKeyFor = () => {
	const { configDirPath, refusalText } = goldenContainerNameFor();
	if (refusalText) return { refusalText };
	const configFileProcessor = require(path.join(codeRootPath, 'cli', 'lib.d', 'data-model-explorer', 'node_modules', 'qtools-config-file-processor'));
	const askMiloConfig = configFileProcessor.getConfig('askMilo.ini', configDirPath, { resolve: false }).askMilo || {};
	const anthropicApiKey = askMiloConfig.anthropicApiKey;
	if (typeof anthropicApiKey !== 'string' || !anthropicApiKey.startsWith('sk-ant-')) return { refusalText: `no usable anthropicApiKey in ${configDirPath}askMilo.ini [askMilo]` };
	return { anthropicApiKey };
};

// ---- spend: the ledger is read fresh before every question, so two runners cannot both believe they are under

const readSpendLedger = () => {
	if (!fs.existsSync(spendLedgerFilePath)) return { totalUsd: 0, dearestUsd: 0 };
	const entryList = fs.readFileSync(spendLedgerFilePath, 'utf8').split('\n').filter(Boolean).map((lineText) => JSON.parse(lineText));
	return {
		totalUsd: entryList.reduce((soFar, oneEntry) => soFar + oneEntry.usd, 0),
		dearestUsd: entryList.reduce((soFar, oneEntry) => Math.max(soFar, oneEntry.usd), 0),
	};
};

// ---- one askMilo run

const askOnce = ({ questionSet, question, runNumber, mockApi }, callback) => {
	const askMiloInput = {
		switches: { noSave: true, json: true, verbose: true, ...(mockApi ? { mockApi: true } : {}) },
		values: { firstPrompt: [questionSet.firstPromptName], model: [questionSet.modelName], aiToolsSuppressed: [questionSet.suppressedProviderList.join(',')] },
		fileList: [question.questionText],
	};
	const startedAt = new Date();
	const child = spawn(process.execPath, [ASK_MILO_FILE_PATH], { cwd: path.dirname(ASK_MILO_FILE_PATH), env: process.env });
	let stdoutText = '';
	let stderrText = '';
	child.stdout.on('data', (chunk) => { stdoutText += chunk; });
	child.stderr.on('data', (chunk) => { stderrText += chunk; });
	child.on('error', (spawnError) => callback(`askMilo did not start: ${spawnError.message}`));
	child.on('close', (exitCode) => {
		const jsonStartIndex = stdoutText.indexOf('{');
		let askMiloReport = null;
		if (jsonStartIndex !== -1) {
			try { askMiloReport = JSON.parse(stdoutText.slice(jsonStartIndex)); } catch (parseError) { askMiloReport = null; }
		}
		if (exitCode !== 0 || !askMiloReport || typeof askMiloReport.response !== 'string') {
			callback(`askMilo failed on ${question.questionRefId} run ${runNumber} (exit ${exitCode}): ${stderrText.split('\n').filter((lineText) => /error|fail/i.test(lineText)).slice(-3).join(' | ') || stdoutText.slice(0, 300)}`);
			return;
		}
		const toolCallList = stderrText.split('\n').map((lineText) => lineText.match(TOOL_CALL_LINE_PATTERN)).filter(Boolean)
			.reduce((soFar, lineMatch) => soFar.concat(lineMatch[1].split(',').map((toolName) => toolName.trim())), []);
		callback('', {
			questionRefId: question.questionRefId,
			runNumber,
			questionText: question.questionText,
			modelName: askMiloReport.model,
			promptName: askMiloReport.promptName,
			answerText: askMiloReport.response,
			toolCallList,
			stopReason: askMiloReport.stopReason,
			answerCutOff: askMiloReport.answerCutOff,
			costUsd: askMiloReport.cost.usd,
			inputTokenCount: askMiloReport.cost.inputTokens,
			outputTokenCount: askMiloReport.cost.outputTokens,
			elapsedSeconds: askMiloReport.elapsedSeconds,
			startedAt: startedAt.toISOString(),
			mockApi: !!mockApi,
		});
	});
	child.stdin.end(JSON.stringify(askMiloInput));
};

// ---- resume: read the stopped run's own records for lib/runResume.js

const readRunRecordsFor = () => {
	const figuresFilePath = path.join(labelDirPath, 'figures.json');
	const snapshotFilePath = path.join(labelDirPath, 'questionSet.snapshot.json');
	return {
		runFigures: fs.existsSync(figuresFilePath) ? JSON.parse(fs.readFileSync(figuresFilePath, 'utf8')) : null,
		runQuestionSet: fs.existsSync(snapshotFilePath) ? JSON.parse(fs.readFileSync(snapshotFilePath, 'utf8')) : null,
	};
};

// ---- the run

const taskList = new taskListPlus();

taskList.push((args, next) => readQuestionSet({ questionSetFilePath }, (err, questionSet) => {
	if (err) { next(err, args); return; }
	const { stageQuestionList, refusalText } = questionListForStage({ questionSet, stageName });
	if (refusalText) { next(refusalText, args); return; }
	const unknownRefIdList = (onlyQuestionRefIdList || []).filter((questionRefId) => !stageQuestionList.some((oneQuestion) => oneQuestion.questionRefId === questionRefId));
	if (unknownRefIdList.length) { next(`--questionRefIdList names ${unknownRefIdList.join(', ')}, not in stage '${stageName}'`, args); return; }
	const askedQuestionList = onlyQuestionRefIdList ? stageQuestionList.filter((oneQuestion) => onlyQuestionRefIdList.includes(oneQuestion.questionRefId)) : stageQuestionList;
	const runCount = runCountText === undefined ? questionSet.runCount : Number(runCountText);
	if (runCount > questionSet.runCount) { next(`--runCount ${runCount} is more than the question file's runCount ${questionSet.runCount}`, args); return; }
	if (doorName === 'mcp') {
		const doorRefusalText = mcpDoorRefusalFor(questionSet);
		if (doorRefusalText) { next(`--door=mcp refused: ${doorRefusalText}`, args); return; }
		const { anthropicApiKey, refusalText: keyRefusalText } = anthropicApiKeyFor();
		if (keyRefusalText) { next(`--door=mcp refused: ${keyRefusalText}`, args); return; }
		next('', { ...args, questionSet, askedQuestionList, runCount, anthropicApiKey });
		return;
	}
	next('', { ...args, questionSet, askedQuestionList, runCount });
}));

taskList.push((args, next) => readFigures({ figureList: args.questionSet.figureList }, (err, { figureByName, goldenContainerName } = {}) => {
	if (err) { next(err, args); return; }
	next('', { ...args, figureByName, goldenContainerName });
}));

taskList.push((args, next) => {
	if (switches.figuresOnly) { next('', { ...args, figuresOnlyDone: true }); return; }
	if (switches.resume) {
		const refusalText = resumeRefusalFor({ ...readRunRecordsFor(), questionSet: args.questionSet, figureByName: args.figureByName, goldenContainerName: args.goldenContainerName, stageName });
		if (refusalText) { next(`-resume refused: ${refusalText}`, args); return; }
		const { runFigures } = readRunRecordsFor();
		const labelDoorName = runFigures.door || 'askMilo';
		const labelRunCount = runFigures.runCount || args.questionSet.runCount;
		if (labelDoorName !== doorName || labelRunCount !== args.runCount) { next(`-resume refused: the label was asked through door ${labelDoorName}, ${labelRunCount} runs each; this call asks door ${doorName}, ${args.runCount} runs`, args); return; }
		next('', args);
		return;
	}
	if (fs.existsSync(labelDirPath)) { next(`label folder ${labelDirPath} already exists; a label is never overwritten (-resume goes on with a stopped run)`, args); return; }
	fs.mkdirSync(labelDirPath, { recursive: true });
	fs.writeFileSync(path.join(labelDirPath, 'figures.json'), JSON.stringify({
		goldenContainerName: args.goldenContainerName, readAt: new Date().toISOString(), questionSetFilePath, stageName, figureByName: args.figureByName,
		door: doorName, runCount: args.runCount, ...(doorName === 'mcp' ? { mcpBaseUrl } : {}),
	}, null, '\t') + '\n');
	fs.copyFileSync(questionSetFilePath, path.join(labelDirPath, 'questionSet.snapshot.json'));
	next('', args);
});

taskList.push((args, next) => {
	if (args.figuresOnlyDone) { next('', args); return; }
	const askTaskList = new taskListPlus();
	const writtenFileNameList = [];
	args.askedQuestionList.forEach((question) => {
		for (let runNumber = 1; runNumber <= args.runCount; runNumber++) {
			askTaskList.push((askArgs, askNext) => {
				const presentFileNameList = fs.existsSync(labelDirPath) ? fs.readdirSync(labelDirPath) : [];
				if (answerIsAlreadyPresent({ resume: switches.resume === true, presentFileNameList, questionRefId: question.questionRefId, runNumber })) { askNext('', askArgs); return; }
				const { totalUsd, dearestUsd } = readSpendLedger();
				if (!switches.mockApi && totalUsd + dearestUsd > args.questionSet.spendCapUsd) {
					askNext(`spend cap: the ledger holds $${totalUsd.toFixed(4)} and the dearest answer so far cost $${dearestUsd.toFixed(4)}; the next would pass spendCapUsd $${args.questionSet.spendCapUsd}. Stopped before ${question.questionRefId} run ${runNumber}.`, askArgs);
					return;
				}
				const askThroughDoor = doorName === 'mcp'
					? (doorCallback) => askOnceThroughMcp({ questionSet: args.questionSet, question, runNumber, baseUrl: mcpBaseUrl, credentialFilePath: mcpCredentialFilePath, anthropicApiKey: args.anthropicApiKey }, doorCallback)
					: (doorCallback) => askOnce({ questionSet: args.questionSet, question, runNumber, mockApi: switches.mockApi }, doorCallback);
				askThroughDoor((err, answerRecord) => {
					if (err) { askNext(err, askArgs); return; }
					const answerFileName = answerFileNameFor({ questionRefId: question.questionRefId, runNumber });
					fs.writeFileSync(path.join(labelDirPath, answerFileName), JSON.stringify(answerRecord, null, '\t') + '\n');
					writtenFileNameList.push(answerFileName);
					if (!switches.mockApi) {
						fs.appendFileSync(spendLedgerFilePath, JSON.stringify({ runLabel, questionRefId: question.questionRefId, runNumber, usd: answerRecord.costUsd, at: new Date().toISOString() }) + '\n');
					}
					console.error(`${answerFileName}: $${answerRecord.costUsd.toFixed(4)}, ${answerRecord.toolCallList.length} tool calls, ${answerRecord.elapsedSeconds.toFixed(0)}s; ledger now $${readSpendLedger().totalUsd.toFixed(4)}`);
					askNext('', askArgs);
				});
			});
		}
	});
	pipeRunner(askTaskList.getList(), {}, (err) => next(err, { ...args, writtenFileNameList }));
});

pipeRunner(taskList.getList(), {}, (err, args) => {
	if (args && args.figuresOnlyDone) {
		console.log(JSON.stringify({ goldenContainerName: args.goldenContainerName, figureByName: args.figureByName }, null, '\t'));
	}
	if (err) {
		console.error(`runQuestionSet: ${err}`);
		process.exitCode = 1;
		return;
	}
	if (args && !args.figuresOnlyDone) {
		console.log(`runQuestionSet: ${args.writtenFileNameList.length} answer files written to ${labelDirPath}; spend ledger total $${readSpendLedger().totalUsd.toFixed(4)}`);
	}
});
