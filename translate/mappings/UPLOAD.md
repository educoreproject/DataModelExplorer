# imported-case-ctdlasn-ceds

CASE 1.1 and CTDL-ASN 20260626 mapped onto the same CEDS 14.0.0.0 property cards (Competency Framework,
Competency Definition, Competency Definition Association), so the two standards meet through one CEDS
card per idea. 75 rows: 42 CASE, 33 CTDL-ASN, 7 of them sssom:NoTermFound where CEDS has no card.

## Checked before upload (against manifest educore-2026-12-13, graph GOLD_261213)

- `sssom validate`: passes; `sssom parse` reads all 75 mappings.
- educoreForge `lib/layer-import` `resolveImportRows`, run on a capture of the live graph: 75 accepted, 0 refused.
- All 72 subjects exist in the graph in their standard; all 40 objects are HubReference cards of the gold.

## Upload

```
graphBuilder -importLayer \
  --slug=case-ctdlasn-ceds --versionTag=v1 \
  --authorIri=<your registered EDUcore agent IRI> \
  --sssomPath=imported-case-ctdlasn-ceds.sssom.tsv \
  --prefixMapPath=imported-case-ctdlasn-ceds.prefixmap.json \
  --goldCapturePath=<from layerPublicationCli -captureGold> \
  --decisionStoreFilePath=<decision store> \
  --sssomValidatorPath=<sssom executable> \
  --importReportPath=import-report.json
```

The layer is created as `imported-case-ctdlasn-ceds`, version status Candidate. An unregistered author is
refused; add it with `--agentDefinitionPath`.

## What it does to the hub path

Today no CASE field reaches CTDL-ASN through a hub card. With this layer, 27 of the 36 CASE fields that have
a card reach a CTDL-ASN element on the same CEDS card (26 cards are shared). `hub-path-after-import.tsv`
lists every card, the CASE fields and CTDL-ASN elements on it, and how that compares with the direct
CASE -> CTDL-ASN mapping used by the translator (25 agree, 1 differs, 1 has no direct row).

Regenerate with `python3 build_case_ctdlasn_ceds.py imported-case-ctdlasn-ceds.sssom.tsv`.
