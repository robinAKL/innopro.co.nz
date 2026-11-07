"""Pass-1 knowledge extraction (prompt kx-v1) with strict post-validation.

The model proposes; this module disposes. A unit survives only if it:
  * validates against schemas/knowledge_models.py (type-specific attributes, scope, citations),
  * quotes the chunk verbatim (whitespace-normalised),
  * introduces no number that is absent from its quotes,
  * is a pass-1 type (no insight/pattern; those come from synthesis).
Everything else is dropped and counted, never silently repaired.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

from pydantic import TypeAdapter, ValidationError

from schemas import knowledge_models as km
from schemas import ontology

PROMPT_VERSION = "kx-v1"
PASS1_TYPES = {"fact", "decision", "constraint", "rule", "risk", "assumption", "open_question", "lesson"}
NUM = re.compile(r"\d(?:[\d,.]*\d)?%?")   # a number never ends in "," or "." (sentence punctuation)
CONTACT = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+|\+\d[\d ]{7,}\d|(?<!\d)0\d{1,2}[ -]\d{3}[ -]\d{3,4}(?!\d)")   # emails / phone numbers (not dates)
_KU = TypeAdapter(km.KnowledgeUnit)

ATTRIBUTE_GUIDE = """Attributes by type (use exactly these keys, nothing else; status/origin are set by the system):
fact: subject, predicate, object
decision: decision, rationale (optional), decided_by_role (optional), alternatives_rejected (list)
constraint: condition, consequence, kind = technical|commercial|legal|data|organisational
rule: when, then, kind = normative|calculation|approval|security|data, exceptions (list)
risk: risk, likelihood = low|medium|high|unknown, impact = low|medium|high|unknown, mitigation (optional)
assumption: assumption, validate_by (optional)
open_question: question, owner_role (optional), blocking (true/false)
lesson: situation, outcome = positive|negative|mixed, recommendation

Return JSON only: {"units": [{"type": ..., "statement": ..., "confidence": 0.5-1.0,
"attributes": {...}, "quotes": ["exact substring copied character-for-character from chunk_text"],
"entities": [{"entity_type": ..., "name": ...}], "tags": []}], "skipped_reason": null}
Each quote must be an exact substring of chunk_text: no locator, no added quotation marks, no ellipsis,
no paraphrase. The locator is attached automatically. Write each statement in the same language as the source text. Return {"units": []} if the chunk holds no
reusable knowledge (for example a title slide or table of contents)."""


def _system_prompt() -> str:
    for base in (Path(__file__).resolve().parents[1] / "prompts", Path(__file__).resolve().parents[2] / "prompts"):
        p = base / "knowledge_extraction.md"
        if p.exists():
            text = p.read_text(encoding="utf-8")
            return text.split("```", 2)[1].strip()          # the pass-1 system prompt block
    raise RuntimeError("prompts/knowledge_extraction.md not found")


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


_LOCATOR_SUFFIX = re.compile(r"\s*[\(\[](?:L\d|p\d|slide|rows|table|§|¶|chunk)[^\)\]]*[\)\]]\s*$", re.I)
_ENVELOPE = {"status", "origin", "confidence", "type", "statement", "quotes", "entities", "tags", "language"}
_WRAPPERS = "\"'“”‘’「」…"


def clean_quote(q: str) -> str:
    """Undo harmless model decoration (wrapping quote marks, ellipses, an appended locator) — never content."""
    q = _norm(q)
    q = _LOCATOR_SUFFIX.sub("", q)
    q = q.strip(_WRAPPERS + " ").removesuffix("...").removeprefix("...").strip(_WRAPPERS + " ")
    return q


@dataclass
class ChunkResult:
    kept: list = field(default_factory=list)            # validated KnowledgeUnit objects
    dropped: dict = field(default_factory=dict)         # reason -> count


def extract_chunk(client, deployment: str, *, document_id: str, version: int, chunk_id: str, locator: str,
                  content: str, scope: dict) -> ChunkResult:
    user = {
        "document_id": document_id, "document_version": version,
        "client_ref": scope.get("client_ref"), "project_ref": scope.get("space_code"),
        "industry": None, "ontology_entity_types": sorted(ontology.ENTITY_TYPES),
        "chunk_locator": locator, "chunk_text": content,
    }
    resp = client.chat.completions.create(
        model=deployment,
        messages=[{"role": "system", "content": _system_prompt() + "\n\n" + ATTRIBUTE_GUIDE},
                  {"role": "user", "content": json.dumps(user, ensure_ascii=False)}],
        response_format={"type": "json_object"},
        max_completion_tokens=6000,
        reasoning_effort=os.getenv("KX_REASONING_EFFORT", "medium"),  # "low" was ~2.5x faster but kept <50% of units
    )
    raw = resp.choices[0].message.content or "{}"
    return validate_units(raw, document_id=document_id, version=version, chunk_id=chunk_id,
                          locator=locator, content=content, scope=scope, model=deployment)


def validate_units(raw: str, *, document_id: str, version: int, chunk_id: str, locator: str, content: str,
                   scope: dict, model: str) -> ChunkResult:
    result = ChunkResult()

    def drop(reason: str):
        result.dropped[reason] = result.dropped.get(reason, 0) + 1

    try:
        proposed = json.loads(raw).get("units", [])
    except (json.JSONDecodeError, AttributeError):
        drop("invalid_json")
        return result
    chunk_norm = _norm(content)
    for u in proposed if isinstance(proposed, list) else []:
        if not isinstance(u, dict) or u.get("type") not in PASS1_TYPES:
            drop("type_not_allowed")
            continue
        quotes = [q for q in (u.get("quotes") or []) if isinstance(q, str) and q.strip()]
        quotes = [clean_quote(q) for q in quotes]
        if not quotes or any(q not in chunk_norm for q in quotes):
            drop("quote_not_verbatim")
            continue
        statement = str(u.get("statement", ""))
        if CONTACT.search(statement):
            drop("contact_details")
            continue
        if any(n not in " ".join(quotes) for n in NUM.findall(statement)):
            drop("number_not_in_quote")
            continue
        entities = [e for e in (u.get("entities") or [])
                    if isinstance(e, dict) and e.get("entity_type") in ontology.ENTITY_TYPES and e.get("name")]
        candidate = {
            "type": u["type"], "statement": statement,
            "language": "zh" if re.search(r"[一-鿿]", statement) else "en",
            "confidence": u.get("confidence", 0), "origin": "extracted", "status": "candidate",
            # envelope fields are set by us, never by the model; drop them if it nested them in attributes
            "attributes": {k: v for k, v in (u.get("attributes") or {}).items() if k not in _ENVELOPE},
            "citations": [{"document_id": document_id, "document_version": version, "chunk_id": chunk_id,
                           "locator": locator, "quote": q[:400]} for q in quotes],
            "scope": scope,
            "entities": [{"entity_type": e["entity_type"], "name": str(e["name"])[:120]} for e in entities],
            "tags": [str(t)[:40] for t in (u.get("tags") or [])][:8],
            "extracted_by": f"{model}@{PROMPT_VERSION}",
        }
        if candidate["confidence"] is None or float(candidate["confidence"]) < 0.5:
            drop("low_confidence")
            continue
        try:
            result.kept.append(_KU.validate_python(candidate))
        except ValidationError as exc:
            first = exc.errors()[0]
            where = ".".join(str(p) for p in first["loc"][1:3] if not isinstance(p, int)) or "unit"
            drop(f"schema_invalid:{where}:{first['type']}")
    return result
