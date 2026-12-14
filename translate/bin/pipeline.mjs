#!/usr/bin/env node
// End-to-end, traceable run of one translation:
//   1 pull from EDUcore   which graph/manifest answers; source and target standards loaded at the right versions
//   2 resolve terms       every SSSOM subject and object exists in that graph (uri recorded)
//   3 check domains       every mapped target property belongs to its target class, per EDUcore
//   4 hub path            what the hubs alone would give: field -> CEDS/CTDL card -> target, beside the authored mapping
//   5 lint                SSSOM <-> JSONata traceability
//   6 build shapes        DCTAP profile -> SHACL
//   7 translate           JSONata over the input
//   8 validate            SHACL over the output
// Writes <out-dir>/<name>.trace.json: every EDUcore call, artifact hashes, step results.
//
// usage: node bin/pipeline.mjs <translationId> <input.json> [--out-dir dir] [--bind name=value ...]
//                              [--educore https://ed-core.org/standards/v1] [--offline]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import jsonata from "jsonata";
import { EducoreClient } from "./educore.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rel = (p) => path.relative(process.cwd(), p) || ".";
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const tty = process.stdout.isTTY;
const c = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const ok = c(32, "✓"), bad = c(31, "✗"), warn = c(33, "!");

// ---- arguments
const args = process.argv.slice(2);
const [id, inputPath] = args;
if (!id || !inputPath) {
  console.error("usage: pipeline.mjs <translationId> <input.json> [--out-dir dir] [--bind name=value] [--educore url] [--offline]");
  process.exit(2);
}
const opt = { bind: {}, outDir: "out", educore: "https://ed-core.org/standards/v1", offline: false };
for (let i = 2; i < args.length; i++) {
  if (args[i] === "--out-dir") opt.outDir = args[++i];
  else if (args[i] === "--educore") opt.educore = args[++i];
  else if (args[i] === "--offline") opt.offline = true;
  else if (args[i] === "--bind") { const [k, ...v] = args[++i].split("="); opt.bind[k] = v.join("="); }
}
const registry = JSON.parse(fs.readFileSync(path.join(root, "translations.json"), "utf8"));
const t = registry[id];
if (!t) { console.error(`unknown translation ${id}`); process.exit(2); }
const file = (p) => path.join(root, p);
fs.mkdirSync(opt.outDir, { recursive: true });
const name = path.basename(inputPath).replace(/\.(cfpackage\.)?json$/, "");
const outFile = path.join(opt.outDir, `${name}.${t.to.standard.toLowerCase()}.jsonld`);
const reportFile = path.join(opt.outDir, `${name}.report.json`);
const shaclFile = path.join(opt.outDir, `${name}.shacl.json`);
const traceFile = path.join(opt.outDir, `${name}.trace.json`);

const trace = { translation: id, startedAt: new Date().toISOString(), input: { path: rel(inputPath), sha256: sha(inputPath) }, steps: [] };
const STEPS = 8;
let n = 0;
const step = (title) => { n++; console.log(`\n${c(1, `[${n}/${STEPS}] ${title}`)}`); const s = { step: n, title, started: Date.now() }; trace.steps.push(s); return s; };
const done = (s, status, detail = {}) => Object.assign(s, { status, ms: Date.now() - s.started }, detail);
const fail = (s, msg) => { done(s, "failed", { error: msg }); console.log(`      ${bad} ${msg}`); finish(1); };
function finish(code) {
  trace.finishedAt = new Date().toISOString();
  trace.exitCode = code;
  fs.writeFileSync(traceFile, JSON.stringify(trace, null, 2) + "\n");
  console.log(`\n${code === 0 ? ok : bad} trace written to ${rel(traceFile)}`);
  process.exit(code);
}

console.log(`${c(1, "EDUcore translate")}  ${id}`);
console.log(`input   ${rel(inputPath)}  sha256:${trace.input.sha256.slice(0, 16)}…`);

