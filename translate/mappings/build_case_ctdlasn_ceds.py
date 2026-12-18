#!/usr/bin/env python3
"""Writes the imported mapping set CASE <-> CEDS <-> CTDL-ASN as SSSOM/TSV for educoreForge -importLayer.

Shape follows educoreForge lib/layer-import (importRules.json):
  - subject_id: an EDUcore element IRI (absolute, so no prefix map is needed at import)
  - object_id: a CEDS HubReference card IRI, or sssom:NoTermFound for an abstention
  - predicate_id: a SKOS mapping relation
  - mapping_justification: semapv:ManualMappingCuration
Both standards map onto the SAME CEDS property cards (domains Competency Framework, Competency
Definition, Competency Definition Association), so CASE and CTDL-ASN meet through one card per idea.
usage: build_case_ctdlasn_ceds.py <out.sssom.tsv> [mapping_date]
"""
import sys

CASE = "https://w3id.org/EDUcore/CASE/1.1/"
ASN = "https://w3id.org/EDUcore/CTDLASN/20260626/"
CEDS = "https://w3id.org/EDUcore/CEDStandards/hub/14.0.0.0/"
NONE = "sssom:NoTermFound"

# CEDS cards used (property tier unless noted), id -> label
CARD = {
    "101452e00bdab6fba9829c3a25b044b9b1efe5cb4b4b80da102aef0e6e9bf38b": "Competency Framework (term)",
    "cacd3001ea620d3d5e8b520f581ba08600c80e814df113825df50562a7110839": "Competency Definition (term)",
    "04a53fe5f8a814992379a806d0567a9449752cf9e65ece84cdaa679f6205b073": "Competency Framework Title",
    "857927f53271684c0a872c2b34326dca47e2e74ca24f88fcc80d5026000ceb3b": "Competency Framework Description",
    "414228bd9f87544085d92a1e4bd0bf9745f3f6cf369d90d3b2a3069cbf62ab11": "Competency Framework Creator",
    "1f0a6d39aaeae788a191ba9a083b145151955ffbb4cd47046da2d7a53cb8f4ba": "Competency Framework Publisher",
    "d0e12d0947123f0e9ad3da5ba85ec0a3b5dedfc75fc1b2948e4cd08eb6ed48f4": "Has Competency Framework Language",
    "9f23c766cc723c0b89dd2d219bfb8137873f8dfde5175f9e7e7949d908e4fb01": "Has Competency Framework Publication Status",
    "61b16fbb5e2ba91984af28757bcb4301d02f47b045fe9afd343437375917da15": "Competency Framework Source URL",
    "2209b8db687c3e6fd9fbeb3ff41fd2ec370587647b2466d8dce775ba4474936d": "Competency Framework Identifier URI",
    "710cf7fbb5f9ab862b6c17a9fd1fafcaefbf5a7babfbbce7a15ca2e9f40a204e": "Competency Framework License",
    "76952dd6a8d107ec5ae5abd85ec9cc24e34af1e07581efb6303f4a1a283a423e": "Competency Framework Subject",
    "83db72402ad5cdfb2b2054628b202a0355d80195ae23efb33045b579ac48d780": "Competency Framework Valid Start Date",
    "0a130674563e5a3dd8faf0b5fff9456275b71a8822ad0f55003e80341a020249": "Competency Framework Valid End Date",
    "56beca194b5f98286350da41b3e1509307abd90c408d4918e07b812f5df3bf24": "Competency Framework Version",
    "ad6fdb0c13836691d1adc9d2fc994f4d708d4b3bce6bb152f84ea78f4c48deaf": "Competency Framework Rights",
    "aacea83be2d032680bae6b0276b8ab12d9286d9204990d2e44a7295f394a1952": "Competency Framework Rights Holder",
    "a35d43966f2218a52bc9df622aaaeb360834bf28d0ab40a9efab9f60ca833e5a": "Competency Definition Statement",
    "5ec9beb39cd4994f7d22181a5c2c3ca30456cfd28a7e5a12fabaadacbd84dacf": "Competency Definition Code",
    "5118ae0c04e97ac4dc18f96c5aa385922b0281b8573da42a1008ea4ff85e0045": "Competency Definition Type",
    "dcd562a9bd7babffe677852e6595481ed5f0c77a1c67642f944c90a2f9c80c0a": "Competency Definition Type URL",
    "9652505d14fb47198c823ca02526c1f7afbec1e513a99789778e92244ad2e854": "Competency Definition Short Name",
    "d7d19defdcb9747a88f6587d83db9f6f9fdcb27331c6072f5be1ddfb81c1bb2b": "Competency Definition Notes",
    "293a40446415f4a19f86fffd50fdbac11e28d7c5e5ca745ce3e1e3caaa61c78d": "Competency Definition Sequence",
    "9e13c551f2b05867c4982780825987e656718e06706fa7a2af881c0e9e019472": "Has Competency Definition Education Level",
    "4731ea6a70b70884f872ade439212dada31d7e384535c3ed2e86871d72f6f851": "Has Competency Definition Language",
    "13f6432fa6a6d05d5426dc6a035cf552641296e50c553e8728b943a76e0b792b": "Competency Definition Concept Keyword",
    "7fa555c7c1dddf523bbefb7b9be36761c3624977697bf7d2af1bb2b21144e98e": "Competency Definition Concept Term",
    "90c5b9127c7f8c0177893cc2a67f95cf27c9e64653e68be8186131733b3aeef4": "Competency Definition URL",
    "ffdb14dc7bfc75c63d7e512b3495447a5d41289aee73bffa6667db943a8959da": "Competency Definition Identifier",
    "8ae2a7768b6d3dba333591e93b83b8fe5f523568d740e56b2fda3666be49af0e": "Competency Definition License",
    "ce54f3708a55a67ad1cf7e8df8a147e5c5ce92f03ddbf34250cd43b2d4e87eb4": "Competency Definition Valid Start Date",
    "164c6faf4bcff779ea6ef3ca568b51df47ad1baf53bf5574c73b0ec415a24902": "Competency Definition Valid End Date",
    "cf50371e46a416f7d1f7753f9e14e6cb963d631c277a27706672bd823c89c6e6": "Has Competency Framework (on Competency Definition)",
    "13c2690b238e45aad1944b6367ebf51d590e43bfa4812f4fde425d590a51e19d": "Competency Definition Parent URL",
    "7197e6c79ed90cbfe39949a03f505d16999b99d381915591839cd488ee2041c2": "Competency Definition Prerequisite Identifier",
    "57ea5561074766de53b4c0338f3f4c70298705d233071739e94f5186eacaa4cb": "Has Competency Association Type",
    "cfcdc30cafa4e467173fce45005e3e9beb969ed2dd94ca61d9fb2f45af33a8f1": "Competency Association Origin Node URI",
    "c1360cea2f14b6460443b727c992dd791d48466e19005d97f53570805857a907": "Competency Association Destination Node URI",
    "643254b35e274e46c30cd328f10f973098efe680064c5de48839db94966352bc": "Competency Association Identifier URI",
}
BY_LABEL = {v: k for k, v in CARD.items()}

