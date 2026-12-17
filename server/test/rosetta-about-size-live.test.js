'use strict';
// rosetta-about-size-live.test.js — two Rosetta checks that the Rosetta-free harness (test/lib/standardsQueryLiveHarness.js) skips by name since
// dmeOffOldForge-121626, run here on rosettaLiveHarness, where Rosetta is the website's own:
//   about        every worked example about lists for a Rosetta operation answers 200 with what its entry says (from standards-query-core-live's G5);
//                the four job operations need a judge and a job, and rosetta-judged-live.test.js runs those
//   sizeRefusal  each of Rosetta's own size refusals tells a person who to write to, from config (from size-refusal-contact-live)
// Skips by name when no graph is reachable.

const { openHarness } = require('./lib/rosettaLiveHarness');
const registry = require('../lib/standards-query/standardsQueryOperations.json');

const CONFIGURED_ADDRESS = 'someone@gate.example';
const ADMIN_PRINCIPAL = Object.freeze({ kind: 'siteUser', role: 'admin', userRefId: 'liveTest' });
const ANONYMOUS_PRINCIPAL = Object.freeze({ kind: 'anonymous', userRefId: '', role: '' });
const JOB_HANDLER_NAME = 'rosettaJobs';

let failedCount = 0;
let passedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

const deepDocument = (depthCount) => (depthCount === 0 ? { type: 'string' } : { type: 'object', properties: { deeper: deepDocument(depthCount - 1) } });
const SIZE_CASE_LIST = [
	{ refusalName: 'maxFieldListLength', operationName: 'rosettaRetrieval', input: { fieldList: Array.from({ length: 201 }, (unused, fieldIndex) => ({ name: `f${fieldIndex}` })) } },
	{ refusalName: 'fieldTextTooLong', operationName: 'rosettaRetrieval', input: { fieldList: [{ name: 'x'.repeat(100000) }] } },
	{ refusalName: 'depthExceeded', operationName: 'rosettaRetrieval', input: { jsonSchema: deepDocument(200) } },
];

const isRosettaRow = (registryRow) => registryRow.operationName.startsWith('rosetta');

openHarness({ doorOverrideValues: { sizeRefusalContactAddress: CONFIGURED_ADDRESS } }, (harnessError, harness) => {
	if (harnessError === 'noGraph') {
		console.log('  SKIP: rosetta-about-size-live: no graph is reachable');
		process.exit(0);
	}
	if (harnessError) {
		console.log(`  FAIL: harness: ${harnessError}`);
		process.exit(1);
	}
	const finish = () => harness.close(() => {
		console.log(`\nrosetta-about-size-live: ${passedCount} passed, ${failedCount} failed`);
		process.exit(failedCount === 0 ? 0 : 1);
	});

	const runSizeCase = (caseIndex) => {
		if (caseIndex >= SIZE_CASE_LIST.length) {
			finish();
			return;
		}
		const oneCase = SIZE_CASE_LIST[caseIndex];
		harness.core.runOperation({ operationName: oneCase.operationName, input: oneCase.input, principal: ANONYMOUS_PRINCIPAL }, (unusedError, answered) => {
			const answer = JSON.parse(answered.bodyText).answer;
			ok(`sizeRefusal ${oneCase.refusalName}: the refusal says who to write to, from config`, answer.refusalName === oneCase.refusalName && answer.contact === CONFIGURED_ADDRESS && answer.reason.includes(CONFIGURED_ADDRESS), `${answered.httpStatus} ${JSON.stringify(answer).slice(0, 240)}`);
			runSizeCase(caseIndex + 1);
		});
	};

	harness.core.runOperation({ operationName: 'about', input: {}, principal: ADMIN_PRINCIPAL }, (unusedError, aboutAnswer) => {
		const aboutBody = JSON.parse(aboutAnswer.bodyText).answer;
		const rosettaEntryList = aboutBody.operationList.filter((oneEntry) => {
			const registryRow = registry.operationList.find((row) => row.routeName === oneEntry.operation);
			return registryRow && isRosettaRow(registryRow) && registryRow.coreHandlerName !== JOB_HANDLER_NAME;
		});
		ok('about lists at least one Rosetta operation whose example this test runs', rosettaEntryList.length > 0, JSON.stringify(aboutBody.operationList.map((oneEntry) => oneEntry.operation)));
		const runNextExample = (entryIndex) => {
			if (entryIndex >= rosettaEntryList.length) {
				runSizeCase(0);
				return;
			}
			const oneEntry = rosettaEntryList[entryIndex];
			const registryRow = registry.operationList.find((row) => row.routeName === oneEntry.operation);
			const exampleInput = oneEntry.exampleBody || Object.fromEntries(new URL(oneEntry.exampleUrl).searchParams.entries());
			harness.core.runOperation({ operationName: registryRow.operationName, input: exampleInput, principal: ADMIN_PRINCIPAL }, (exampleError, exampleAnswer) => {
				const exampleBody = JSON.parse(exampleAnswer.bodyText);
				const exampleObject = registryRow.bodyForm === 'envelope' ? exampleBody.answer : exampleBody;
				const absentFieldList = registryRow.aboutEntry.expectedAnswerFieldList.filter((fieldName) => exampleObject[fieldName] === undefined || (Array.isArray(exampleObject[fieldName]) && exampleObject[fieldName].length === 0));
				ok(`about: the worked example of ${oneEntry.operation} answers 200 with what its entry says`, exampleAnswer.httpStatus === 200 && absentFieldList.length === 0, `${exampleAnswer.httpStatus} ${absentFieldList.join(', ')} ${exampleAnswer.bodyText.slice(0, 200)}`);
				runNextExample(entryIndex + 1);
			});
		};
		runNextExample(0);
	});
});
