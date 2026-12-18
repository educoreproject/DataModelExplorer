#!/usr/bin/env python3
"""Generic DCTAP -> SHACL. usage: dctap2shacl.py <profile.dctap.csv> <prefixes.csv> <out.ttl>

Reads standard DCTAP columns (shapeID, target, propertyID, mandatory, repeatable,
valueNodeType, valueDataType, valueConstraint, valueConstraintType) plus an optional
'severity' column (Violation | Warning | Info; default Violation).
A shape's target is a class CURIE; rows without a shapeID continue the shape above.
"""
import csv
import sys

from rdflib import BNode, Graph, Literal, Namespace, URIRef
from rdflib.collection import Collection
from rdflib.namespace import RDF, SH, XSD


def main(tap_path, prefix_path, out_path):
    prefixes = {r["prefix"]: r["namespace"] for r in csv.DictReader(open(prefix_path, newline=""))}

    def iri(curie):
        p, _, local = curie.strip().partition(":")
        if p in prefixes:
            return URIRef(prefixes[p] + local)
        if curie.startswith("http"):
            return URIRef(curie)
        raise SystemExit(f"unknown prefix in {curie!r}")

    g = Graph()
    for p, ns in prefixes.items():
        g.bind(p, Namespace(ns))
    g.bind("sh", SH)
    base = Namespace("https://w3id.org/EDUcore/shapes/")
    g.bind("shape", base)

    shape = None
    for row in csv.DictReader(open(tap_path, newline="")):
        row = {k: (v or "").strip() for k, v in row.items()}
        if row.get("shapeID"):
            shape = base[row["shapeID"]]
            g.add((shape, RDF.type, SH.NodeShape))
            if row.get("target"):
                g.add((shape, SH.targetClass, iri(row["target"])))
            if row.get("shapeLabel"):
                g.add((shape, SH.name, Literal(row["shapeLabel"])))
        if not row.get("propertyID"):
            continue
        prop = BNode()
        g.add((shape, SH.property, prop))
        g.add((prop, SH.path, iri(row["propertyID"])))
        if row.get("propertyLabel"):
            g.add((prop, SH.name, Literal(row["propertyLabel"])))
        if row.get("note"):
            g.add((prop, SH.description, Literal(row["note"])))
        if row.get("mandatory", "").upper() == "TRUE":
            g.add((prop, SH.minCount, Literal(1)))
        if row.get("repeatable", "").upper() == "FALSE":
            g.add((prop, SH.maxCount, Literal(1)))
        kind = row.get("valueNodeType", "").lower()
        if kind == "iri":
            g.add((prop, SH.nodeKind, SH.IRI))
        elif kind == "literal":
            g.add((prop, SH.nodeKind, SH.Literal))
        if row.get("valueDataType"):
            g.add((prop, SH.datatype, iri(row["valueDataType"])))
        ctype = row.get("valueConstraintType", "").lower()
        if ctype == "pattern":
            g.add((prop, SH.pattern, Literal(row["valueConstraint"])))
        elif ctype == "picklist":
            values = [iri(v) if kind == "iri" else Literal(v) for v in row["valueConstraint"].split()]
            lst = BNode()
            Collection(g, lst, values)
            g.add((prop, SH["in"], lst))
        sev = row.get("severity") or "Violation"
        g.add((prop, SH.severity, SH[sev]))

    g.serialize(out_path, format="turtle")
    print(f"wrote {out_path}: {len(set(g.subjects(RDF.type, SH.NodeShape)))} shapes, "
          f"{len(list(g.objects(None, SH.property)))} property constraints")


if __name__ == "__main__":
    main(*sys.argv[1:4])
