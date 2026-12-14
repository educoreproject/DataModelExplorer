'use strict';

// questionSetFile.js — reads questionSet.json and refuses, by name, anything the runner or the scorer could
// otherwise read wrongly: a stage with no questions, a question named in a stage that does not exist, a check of an
// unknown kind, a check naming a figure the file does not declare. Nothing is defaulted.

const fs = require('fs');
const { checkRefusalFor } = require('./answerChecks');

const REQUIRED_TOP_PROPERTY_LIST = ['questionSetName', 'modelName', 'firstPromptName', 'suppressedProviderList', 'runCount', 'spendCapUsd', 'stageQuestionRefIdList', 'figureList', 'questionList'];

const refusalListFor = (questionSet) => {
	const refusalList = [];
	REQUIRED_TOP_PROPERTY_LIST.filter((propertyName) => questionSet[propertyName] === undefined).forEach((propertyName) => refusalList.push(`lacks ${propertyName}`));
	if (refusalList.length) return refusalList;

	if (!Number.isInteger(questionSet.runCount) || questionSet.runCount < 1) refusalList.push(`runCount must be a whole number of at least 1 (got ${JSON.stringify(questionSet.runCount)})`);
	if (typeof questionSet.spendCapUsd !== 'number' || !(questionSet.spendCapUsd > 0)) refusalList.push(`spendCapUsd must be a positive number (got ${JSON.stringify(questionSet.spendCapUsd)})`);

	const figureNameList = questionSet.figureList.map((oneFigure) => oneFigure.figureName);
	questionSet.figureList.forEach((oneFigure) => {
		if (typeof oneFigure.figureName !== 'string' || typeof oneFigure.figureCypher !== 'string') refusalList.push(`figure ${JSON.stringify(oneFigure.figureName)} needs figureName and figureCypher`);
		else if (!oneFigure.figureCypher.includes(` AS ${oneFigure.figureName}`)) refusalList.push(`figure '${oneFigure.figureName}': its Cypher returns no column named ${oneFigure.figureName}`);
	});
	figureNameList.filter((figureName, index) => figureNameList.indexOf(figureName) !== index).forEach((figureName) => refusalList.push(`figure '${figureName}' is declared twice`));

	const questionRefIdList = questionSet.questionList.map((oneQuestion) => oneQuestion.questionRefId);
	questionSet.questionList.forEach((oneQuestion) => {
		if (typeof oneQuestion.questionText !== 'string' || oneQuestion.questionText === '') refusalList.push(`question '${oneQuestion.questionRefId}' has no questionText`);
		if (!Array.isArray(oneQuestion.checkList)) { refusalList.push(`question '${oneQuestion.questionRefId}' has no checkList`); return; }
		oneQuestion.checkList.forEach((oneCheck) => {
			const checkRefusalText = checkRefusalFor(oneCheck);
			if (checkRefusalText) refusalList.push(`question '${oneQuestion.questionRefId}': ${checkRefusalText}`);
			[oneCheck.figureName, ...(oneCheck.figureNameList || [])].filter((figureName) => figureName !== undefined && !figureNameList.includes(figureName))
				.forEach((figureName) => refusalList.push(`question '${oneQuestion.questionRefId}', check '${oneCheck.checkName}': figure '${figureName}' is not declared in figureList`));
		});
	});

	Object.keys(questionSet.stageQuestionRefIdList).forEach((stageName) => {
		const stageRefIdList = questionSet.stageQuestionRefIdList[stageName];
		if (!Array.isArray(stageRefIdList) || stageRefIdList.length === 0) { refusalList.push(`stage '${stageName}' lists no questions`); return; }
		stageRefIdList.filter((questionRefId) => !questionRefIdList.includes(questionRefId)).forEach((questionRefId) => refusalList.push(`stage '${stageName}' names question '${questionRefId}', which the file does not hold`));
	});
	return refusalList;
};

// callback(errText, questionSet)
const readQuestionSet = ({ questionSetFilePath }, callback) => {
	fs.readFile(questionSetFilePath, 'utf8', (readError, fileText) => {
		if (readError) { callback(`questionSetFile: cannot read ${questionSetFilePath}: ${readError.message}`); return; }
		let questionSet;
		try { questionSet = JSON.parse(fileText); } catch (parseError) { callback(`questionSetFile: ${questionSetFilePath} is not JSON: ${parseError.message}`); return; }
		const refusalList = refusalListFor(questionSet);
		if (refusalList.length) { callback(`questionSetFile: ${questionSetFilePath} refused:\n  ${refusalList.join('\n  ')}`); return; }
		callback('', questionSet);
	});
};

// the questions of one stage, in the stage's order; refuses an unknown stage by name
const questionListForStage = ({ questionSet, stageName }) => {
	const stageRefIdList = questionSet.stageQuestionRefIdList[stageName];
	if (!stageRefIdList) return { refusalText: `stage '${stageName}' is not one of ${Object.keys(questionSet.stageQuestionRefIdList).join(', ')}` };
	return { stageQuestionList: stageRefIdList.map((questionRefId) => questionSet.questionList.find((oneQuestion) => oneQuestion.questionRefId === questionRefId)) };
};

module.exports = Object.freeze({ readQuestionSet, refusalListFor, questionListForStage });