// ---- 1 pull from EDUcore
const edc = new EducoreClient({ base: opt.educore, cacheDir: path.join(root, ".educore-cache"), offline: opt.offline, log: console.log });
let s = step("Pull from EDUcore");
console.log(`      GET ${opt.educore}/standards`);
let standards;
try { standards = await edc.standards(); } catch (e) { fail(s, `EDUcore unreachable: ${e.message}`); }
const m = edc.manifest;
console.log(`      answered by graph ${m.graph}, manifest ${c(36, m.label)} (sha256:${m.refId.slice(0, 12)}…)`);
const found = {};
for (const side of ["from", "to"]) {
  const want = t[side];
  const row = standards.list.find((r) => r.source === want.standard);
  found[side] = row;
  if (!row) fail(s, `${want.standard} is not loaded in ${m.label}`);
  const same = row.version === want.version;
  console.log(`      ${same ? ok : warn} ${side === "from" ? "source" : "target"} ${row.source} ${row.version}  (${row.nodeCount} nodes; translation built for ${want.version})`);
  if (!same) console.log(`        ${warn} version differs from the translation's: review the mapping before trusting this run`);
}
done(s, "ok", { manifest: m, standards: { from: found.from.version, to: found.to.version } });
trace.educore = { base: opt.educore, manifest: m };