# (standard base, element stableId, element label, predicate, CEDS card label or None, confidence, comment)
ROWS = [
    # ---------------- CASE 1.1 -> CEDS ----------------
    (CASE, "case:CFDocumentDType", "CFDocument", "skos:exactMatch", "Competency Framework (term)", 0.9, "A CASE document is a competency framework."),
    (CASE, "case:CFDocumentDType/title", "CFDocument.title", "skos:exactMatch", "Competency Framework Title", 0.95, "Both hub judges abstained; the meaning is direct."),
    (CASE, "case:CFDocumentDType/description", "CFDocument.description", "skos:exactMatch", "Competency Framework Description", 0.95, "Both hub judges abstained; the meaning is direct."),
    (CASE, "case:CFDocumentDType/creator", "CFDocument.creator", "skos:closeMatch", "Competency Framework Creator", 0.9, "Agrees with the judged edge."),
    (CASE, "case:CFDocumentDType/publisher", "CFDocument.publisher", "skos:closeMatch", "Competency Framework Publisher", 0.9, "Agrees with the judged edge."),
    (CASE, "case:CFDocumentDType/language", "CFDocument.language", "skos:exactMatch", "Has Competency Framework Language", 0.9, "Judged edge points at the Competency Definition language; the document's language is the framework's."),
    (CASE, "case:CFDocumentDType/adoptionStatus", "CFDocument.adoptionStatus", "skos:closeMatch", "Has Competency Framework Publication Status", 0.85, "Agrees with the judged edge. CASE's value is free text; CEDS's is an option set."),
    (CASE, "case:CFDocumentDType/officialSourceURL", "CFDocument.officialSourceURL", "skos:exactMatch", "Competency Framework Source URL", 0.9, "Agrees with the judged CEDS edge, at higher confidence."),
    (CASE, "case:CFDocumentDType/uri", "CFDocument.uri", "skos:exactMatch", "Competency Framework Identifier URI", 0.9, "Agrees with the judged edge."),
    (CASE, "case:CFDocumentDType/identifier", "CFDocument.identifier", "skos:exactMatch", None, None, "A CASE GUID; CEDS's Competency Framework has an identifier URI but no GUID-style identifier. The judged Record Reference Identifier edge is generic."),
    (CASE, "case:CFDocumentDType/licenseURI", "CFDocument.licenseURI", "skos:closeMatch", "Competency Framework License", 0.85, "Judged edge points at Learning Resource License URL; the framework's own license card fits."),
    (CASE, "case:CFDocumentDType/subject", "CFDocument.subject", "skos:exactMatch", "Competency Framework Subject", 0.9, "Both hub judges abstained."),
    (CASE, "case:CFDocumentDType/statusStartDate", "CFDocument.statusStartDate", "skos:closeMatch", "Competency Framework Valid Start Date", 0.8, "CASE status start date is when the adoption status took effect."),
    (CASE, "case:CFDocumentDType/statusEndDate", "CFDocument.statusEndDate", "skos:closeMatch", "Competency Framework Valid End Date", 0.8, ""),
    (CASE, "case:CFDocumentDType/version", "CFDocument.version", "skos:exactMatch", "Competency Framework Version", 0.9, "Both hub judges abstained."),
    (CASE, "case:CFDocumentDType/lastChangeDateTime", "CFDocument.lastChangeDateTime", "skos:exactMatch", None, None, "CEDS's Competency Framework has a publication date but no last-modified date."),
    (CASE, "case:CFDocumentDType/notes", "CFDocument.notes", "skos:exactMatch", None, None, "No notes card on CEDS's Competency Framework."),
    (CASE, "case:CFDocumentDType/frameworkType", "CFDocument.frameworkType", "skos:exactMatch", None, None, "The judged edge (Curriculum Framework Type, on K12 Course) belongs to a different domain."),
    (CASE, "case:CFItemDType", "CFItem", "skos:exactMatch", "Competency Definition (term)", 0.9, "A CASE item is a competency definition."),
    (CASE, "case:CFItemDType/fullStatement", "CFItem.fullStatement", "skos:exactMatch", "Competency Definition Statement", 0.95, "Agrees with the judged edge."),
    (CASE, "case:CFItemDType/humanCodingScheme", "CFItem.humanCodingScheme", "skos:exactMatch", "Competency Definition Code", 0.9, "Agrees with the judged edge."),
    (CASE, "case:CFItemDType/abbreviatedStatement", "CFItem.abbreviatedStatement", "skos:closeMatch", "Competency Definition Short Name", 0.8, "Both hub judges abstained."),
    (CASE, "case:CFItemDType/alternativeLabel", "CFItem.alternativeLabel", "skos:closeMatch", "Competency Definition Short Name", 0.7, "Agrees with the judged edge."),
    (CASE, "case:CFItemDType/CFItemType", "CFItem.CFItemType", "skos:closeMatch", "Competency Definition Type", 0.85, "Agrees with the judged edge."),
    (CASE, "case:CFItemDType/CFItemTypeURI", "CFItem.CFItemTypeURI", "skos:closeMatch", "Competency Definition Type URL", 0.85, ""),
    (CASE, "case:CFItemDType/notes", "CFItem.notes", "skos:exactMatch", "Competency Definition Notes", 0.9, "Agrees with the judged edge."),
    (CASE, "case:CFItemDType/listEnumeration", "CFItem.listEnumeration", "skos:closeMatch", "Competency Definition Sequence", 0.85, "Agrees with the judged edge."),
    (CASE, "case:CFItemDType/educationLevel", "CFItem.educationLevel", "skos:exactMatch", "Has Competency Definition Education Level", 0.9, "Judged edge points at Learning Resource education level; the competency's own card fits."),
    (CASE, "case:CFItemDType/language", "CFItem.language", "skos:exactMatch", "Has Competency Definition Language", 0.9, "Agrees with the judged CEDS edge."),
    (CASE, "case:CFItemDType/conceptKeywords", "CFItem.conceptKeywords", "skos:exactMatch", "Competency Definition Concept Keyword", 0.9, "Judged edge points at Learning Resource Concept Keyword; the competency's own card fits."),
    (CASE, "case:CFItemDType/uri", "CFItem.uri", "skos:closeMatch", "Competency Definition URL", 0.85, "Judged edge points at the framework's identifier URI; an item's URI identifies the competency."),
    (CASE, "case:CFItemDType/identifier", "CFItem.identifier", "skos:exactMatch", "Competency Definition Identifier", 0.9, "Judged edge points at CTDL Credential Identifier only."),
    (CASE, "case:CFItemDType/licenseURI", "CFItem.licenseURI", "skos:closeMatch", "Competency Definition License", 0.85, "Judged edge points at Learning Resource License URL."),
    (CASE, "case:CFItemDType/statusStartDate", "CFItem.statusStartDate", "skos:closeMatch", "Competency Definition Valid Start Date", 0.8, "Judged edge points at a generic Status Start Date."),
    (CASE, "case:CFItemDType/statusEndDate", "CFItem.statusEndDate", "skos:closeMatch", "Competency Definition Valid End Date", 0.8, "Judged edge points at a generic Status End Date."),
    (CASE, "case:CFItemDType/CFDocumentURI", "CFItem.CFDocumentURI", "skos:closeMatch", "Has Competency Framework (on Competency Definition)", 0.85, "The framework an item belongs to."),
    (CASE, "case:CFItemDType/subject", "CFItem.subject", "skos:exactMatch", None, None, "CEDS's Competency Definition carries no subject; the subject cards belong to the framework and learning resources."),
    (CASE, "case:CFItemDType/lastChangeDateTime", "CFItem.lastChangeDateTime", "skos:exactMatch", None, None, "No last-modified card on CEDS's Competency Definition."),
    (CASE, "case:CFAssociationDType/associationType", "CFAssociation.associationType", "skos:exactMatch", "Has Competency Association Type", 0.9, "Agrees with the judged edge, which said narrowMatch."),
    (CASE, "case:CFAssociationDType/originNodeURI", "CFAssociation.originNodeURI", "skos:closeMatch", "Competency Association Origin Node URI", 0.85, "CASE holds a link object (title, identifier, uri); CEDS holds the URI."),
    (CASE, "case:CFAssociationDType/destinationNodeURI", "CFAssociation.destinationNodeURI", "skos:closeMatch", "Competency Association Destination Node URI", 0.85, "CASE holds a link object (title, identifier, uri); CEDS holds the URI."),
    (CASE, "case:CFAssociationDType/uri", "CFAssociation.uri", "skos:closeMatch", "Competency Association Identifier URI", 0.85, ""),
    # ---------------- CTDL-ASN 20260626 -> CEDS ----------------
    (ASN, "ceasn:CompetencyFramework", "Competency Framework", "skos:exactMatch", "Competency Framework (term)", 0.95, ""),
    (ASN, "ceasn:Competency", "Competency", "skos:exactMatch", "Competency Definition (term)", 0.9, ""),
    (ASN, "ceasn:name", "Name", "skos:closeMatch", "Competency Framework Title", 0.85, "Name is a CompetencyFramework property; Competency uses competencyText."),
    (ASN, "ceasn:description", "Description", "skos:closeMatch", "Competency Framework Description", 0.85, ""),
    (ASN, "ceasn:creator", "Creator", "skos:closeMatch", "Competency Framework Creator", 0.85, "An agent reference in CTDL-ASN; CEDS's is text."),
    (ASN, "ceasn:publisher", "Publisher", "skos:closeMatch", "Competency Framework Publisher", 0.85, "An agent reference in CTDL-ASN; CEDS's is text."),
    (ASN, "ceasn:publisherName", "Publisher Name", "skos:exactMatch", "Competency Framework Publisher", 0.9, ""),
    (ASN, "ceasn:inLanguage", "In Language", "skos:closeMatch", "Has Competency Framework Language", 0.85, "On a framework. inLanguage also applies to Competency: see the next row."),
    (ASN, "ceasn:inLanguage", "In Language", "skos:closeMatch", "Has Competency Definition Language", 0.85, "On a competency."),
    (ASN, "ceasn:publicationStatusType", "Publication Status Type", "skos:exactMatch", "Has Competency Framework Publication Status", 0.9, ""),
    (ASN, "ceasn:source", "Source", "skos:closeMatch", "Competency Framework Source URL", 0.8, ""),
    (ASN, "ceasn:identifier", "Identifier", "skos:closeMatch", "Competency Framework Identifier URI", 0.75, "On a framework."),
    (ASN, "ceasn:identifier", "Identifier", "skos:closeMatch", "Competency Definition URL", 0.75, "On a competency."),
    (ASN, "ceasn:license", "License", "skos:closeMatch", "Competency Framework License", 0.85, "On a framework."),
    (ASN, "ceasn:license", "License", "skos:closeMatch", "Competency Definition License", 0.85, "On a competency."),
    (ASN, "ceasn:localSubject", "Local Subject", "skos:closeMatch", "Competency Framework Subject", 0.85, ""),
    (ASN, "ceasn:dateValidFrom", "Date Valid From", "skos:exactMatch", "Competency Framework Valid Start Date", 0.9, ""),
    (ASN, "ceasn:dateValidUntil", "Date Valid Until", "skos:exactMatch", "Competency Framework Valid End Date", 0.9, ""),
    (ASN, "ceasn:rights", "Rights", "skos:exactMatch", "Competency Framework Rights", 0.9, ""),
    (ASN, "ceasn:rightsHolder", "Rights Holder", "skos:exactMatch", "Competency Framework Rights Holder", 0.9, ""),
    (ASN, "ceasn:competencyText", "Competency Text", "skos:exactMatch", "Competency Definition Statement", 0.95, "The CTDL hub judge mapped this to Description (broad); the statement card is the direct meaning."),
    (ASN, "ceasn:codedNotation", "Coded Notation", "skos:exactMatch", "Competency Definition Code", 0.9, ""),
    (ASN, "ceasn:competencyCategory", "Competency Category", "skos:closeMatch", "Competency Definition Type", 0.8, "A label for the kind of statement (Strand, Standard); CEDS's type is an option set."),
    (ASN, "ceasn:competencyLabel", "Competency Label", "skos:closeMatch", "Competency Definition Short Name", 0.8, ""),
    (ASN, "ceasn:comment", "Comment", "skos:closeMatch", "Competency Definition Notes", 0.85, ""),
    (ASN, "ceasn:listID", "List ID", "skos:closeMatch", "Competency Definition Sequence", 0.8, ""),
    (ASN, "ceasn:educationLevelType", "Education Level Type", "skos:exactMatch", "Has Competency Definition Education Level", 0.9, ""),
    (ASN, "ceasn:conceptKeyword", "Concept Keyword", "skos:exactMatch", "Competency Definition Concept Keyword", 0.9, ""),
    (ASN, "ceasn:conceptTerm", "Concept Term", "skos:exactMatch", "Competency Definition Concept Term", 0.9, ""),
    (ASN, "ceasn:isPartOf", "Is Part Of", "skos:closeMatch", "Has Competency Framework (on Competency Definition)", 0.85, ""),
    (ASN, "ceasn:isChildOf", "Is Child Of", "skos:closeMatch", "Competency Definition Parent URL", 0.75, "A reference to the parent; CEDS also has Parent Identifier and Parent Code."),
    (ASN, "ceasn:prerequisiteAlignment", "Prerequisite Alignment", "skos:closeMatch", "Competency Definition Prerequisite Identifier", 0.75, ""),
    (ASN, "ceasn:dateModified", "Date Modified", "skos:exactMatch", None, None, "No last-modified card on CEDS's Competency Framework or Competency Definition."),
]

