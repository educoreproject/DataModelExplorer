#!/usr/bin/env node
// Checks that a translation's SSSOM mapping and its JSONata agree:
//   every transform_rule named in the SSSOM is tagged in the JSONata, and
//   every R- tag in the JSONata is backed by at least one SSSOM row.
// Rows with predicate_modifier "Not" must name no rule.
// usage: node bin/lint.mjs [translationId ...]   (all translations when none given)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(fs.readFileSync(path.join(root, "translations.json"), "utf8"));
const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(registry).filter(k => !k.startsWith("_"));

let failed = false;
for (const id of ids) {
  const t = registry[id];
  const lines = fs.readFileSync(path.join(root, t.mapping), "utf8").split("\n").filter(l => l && !l.startsWith("#"));
  const header = lines.shift().split("\t");
  const col = (row, name) => row[header.indexOf(name)] ?? "";
  const rows = lines.map(l => l.split("\t"));
  const problems = [];

  const sssomRules = new Set();
  rows.forEach((r, n) => {
    const rule = col(r, "transform_rule").trim();
    const not = col(r, "predicate_modifier").trim() === "Not";
    if (r.length !== header.length) problems.push(`row ${n + 2}: ${r.length} columns, header has ${header.length}`);
    if (not && rule) problems.push(`row ${n + 2} (${col(r, "subject_id")}): marked Not but names rule ${rule}`);
    if (!not && !rule) problems.push(`row ${n + 2} (${col(r, "subject_id")}): a mapping with no transform_rule`);
    if (rule) sssomRules.add(rule);
  });

  const src = fs.readFileSync(path.join(root, t.transform), "utf8");
  const tagged = new Set(src.match(/\bR-[A-Z][A-Z0-9-]*\b/g) ?? []);
  for (const r of sssomRules) if (!tagged.has(r)) problems.push(`SSSOM names ${r}, but no JSONata rule is tagged ${r}`);
  for (const r of tagged) if (!sssomRules.has(r)) problems.push(`JSONata tag ${r} has no SSSOM row`);

  const mapped = rows.filter(r => col(r, "predicate_modifier").trim() !== "Not").length;
  console.log(`${id}: ${rows.length} SSSOM rows (${mapped} mapped, ${rows.length - mapped} not translated), ${sssomRules.size} rules`);
  if (problems.length) { failed = true; problems.forEach(p => console.log("  FAIL " + p)); }
  else console.log("  OK: every mapping row is implemented and every rule is backed by the mapping");
}
process.exit(failed ? 1 : 0);