// ---- 2 resolve every SSSOM term
s = step("Resolve mapping terms in EDUcore");
const lines = fs.readFileSync(file(t.mapping), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
const header = lines.shift().split("\t");
const rows = lines.map((l) => Object.fromEntries(l.split("\t").map((v, i) => [header[i], v])));
console.log(`      ${rel(file(t.mapping))}: ${rows.length} rows`);
const terms = new Map();
for (const r of rows) {
  terms.set(r.subject_id, t.from.standard);
  if (r.predicate_modifier !== "Not" && !r.object_id.startsWith("sssom:")) terms.set(r.object_id, t.to.standard);
}
const resolved = {};
let missing = 0, cached = 0;
for (const [termId, std] of terms) {
  // Look in the expected standard first; a target class may borrow a term defined in a
  // related standard (CTDL-ASN classes use ceterms:ctid from CTDL), so then try the whole graph.
  let r = await edc.element(termId, std);
  let entry = r.body?.answer?.entryList?.[0];
  let foundIn = std;
  if (r.fromCache) cached++;
  if (r.error || !entry) {
    const r2 = await edc.element(termId);
    entry = r2.body?.answer?.entryList?.[0];
    foundIn = entry?.uri?.match(/\/EDUcore\/([^/]+)\//)?.[1] ?? "another standard";
    if (r2.fromCache) cached++;
  }
  if (!entry) {
    missing++;
    console.log(`      ${bad} ${termId}  not in ${std} or anywhere in the graph: ${r.error ?? "no node"}`);
  } else {
    resolved[termId] = { uri: entry.uri, standard: foundIn };
    const note = foundIn === std ? "" : c(33, `  (defined in ${foundIn}, not ${std})`);
    console.log(`      ${ok} ${termId.padEnd(52)} ${c(2, entry.uri)}${note}`);
  }
}
console.log(`      ${terms.size - missing}/${terms.size} terms resolved (${cached} from cache, ${terms.size - cached} live)`);
done(s, missing ? "failed" : "ok", { termCount: terms.size, resolved, missing });
if (missing) fail(s, `${missing} mapping term(s) are not in EDUcore ${m.label}`);

// ---- 3 check that each mapped target property belongs to its target class
s = step("Check target properties against EDUcore classes");
const classMap = {};
for (const r of rows) if (!r.subject_id.includes("/") && r.predicate_modifier !== "Not") classMap[r.subject_id] = r.object_id;
const classProps = {};
for (const [srcClass, tgtClass] of Object.entries(classMap)) {
  const r = await edc.element(tgtClass, t.to.standard, "full");
  const props = (r.body.answer.entryList[0].outgoing ?? []).filter((o) => o.type === "HAS_PROPERTY").map((o) => o.targetStableId);
  classProps[tgtClass] = new Set(props);
  console.log(`      ${srcClass} -> ${tgtClass}: EDUcore lists ${props.length} properties`);
}
const domainIssues = [];
for (const r of rows) {
  if (r.predicate_modifier === "Not" || !r.subject_id.includes("/")) continue;
  const srcClass = r.subject_id.split("/")[0];
  // A source field whose class is mapped must land on that class; one whose class is not
  // (e.g. an association type) must land on at least one of the target classes.
  const targets = classMap[srcClass] ? [classMap[srcClass]] : Object.keys(classProps);
  if (!targets.some((tc) => classProps[tc]?.has(r.object_id)))
    domainIssues.push(`${r.subject_id} -> ${r.object_id}: not a property of ${targets.join(" or ")}`);
}
const checkedProps = rows.filter((r) => r.predicate_modifier !== "Not" && r.subject_id.includes("/")).length;
if (domainIssues.length) domainIssues.forEach((d) => console.log(`      ${bad} ${d}`));
else console.log(`      ${ok} all ${checkedProps} mapped properties belong to their target class`);
done(s, domainIssues.length ? "failed" : "ok", { checkedProps, domainIssues });
if (domainIssues.length) fail(s, "mapping names properties its target class does not have");

// ---- 4 hub path: what EDUcore's hubs alone would give, field by field, beside the authored mapping
s = step(`Hub path: ${t.from.standard} -> hub card (CEDS, CTDL) -> ${t.to.standard}`);
console.log(`      GET pair?element=<field>&standard=${t.to.standard} for each ${t.from.standard} field; a computedViaHub row is two judgments through one card`);
const direct = {};
for (const r of rows) (direct[r.subject_id] ??= []).push(r.predicate_modifier === "Not" ? "(not translated)" : r.object_id);
const hubPath = [];
const tally = { agrees: 0, differs: 0, hubOnlyOneSide: 0, noHubMapping: 0 };
for (const subj of Object.keys(direct)) {
  const r = await edc.get("pair", { element: subj, standard: t.to.standard });
  const a = r.body?.answer ?? {};
  const via = (a.rowList ?? []).filter((x) => x.pairStatus === "computedViaHub");
  const mine = direct[subj];
  if (via.length) {
    for (const v of via) {
      const agree = mine.includes(v.otherElement.stableId);
      tally[agree ? "agrees" : "differs"]++;
      const hops = v.hopList.map((h) => `${h.relation} ${h.confidence}`).join(" / ");
      console.log(`      ${agree ? ok : warn} ${subj.padEnd(44)} -> ${v.card.hubName} "${v.card.name}" -> ${v.otherElement.stableId}  [${hops}]  authored: ${mine.join(", ")}`);
      hubPath.push({ field: subj, status: agree ? "agrees" : "differs", card: v.card, other: v.otherElement.stableId, hops: v.hopList, authored: mine });
    }
  } else {
    const st = a.thisSide?.mappingStatusByHub ?? {};
    const mappedHubs = Object.entries(st).filter(([, v]) => v === "mapped").map(([h]) => h);
    const kind = mappedHubs.length ? "hubOnlyOneSide" : "noHubMapping";
    tally[kind]++;
    const note = mappedHubs.length
      ? `reaches ${mappedHubs.join(" + ")}, but no ${t.to.standard} element shares its card`
      : `no hub mapping (${Object.entries(st).map(([h, v]) => `${h} ${v}`).join(", ") || "none"})`;
    console.log(`      ${c(2, "·")} ${subj.padEnd(44)} ${c(2, note)}  authored: ${mine.join(", ")}`);
    hubPath.push({ field: subj, status: kind, mappingStatusByHub: st, authored: mine });
  }
}
const toSide = (await edc.get("pair", { element: Object.keys(direct)[0], standard: t.to.standard })).body?.answer?.otherSide?.mappingStatusByHub;
console.log(`      ${Object.keys(direct).length} fields: ${tally.agrees} agree with the authored mapping, ${tally.differs} differ, ${tally.hubOnlyOneSide} reach a hub that no ${t.to.standard} element shares, ${tally.noHubMapping} have no hub mapping`);
if (toSide) console.log(`      ${t.to.standard} toward the hubs: ${Object.entries(toSide).map(([h, v]) => `${h} ${v}`).join(", ")}`);
done(s, "ok", { tally, targetStatusByHub: toSide, rows: hubPath });

// ---- 5 lint
s = step("Lint: every SSSOM row implemented, every rule backed");
const lint = execFileSync(process.execPath, [file("bin/lint.mjs"), id], { encoding: "utf8" });
lint.trim().split("\n").forEach((l) => console.log(`      ${l.includes("FAIL") ? bad : ok} ${l.trim()}`));
done(s, "ok", { output: lint.trim() });

// ---- 6 build SHACL from the DCTAP profile
s = step("Build SHACL from the DCTAP profile");
const shapes = file(t.profile.replace(/\.dctap\.csv$/, ".shacl.ttl"));
const shOut = execFileSync("python3", ["-I", file("bin/dctap2shacl.py"), file(t.profile), file("profiles/prefixes.csv"), shapes], { encoding: "utf8" });
console.log(`      ${ok} ${rel(file(t.profile))} -> ${rel(shapes)} (${shOut.trim().split(": ").pop()})`);
done(s, "ok", { profile: t.profile, shapes: rel(shapes), sha256: sha(shapes) });

// ---- 7 translate
s = step("Translate with JSONata");
for (const [k, spec] of Object.entries(t.bindings ?? {})) if (opt.bind[k] === undefined && spec.default !== undefined) opt.bind[k] = spec.default;
const expr = jsonata(fs.readFileSync(file(t.transform), "utf8"));
const result = await expr.evaluate(JSON.parse(fs.readFileSync(inputPath, "utf8")), {
  ...opt.bind,
  context: JSON.parse(fs.readFileSync(file(t.context), "utf8")),
  lookups: JSON.parse(fs.readFileSync(file(t.lookups), "utf8")),
});
fs.writeFileSync(outFile, JSON.stringify(result.document, null, 2) + "\n");
fs.writeFileSync(reportFile, JSON.stringify(result.report, null, 2) + "\n");
const rep = result.report;
console.log(`      ${ok} ${rep.frameworks} framework, ${rep.competencies} competencies (${rep.topLevelCompetencies} top level, ${rep.parentLinks} parent links)`);
if (rep.publicationStatus) console.log(`      ${rep.publicationStatus.translatedTo.startsWith("dropped") ? warn : ok} status "${rep.publicationStatus.source}" -> ${rep.publicationStatus.translatedTo}`);
for (const [type, count] of Object.entries(rep.associationsNotTranslated ?? {})) console.log(`      ${warn} ${count} CASE ${type} associations not translated (no CTDL-ASN equivalent in the mapping)`);
for (const v of rep.identifiersWithoutCtid ?? []) console.log(`      ${warn} identifier "${v}" is not a UUID: no CTID`);
for (const v of rep.educationLevelsDropped ?? []) console.log(`      ${warn} education level "${v}" has no lookup entry: dropped`);
for (const v of rep.sourceFieldsNotTranslated ?? []) console.log(`      ${warn} source field not translated: ${v}`);
for (const v of rep.bindingsMissing ?? []) console.log(`      ${warn} binding missing: ${v}`);
console.log(`      -> ${rel(outFile)}`);
console.log(`      -> ${rel(reportFile)}`);
done(s, "ok", { output: { path: rel(outFile), sha256: sha(outFile) }, report: rep });

// ---- 8 validate
s = step("Validate with SHACL");
let vOut, vCode = 0;
try { vOut = execFileSync("python3", ["-I", file("bin/validate.py"), outFile, shapes, "--report-json", shaclFile], { encoding: "utf8" }); }
catch (e) { vOut = e.stdout; vCode = e.status; }
vOut.trim().split("\n").forEach((l) => console.log(`      ${l.startsWith("Violation") ? bad : l.startsWith("Warning") ? warn : l.startsWith("CONFORMS") ? ok : " "} ${l.replace(/\s+e\.g\. .*/, "")}`));
done(s, vCode ? "violations" : "ok", { shaclResults: rel(shaclFile) });

// ---- provenance of the run
trace.artifacts = Object.fromEntries(
  ["mapping", "transform", "context", "lookups", "profile"].map((k) => [k, { path: t[k], sha256: sha(file(t[k])) }]),
);
trace.educoreCalls = edc.calls;
console.log(`\n${c(1, "Provenance")}`);
console.log(`      EDUcore ${m.label}  ${m.uri}`);
for (const [k, a] of Object.entries(trace.artifacts)) console.log(`      ${k.padEnd(9)} ${a.path}  sha256:${a.sha256.slice(0, 12)}…`);
console.log(`      ${edc.calls.length} EDUcore calls (${edc.calls.filter((x) => x.status === "cache").length} cached)`);
finish(vCode ? 1 : 0);