HEADER = """#curie_map:
#  skos: "http://www.w3.org/2004/02/skos/core#"
#  semapv: "https://w3id.org/semapv/vocab/"
#  sssom: "https://w3id.org/sssom/"
#mapping_set_id: "https://w3id.org/EDUcore/mappings/imported-case-ctdlasn-ceds/v1"
#mapping_set_title: "CASE 1.1 and CTDL-ASN 20260626 to the CEDS 14.0.0.0 hub (competency frameworks)"
#mapping_set_description: "Authored mappings that put CASE and CTDL-ASN on the same CEDS property cards, so the two meet through one hub card per idea. Subjects are EDUcore element IRIs; objects are CEDS HubReference card IRIs of manifest educore-2026-12-13, or sssom:NoTermFound where CEDS has no card. Comments say where a row agrees with, or departs from, the graph's judged edge."
#license: "https://creativecommons.org/licenses/by/4.0/"
#mapping_date: "{date}"
#object_source: "{ceds}"
#object_source_version: "14.0.0.0"
"""
COLUMNS = ["subject_id", "subject_label", "predicate_id", "object_id", "object_label",
           "mapping_justification", "confidence", "subject_source", "comment"]


def main(out_path, date="2026-12-14"):
    lines = [HEADER.format(date=date, ceds=CEDS).rstrip("\n"), "\t".join(COLUMNS)]
    for base, sid, slabel, pred, card_label, conf, comment in ROWS:
        if card_label is None:
            obj, olabel, conf_s = NONE, "", ""
        else:
            obj, olabel, conf_s = CEDS + BY_LABEL[card_label], card_label, f"{conf}"
        source = ("https://w3id.org/EDUcore/manifest/educore-2026-12-13/standards/CASE/1.1/elements" if base == CASE
                  else "https://w3id.org/EDUcore/manifest/educore-2026-12-13/standards/CTDLASN/20260626/elements")
        lines.append("\t".join([base + sid, slabel, pred, obj, olabel, "semapv:ManualMappingCuration",
                                conf_s, source, comment.replace("\t", " ")]))
    open(out_path, "w").write("\n".join(lines) + "\n")
    n_case = sum(1 for r in ROWS if r[0] == CASE)
    print(f"wrote {out_path}: {len(ROWS)} rows ({n_case} CASE, {len(ROWS) - n_case} CTDL-ASN; "
          f"{sum(1 for r in ROWS if r[4] is None)} NoTermFound)")


if __name__ == "__main__":
    main(*sys.argv[1:3])
