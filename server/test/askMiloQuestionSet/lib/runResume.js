'use strict';

// runResume.js — when a stopped run (a label the spend cap halted) may be continued, and which answers it still needs.
// Pure: the run's own records and the present reading come in; a refusal text, or the skip decision, goes out.
// A run is continued only when nothing that shapes an answer has changed: the graph, every figure, the stage, the model,
// the prompt name, the suppressed tools, the run count, the figures' Cypher, and every question and check. The spend cap
// is the one property allowed to differ, since raising it is why a run is resumed.

const PROPERTY_THAT_MUST_MATCH_LIST = ['modelName', 'firstPromptName', 'suppressedProviderList', 'runCount', 'figureList', 'questionList', 'stageQuestionRefIdList'];

const resumeRefusalFor = ({ runFigures, runQuestionSet, questionSet, figureByName, goldenContainerName, stageName }) => {
	if (!runFigures || !runQuestionSet) return 'the label holds no figures.json and questionSet.snapshot.json to resume from';
	if (runFigures.goldenContainerName !== goldenContainerName) return `the run read ${runFigures.goldenContainerName}, this reads ${goldenContainerName}`;
	if (runFigures.stageName !== stageName) return `the run was stage ${runFigures.stageName}, this is stage ${stageName}`;
	const differingFigureNameList = Object.keys({ ...runFigures.figureByName, ...figureByName })
		.filter((figureName) => JSON.stringify(runFigures.figureByName[figureName]) !== JSON.stringify(figureByName[figureName]));
	if (differingFigureNameList.length) return `figures differ from the run's reading: ${differingFigureNameList.join(', ')}`;
	const differingPropertyList = PROPERTY_THAT_MUST_MATCH_LIST.filter((propertyName) => JSON.stringify(runQuestionSet[propertyName]) !== JSON.stringify(questionSet[propertyName]));
	if (differingPropertyList.length) return `the question file differs from the run's snapshot in ${differingPropertyList.join(', ')}`;
	return '';
};

const answerFileNameFor = ({ questionRefId, runNumber }) => `${questionRefId}_run${runNumber}.json`;

// a resumed run asks only for the answer files the label lacks; a fresh run asks for all
const answerIsAlreadyPresent = ({ resume, presentFileNameList, questionRefId, runNumber }) => resume === true && presentFileNameList.includes(answerFileNameFor({ questionRefId, runNumber }));

module.exports = Object.freeze({ resumeRefusalFor, answerIsAlreadyPresent, answerFileNameFor });
