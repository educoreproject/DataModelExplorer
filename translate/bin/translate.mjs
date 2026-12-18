#!/usr/bin/env node
// Generic runner: node bin/translate.mjs <translationId> <input.json> [--out file] [--report file] [--bind name=value ...]
// Everything specific to a pair of standards lives in translations.json and the files it names.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jsonata from "jsonata";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(fs.readFileSync(path.resolve(root, p), "utf8"));

const args = process.argv.slice(2);
const [id, inputPath] = args;
if (!id || !inputPath) {
  console.error("usage: translate.mjs <translationId> <input.json> [--out file] [--report file] [--bind name=value]");
  process.exit(2);
}
const opt = { bind: {} };
for (let i = 2; i < args.length; i++) {
  if (args[i] === "--out") opt.out = args[++i];
  else if (args[i] === "--report") opt.report = args[++i];
  else if (args[i] === "--bind") { const [k, ...v] = args[++i].split("="); opt.bind[k] = v.join("="); }
}

const registry = readJson("translations.json");
const t = registry[id];
if (!t) { console.error(`unknown translation ${id}; known: ${Object.keys(registry).filter(k => !k.startsWith("_")).join(", ")}`); process.exit(2); }

for (const [name, spec] of Object.entries(t.bindings ?? {})) {
  if (spec.required && opt.bind[name] === undefined) { console.error(`missing --bind ${name}=…`); process.exit(2); }
  if (opt.bind[name] === undefined && spec.default !== undefined) opt.bind[name] = spec.default;
}
const unknown = Object.keys(opt.bind).filter(k => !(k in (t.bindings ?? {})));
if (unknown.length) { console.error(`unknown binding(s): ${unknown.join(", ")}`); process.exit(2); }

const expr = jsonata(fs.readFileSync(path.resolve(root, t.transform), "utf8"));
const input = JSON.parse(fs.readFileSync(inputPath, "utf8"));
const bindings = {
  ...opt.bind,
  context: t.context ? readJson(t.context) : undefined,
  lookups: t.lookups ? readJson(t.lookups) : undefined,
};

const result = await expr.evaluate(input, bindings);
const out = JSON.stringify(result.document, null, 2) + "\n";
const report = JSON.stringify(result.report, null, 2) + "\n";
if (opt.out) fs.writeFileSync(opt.out, out); else process.stdout.write(out);
if (opt.report) fs.writeFileSync(opt.report, report); else process.stderr.write(report);
