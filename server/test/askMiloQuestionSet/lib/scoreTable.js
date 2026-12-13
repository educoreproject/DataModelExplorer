'use strict';

// scoreTable.js — turns answer files into the score table: for each question's check, how many of the runs held it.
// Pure: the answers and the figures come in, rows and markdown go out. One column per run label, so a "before" and an
// "after" sit side by side.

const { evaluateCheck } = require('./answerChecks');

// rowList: one row per (question, check) of the question set, in file order, with a cell per label
const scoreRowListFor = ({ questionSet, answerRecordListByLabel, figureByName }) => {
	const labelList = Object.keys(answerRecordListByLabel);
	const rowList = [];
	questionSet.questionList.forEach((question) => {
		const answeredInAnyLabel = labelList.some((runLabel) => answerRecordListByLabel[runLabel].some((oneRecord) => oneRecord.questionRefId === question.questionRefId));
		if (!answeredInAnyLabel) return;
		if (question.checkList.length === 0) {
			rowList.push({ questionRefId: question.questionRefId, checkName: '(no checks yet)', cellByLabel: {} });
			return;
		}
		question.checkList.forEach((check) => {
			const cellByLabel = {};
			labelList.forEach((runLabel) => {
				const answerRecordList = answerRecordListByLabel[runLabel].filter((oneRecord) => oneRecord.questionRefId === question.questionRefId);
				const verdictList = answerRecordList.map((oneRecord) => ({ runNumber: oneRecord.runNumber, ...evaluateCheck({ answerText: oneRecord.answerText, check, figureByName }) }));
				cellByLabel[runLabel] = { heldCount: verdictList.filter((oneVerdict) => oneVerdict.held).length, runCount: verdictList.length, verdictList };
			});
			rowList.push({ questionRefId: question.questionRefId, checkName: check.checkName, cellByLabel });
		});
	});
	return { labelList, rowList };
};

const cellText = (cell) => (cell ? `${cell.heldCount}/${cell.runCount}` : '-');

const scoreMarkdownFor = ({ labelList, rowList }) => {
	const headerLine = `| question | check | ${labelList.join(' | ')} |`;
	const separatorLine = `|:---|:---|${labelList.map(() => ':---').join('|')}|`;
	const rowLineList = rowList.map((oneRow) => `| ${oneRow.questionRefId} | ${oneRow.checkName} | ${labelList.map((runLabel) => cellText(oneRow.cellByLabel[runLabel])).join(' | ')} |`);
	return [headerLine, separatorLine, ...rowLineList].join('\n') + '\n';
};

module.exports = Object.freeze({ scoreRowListFor, scoreMarkdownFor });
