'use strict';
// rosetta-size-live.test.js — the Rosetta half of the standing size gate (P3's G3.10), moved here from standards-query-size-live.test.js when Rosetta came into the
// website (dmeOffOldForge-121626): that file runs on a harness without Rosetta, this one on rosettaLiveHarness with a fake vendor at the model client's network seam.
// Two answers must stay within the summary bound: rosetta/retrieval for 20 fields on every hub, and a judged job's summary at its largest (50 fields, two hubs, all strong).

const { openHarness, holdOutSubjectsOf } = require('./lib/rosettaLiveHarness');
const { fakeJudgeVendorFor, pickOf } = require('./lib/fakeJudgeVendor');

const SUMMARY_BYTE_BOUND = 20000;
const anonymous = { kind: 'anonymous', userRefId: '', role: '' };

let failedCount = 0;
let passedCount = 0;
const ok = (testName, condition, detailText) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}${detailText ? ` — ${detailText}` : ''}`);
};

const boundBytes = Number(process.env.SIZE_GATE_BYTE_BOUND || SUMMARY_BYTE_BOUND); // the observed-failing run sets this; nothing else does

openHarness({}, (harnessError, harness) => {
	if (harnessError === 'noGraph') {
		console.log('  SKIP: rosetta-size-live: no graph is reachable');
		process.exit(0);
	}
	if (harnessError) {
		console.log(`  FAIL: harness: ${harnessError}`);
		process.exit(1);
	}
	holdOutSubjectsOf({ goldenHandle: harness.goldenHandle, standardName: 'LIF', hubName: 'CEDS', subjectCount: 20, sampleSeed: '110426' }, (fixtureError, fixture) => {
		ok('the retrieval fixture reads', !fixtureError, fixtureError);
		const fieldList = fixture.subjectList.map(({ name, definition }) => ({ name, ...(definition ? { definition } : {}) }));
		harness.core.runOperation({ operationName: 'rosettaRetrieval', input: { fieldList }, principal: anonymous }, (unusedError, answer) => {
			const byteCount = Buffer.byteLength(answer.bodyText);
			ok(`rosetta/retrieval, 20 fields, every hub: ${byteCount} bytes, within ${boundBytes}`, answer.httpStatus === 200 && byteCount <= boundBytes, `status ${answer.httpStatus}`);
			// a judged job's summary, 50 fields on two hubs, every proposal strong: the largest a draft can be, since each strong line is a long uri. A fake vendor: nothing is spent.
			const vendor = fakeJudgeVendorFor({ answerFor: () => pickOf('1', 'strong', 'It means the same thing.') });
			const holder = {};
			const anyTextEmbedder = { batchSize: 20, embed: (textList, embedDone) => holder.goldenHandle.withReadSession((session, sessionDone) => session.run("MATCH (t:DmeEmbedText { _source: 'CEDS' }) RETURN t.textEmbedding AS vector LIMIT 1").then((queryResult) => sessionDone('', queryResult.records[0].get('vector')), (queryError) => sessionDone(String(queryError))), (vectorError, vector) => (vectorError ? embedDone(vectorError) : embedDone('', textList.map(() => vector)))) };
			openHarness({ vendorFetch: vendor.fetch, embedder: anyTextEmbedder, fuseOverrideValues: { judgeUsdPerFieldEstimate: 0.01 } }, (judgedHarnessError, judgedHarness) => holdOutSubjectsOf({ goldenHandle: (holder.goldenHandle = judgedHarness.goldenHandle), standardName: 'LIF', hubName: 'CEDS', subjectCount: 50, sampleSeed: '110526' }, (judgedFixtureError, judgedFixture) => {
				const principal = { kind: 'oauthUser', userRefId: 'sizeGate', role: 'user' };
				const seenNameCount = {};
				// fifty distinct names: a draft holds a term once, and a real schema's names are its own
				const judgedFieldList = judgedFixture.subjectList.map(({ name, definition }) => { seenNameCount[name] = (seenNameCount[name] || 0) + 1; return { name: seenNameCount[name] > 1 ? `${name}Text${seenNameCount[name]}` : name, ...(definition ? { definition } : {}) }; });
				judgedHarness.core.runOperation({ operationName: 'rosettaSubmit', input: { fieldList: judgedFieldList }, principal }, (submitError, submitAnswer) => {
					const { jobRefId } = JSON.parse(submitAnswer.bodyText).answer;
					const poll = () => judgedHarness.core.runOperation({ operationName: 'rosettaStatus', input: { jobRefId }, principal }, (statusError, statusAnswer) => {
						if (['queued', 'running'].includes(JSON.parse(statusAnswer.bodyText).answer.status)) {
							setTimeout(poll, 200);
							return;
						}
						judgedHarness.core.runOperation({ operationName: 'rosettaFetch', input: { jobRefId }, principal }, (fetchError, fetchAnswer) => {
							const judgedByteCount = Buffer.byteLength(fetchAnswer.bodyText);
							const judgedCounts = JSON.parse(fetchAnswer.bodyText).answer.counts.byHub;
							ok('the job holds fifty strong on each hub, so this is the largest summary a draft allows', judgedCounts.CEDS.proposedStrong === 50 && judgedCounts.CTDL.proposedStrong === 50, JSON.stringify(judgedCounts));
							ok(`rosetta/jobs/fetch, 50 fields, two hubs, all strong: ${judgedByteCount} bytes, within ${boundBytes}`, fetchAnswer.httpStatus === 200 && judgedByteCount <= boundBytes, `status ${fetchAnswer.httpStatus}`);
							console.log(`\nrosetta-size-live: ${passedCount} passed, ${failedCount} failed`);
							process.exit(failedCount === 0 ? 0 : 1);
						});
					});
					poll();
				});
			}));
		});
	});
});
