# The askMilo question set

A fixed set of questions put to the real askMilo, several times each, so that a change to its prompt (or to the graph it reads) can be seen in its answers. Built for phase S0 of `educoreDmeOntology-finishWorkOrder-121226.md` (zNotesPlansDocs, 2026-12-12).

The answers vary from run to run. The score table shows, for each check, how many runs held it. It is evidence of what changed, not a gate that can be met by construction.

## Files

| File | What it is |
|:---|:---|
| `questionSet.json` | The questions, the checks on each answer, the fixed model, the run count, the spend cap, and every expected figure as its own Cypher. A figure is never typed in. |
| `runQuestionSet.js` | Asks one stage's questions through this checkout's `askMilo.js`, as the web DME does in Standard mode, and writes one answer file per run. |
| `scoreQuestionSet.js` | Re-reads the figures, applies the checks, and writes the score table for one label, or several side by side. |
| `lib/answerChecks.js` | The check kinds, as a registry. |
| `lib/questionSetFile.js` | Reads the question file and refuses, by name, anything malformed. |
| `lib/graphFigureReader.js` | Reads the figures from the graph the DME CLI reads (`goldenContainerName` in this checkout's configs). |
| `lib/scoreTable.js` | Turns answers and figures into the table. |
| `*.test.js` | Hermetic tests of the three libraries. Each proves its conjuncts and watches each one go red under a named mutation. They run in `server/test/runServerSuite.sh`. |

## Running it

Each command's `-help` page has the details.

```
node runQuestionSet.js --stage=one --label=x -figuresOnly     # print the figures; writes nothing
node runQuestionSet.js --stage=one --label=before             # 10 questions x 3 runs; SPENDS
node scoreQuestionSet.js before                               # the table, beside the run
node scoreQuestionSet.js afterS1 before                       # two runs side by side
```

Runs are written to `<system>/dataStores/askMiloQuestionSetRuns/<label>/`, where `<system>` is the folder that holds this checkout's `code` folder. The checkout's own configs decide which prompt and which graph askMilo uses. That is why the work is done from a bench: a folder with its own `system`, its own copy of the configs, and its own port.

## Spend

Every answer's cost, as the API reported it to askMilo, is appended to `spendLedger.jsonl` in the runs folder. All labels share that ledger. Before each question, the runner stops if the ledger's total plus the dearest answer so far would pass `spendCapUsd`.

## The model

`claude-sonnet-4-6` is fixed in the question file, because it is the `agentModel` of every instance's `askMilo.ini`. The answers therefore show the model users actually meet.

## Stage two

Questions 11 to 14 belong to stage two (phase S3, the candidate graph that holds the ontology). Their checks are written then, against that graph.
