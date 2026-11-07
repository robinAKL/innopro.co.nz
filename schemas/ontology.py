"""INNOPRO ontology: entity types, relation types (with allowed domain/range) and
entity-resolution helpers. Stored in PostgreSQL as `entities` + `edges` (db/knowledge_schema.sql)."""
from __future__ import annotations

import re
import unicodedata

ENTITY_TYPES: dict[str, str] = {
    "organisation": "A client, partner, supplier or vendor (role is an attribute, not a type).",
    "industry": "Sector, e.g. strata management, wholesale distribution, lending.",
    "project": "An INNOPRO engagement or internal build with a code such as 'case-w'.",
    "process": "A business workflow, e.g. quote-to-order, expense approval, AGM preparation.",
    "system": "Software/platform the client runs: Microsoft 365, Excel workbook, CRM, legacy portal.",
    "technology": "Building block we use: PostgreSQL, pgvector, Azure Functions, Playwright, OCR model.",
    "role": "Job role (never a named person): Finance Director, Property Manager, Underwriter.",
    "document_type": "Kind of artefact: tax invoice, bank statement, order workbook, meeting minutes.",
    "problem": "A recurring pain point: re-keying, unclear approvals, no API, manual reconciliation.",
    "solution_pattern": "Reusable approach: 'model classifies, code computes', per-action POC gate.",
    "deliverable": "What was handed over: portal, report template, runbook, automation.",
    "metric": "A measure we track: cycle time, error rate, hours per week (values live in facts).",
    "regulation": "External rule: NZ GST, privacy act, AML/CFT, body-corporate legislation.",
}

# relation -> (allowed source types, allowed target types, description)
RELATION_TYPES: dict[str, tuple[set[str], set[str], str]] = {
    "for_client":        ({"project"}, {"organisation"}, "project delivered for a client"),
    "in_industry":       ({"organisation", "project"}, {"industry"}, "sector membership"),
    "addresses":         ({"project", "solution_pattern", "deliverable"}, {"problem"}, "solves / targets a problem"),
    "uses_pattern":      ({"project", "deliverable"}, {"solution_pattern"}, "applies a reusable approach"),
    "uses_system":       ({"project", "process"}, {"system"}, "workflow depends on a client system"),
    "built_with":        ({"project", "deliverable"}, {"technology"}, "technology used"),
    "integrates_with":   ({"system", "deliverable"}, {"system"}, "data flows between systems"),
    "has_problem":       ({"process", "system", "organisation"}, {"problem"}, "observed pain point"),
    "consumes":          ({"process"}, {"document_type"}, "workflow input documents"),
    "produces":          ({"project", "process"}, {"deliverable", "document_type"}, "output"),
    "performed_by":      ({"process"}, {"role"}, "role responsible for a step"),
    "measured_by":       ({"process", "project"}, {"metric"}, "how success is measured"),
    "governed_by":       ({"process", "project"}, {"regulation"}, "regulatory constraint"),
    "part_of":           ({"process", "deliverable"}, {"process", "project"}, "composition"),
}

# Unit-to-unit relations are stored in the same edges table with kind='unit'.
UNIT_RELATIONS = {
    "supports": "evidence for an insight / pattern",
    "contradicts": "flagged by contradiction detection; must be resolved by a reviewer",
    "supersedes": "newer version replaces older",
    "derived_from": "unit synthesised from another unit",
    "applies_to": "rule/constraint applies to an entity (unit -> entity)",
}

_LEGAL_SUFFIX = re.compile(r"\b(ltd|limited|pty|inc|llc|co|company|group|nz)\.?$", re.I)


def normalise_name(name: str) -> str:
    """Canonical key for entity resolution: NFKC, casefold, strip punctuation and legal suffixes."""
    s = unicodedata.normalize("NFKC", name).casefold().strip()
    s = re.sub(r"[^\w\s]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    prev = None
    while prev != s:
        prev = s
        s = _LEGAL_SUFFIX.sub("", s).strip()
    return s


def merge_policy(entity_type: str, name_match: bool, cosine: float) -> str:
    """Entity-resolution decision. Organisations and roles are never auto-merged."""
    if entity_type in {"organisation", "role"}:
        return "suggest" if (name_match or cosine >= 0.92) else "new"
    if name_match:
        return "auto_merge"
    if cosine >= 0.95:
        return "auto_merge"
    if cosine >= 0.88:
        return "suggest"
    return "new"


def check_edge(relation: str, src_type: str, dst_type: str) -> None:
    if relation not in RELATION_TYPES:
        raise ValueError(f"unknown relation {relation}")
    src_ok, dst_ok, _ = RELATION_TYPES[relation]
    if src_type not in src_ok or dst_type not in dst_ok:
        raise ValueError(f"{relation} not allowed from {src_type} to {dst_type}")


def as_json() -> dict:
    return {
        "entity_types": ENTITY_TYPES,
        "relation_types": {k: {"from": sorted(a), "to": sorted(b), "description": d}
                           for k, (a, b, d) in RELATION_TYPES.items()},
        "unit_relations": UNIT_RELATIONS,
    }
