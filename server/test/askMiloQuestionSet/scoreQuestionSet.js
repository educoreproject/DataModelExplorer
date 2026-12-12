#!/usr/bin/env node
'use strict';

// scoreQuestionSet.js — scores a run of the askMilo question set (EDUcoreDmeOntology finish, phase S0).
// See HELP_TEXT below, or run with -help.

const fs = require('fs');
const path = require('path');
const commandLineParser = require('qtools-parse-command-line');
const { pipeRunner, taskListPlus } = new (require('qtools-asynchronous-pipe-plus'))();
const { readQuestionSet } = require('./lib/questionSetFile');
const { readFigures, codeRootPath } = require('./lib/graphFigureReader');
const { scoreRowListFor, scoreMarkdownFor } = require('./lib/scoreTable');

const DEFAULT_RUNS_DIR_PATH = path.join(codeRootPath, '..', 'dataStores', 'askMiloQuestionSetRuns');
const ANSWER_FILE_NAME_PATTERN = /^q\d+_run\d+\.json$/;
const LABEL_PATTERN = /^[A-Za-z0-9_-]+$/;

const HELP_TEXT = `
NAME
    scoreQuestionSet.js — score the answers of one or more runs of the askMilo question set

SYNOPSIS
    node scoreQuestionSet.js LABEL [OTHER_LABEL ...] [--questionSetFile=PATH] [--runsDirPath=PATH] [--tableFile=PATH] [-help]

DESCRIPTION
    Reads every answer file of each label from <runsDirPath>/<label>/, re-reads every figure of the question file
    from the graph the DME CLI reads, applies each question's checks (lib/answerChecks.js), and prints a markdown
    table: one row per check, one column per label, each cell "held/runs". The first label's folder also receives
    the table, as scoreTable.md (one label) or scoreTable.<labels joined by _vs_>.md.

    If a figure read now differs from the one the first label's run read (its figures.json), both are printed and
    the table uses the figure read now. The table is evidence of what changed, not a gate.

OPTIONS
    LABEL ...                required, one or more. The first is the run the table is written beside.
    --questionSetFile=PATH   optional; default the first label's questionSet.snapshot.json (the file it was run with).
    --runsDirPath=PATH       optional; default <system>/dataStores/askMiloQuestionSetRuns, as runQuestionSet.js.
    --tableFile=PATH         optional; write the table here instead of beside the first label.
    -help, --help, -h        print this page.

EXAMPLES
    node scoreQuestionSet.js before
        WRITES <runsDirPath>/before/scoreTable.md and prints it
    node scoreQuestionSet.js afterS1 before
        WRITES <runsDirPath>/afterS1/scoreTable.afterS1_vs_before.md: the two runs side by side
    node scoreQuestionSet.js before --questionSetFile=/tmp/plantedFault.json --tableFile=/tmp/plantedFault.md
        WRITES /tmp/plantedFault.md: the before answers scored against a changed question file

EXIT STATUS
    0 the table was written; 1 a refusal or a failure (the message names it); 2 bad arguments.

FILES
    questionSet.json, lib/scoreTable.js, lib/answerChecks.js, lib/graphFigureReader.js

SEE ALSO
    runQuestionSet.js, README.md
`;

const commandLineParameters = commandLineParser.getParameters({ noFunctions: true });
const { switches, values, fileList } = commandLineParameters;

if (switches.help || switches.h || values.help) {
	console.log(HELP_TEXT);
	process.exit(0);
}
const badArguments = (problemText) => {
	console.error(`scoreQuestionSet: ${problemText}\n  usage: node scoreQuestionSet.js LABEL [OTHER_LABEL ...]\n  (scoreQuestionSet.js -help for the full page)`);
	process.exit(2);
};
const runLabelList = fileList;
if (runLabelList.length === 0) badArguments('at least one LABEL is required');
runLabelList.filter((runLabel) => !LABEL_PATTERN.test(runLabel)).forEach((runLabel) => badArguments(`label ${JSON.stringify(runLabel)} has characters other than letters, digits, _ and -`));
const runsDirPath = path.resolve((values.runsDirPath || [])[0] || DEFAULT_RUNS_DIR_PATH);
const firstLabelDirPath = path.join(runsDirPath, runLabelList[0]);
const questionSetFilePath = path.resolve((values.questionSetFile || [])[0] || path.join(firstLabelDirPath, 'questionSet.snapshot.json'));
const tableFilePath = path.resolve((values.tableFile || [])[0] || path.join(firstLabelDirPath, runLabelList.length === 1 ? 'scoreTable.md' : `scoreTable.${runLabelList.join('_vs_')}.md`));

