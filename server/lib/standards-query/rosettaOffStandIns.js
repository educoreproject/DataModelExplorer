'use strict';
// rosettaOffStandIns.js — what the standards query core is given for Rosetta while Rosetta is OFF BY NAME (dmeOffOldForge-121626): every Rosetta
// operation answers the refusal in rosettaOffSwitch.json through the core's own injection points, so each door shapes it as it shapes any refusal.
// One module, so the access point (accessPoints.d/standards-query.js) and the live test harness (test/lib/rosettaLiveHarness.js) build the same thing.
//   rosettaOffStandInsFor({ registry }) → { rosettaRetrieval, rosettaJobService, rosettaInterpreter }

const ROSETTA_OFF_SWITCH = require('./rosettaOffSwitch.json');

const rosettaOffAnswerFor = (operationName) => ({ answer: { refusedByName: operationName, refusalName: ROSETTA_OFF_SWITCH.refusalName, reason: ROSETTA_OFF_SWITCH.refusalReason } });

const rosettaOffStandInsFor = ({ registry }) => {
	// each job action's operation name, read once here, so a switch file naming an action the registry lacks stops the build by name
	const operationNameByJobActionName = ROSETTA_OFF_SWITCH.jobActionNameList.reduce((soFar, jobActionName) => {
		const operationRow = registry.operationList.find((oneRow) => oneRow.jobActionName === jobActionName);
		if (!operationRow) {
			throw new Error(`rosettaOffStandIns REFUSED: rosettaOffSwitch.json names job action '${jobActionName}', which no operation of the registry declares`);
		}
		return { ...soFar, [jobActionName]: operationRow.operationName };
	}, {});
	return {
		rosettaRetrieval: { runRetrieval: (unusedContext, done) => done('', rosettaOffAnswerFor('rosettaRetrieval')) },
		rosettaJobService: Object.keys(operationNameByJobActionName).reduce((soFar, jobActionName) => ({ ...soFar, [jobActionName]: (unusedContext, done) => done('', rosettaOffAnswerFor(operationNameByJobActionName[jobActionName])) }), {}),
		rosettaInterpreter: { interpretText: ({ refusedByName }, done) => done('', rosettaOffAnswerFor(refusedByName).answer) },
	};
};

module.exports = { rosettaOffStandInsFor };
