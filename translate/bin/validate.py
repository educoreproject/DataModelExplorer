#!/usr/bin/env python3
"""Validate a translated JSON-LD file against SHACL shapes and summarise the result.
usage: validate.py <data.jsonld> <shapes.ttl> [--report-json out.json]
Exit code 1 when any Violation is found; Warnings alone exit 0.
"""
import collections
import json
import sys

from pyshacl import validate
from rdflib import Graph, Namespace
from rdflib.namespace import RDF, SH


def main(argv):
    data_path, shapes_path = argv[0], argv[1]
    report_json = argv[argv.index("--report-json") + 1] if "--report-json" in argv else None

    data = Graph().parse(data_path, format="json-ld")
    shapes = Graph().parse(shapes_path, format="turtle")
    for prefix, ns in shapes.namespaces():
        data.bind(prefix, ns, override=False)
    conforms, results, _ = validate(data, shacl_graph=shapes, inference="none", allow_warnings=True)

    groups = collections.Counter()
    examples = {}
    for r in results.subjects(RDF.type, SH.ValidationResult):
        sev = results.value(r, SH.resultSeverity).split("#")[-1]
        path = data.namespace_manager.normalizeUri(results.value(r, SH.resultPath))
        comp = str(results.value(r, SH.sourceConstraintComponent)).split("#")[-1].replace("ConstraintComponent", "")
        cls = ", ".join(sorted(data.namespace_manager.normalizeUri(t)
                               for t in data.objects(results.value(r, SH.focusNode), RDF.type))) or "?"
        msg = f"{comp} on {cls}"
        key = (sev, path, msg)
        groups[key] += 1
        examples.setdefault(key, str(results.value(r, SH.focusNode)))

    nodes = collections.Counter(
        data.namespace_manager.normalizeUri(t) for t in data.objects(None, RDF.type))
    print(f"nodes: {dict(nodes)}  triples: {len(data)}")
    if not groups:
        print("CONFORMS: no violations or warnings")
    for (sev, path, msg), n in sorted(groups.items(), key=lambda kv: (kv[0][0] != "Violation", kv[0][1])):
        print(f"{sev:9} {n:4}x  {path}: {msg}   e.g. {examples[(sev, path, msg)]}")

    violations = sum(n for (sev, _, _), n in groups.items() if sev == "Violation")
    if report_json:
        json.dump([{"severity": s, "path": p, "message": m, "count": n, "example": examples[(s, p, m)]}
                   for (s, p, m), n in groups.items()], open(report_json, "w"), indent=2)
    return 1 if violations else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