const taskList = new taskListPlus();

taskList.push((args, next) => {
	const missingLabelList = runLabelList.filter((runLabel) => !fs.existsSync(path.join(runsDirPath, runLabel)));
	if (missingLabelList.length) { next(`no run folder for ${missingLabelList.join(', ')} in ${runsDirPath}`, args); return; }
	const answerRecordListByLabel = {};
	runLabelList.forEach((runLabel) => {
		const labelDirPath = path.join(runsDirPath, runLabel);
		answerRecordListByLabel[runLabel] = fs.readdirSync(labelDirPath).filter((fileName) => ANSWER_FILE_NAME_PATTERN.test(fileName)).sort()
			.map((fileName) => JSON.parse(fs.readFileSync(path.join(labelDirPath, fileName), 'utf8')));
	});
	const emptyLabelList = runLabelList.filter((runLabel) => answerRecordListByLabel[runLabel].length === 0);
	if (emptyLabelList.length) { next(`no answer files in ${emptyLabelList.join(', ')}`, args); return; }
	next('', { ...args, answerRecordListByLabel });
});

taskList.push((args, next) => readQuestionSet({ questionSetFilePath }, (err, questionSet) => {
	if (err) { next(err, args); return; }
	next('', { ...args, questionSet });
}));

taskList.push((args, next) => readFigures({ figureList: args.questionSet.figureList }, (err, { figureByName, goldenContainerName } = {}) => {
	if (err) { next(err, args); return; }
	const runFiguresFilePath = path.join(firstLabelDirPath, 'figures.json');
	const runFigures = fs.existsSync(runFiguresFilePath) ? JSON.parse(fs.readFileSync(runFiguresFilePath, 'utf8')) : null;
	const differenceList = [];
	if (!runFigures) differenceList.push(`${runFiguresFilePath} is absent: no reading from the run to compare`);
	else {
		if (runFigures.goldenContainerName !== goldenContainerName) differenceList.push(`graph: the run read ${runFigures.goldenContainerName}, scoring reads ${goldenContainerName}`);
		Object.keys(figureByName).filter((figureName) => JSON.stringify(runFigures.figureByName[figureName]) !== JSON.stringify(figureByName[figureName]))
			.forEach((figureName) => differenceList.push(`figure ${figureName}: the run read ${JSON.stringify(runFigures.figureByName[figureName])}, scoring reads ${JSON.stringify(figureByName[figureName])}`));
	}
	next('', { ...args, figureByName, goldenContainerName, differenceList });
}));

taskList.push((args, next) => {
	const scoreTable = scoreRowListFor({ questionSet: args.questionSet, answerRecordListByLabel: args.answerRecordListByLabel, figureByName: args.figureByName });
	const headerText = `Question set ${args.questionSet.questionSetName} v${args.questionSet.questionSetVersion}, scored ${new Date().toISOString()} against ${args.goldenContainerName}; question file ${questionSetFilePath}\n\n`;
	const differenceText = args.differenceList.length ? `Figures that differ from the run's reading:\n${args.differenceList.map((differenceLine) => `- ${differenceLine}`).join('\n')}\n\n` : 'Every figure read now equals the run\'s reading.\n\n';
	const tableText = headerText + differenceText + scoreMarkdownFor(scoreTable);
	fs.writeFileSync(tableFilePath, tableText);
	next('', { ...args, tableText });
});

pipeRunner(taskList.getList(), {}, (err, args) => {
	if (err) {
		console.error(`scoreQuestionSet: ${err}`);
		process.exitCode = 1;
		return;
	}
	console.log(args.tableText);
	console.log(`scoreQuestionSet: table written to ${tableFilePath}`);
});
