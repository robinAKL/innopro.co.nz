"""Validate knowledge-unit JSON (worked example or pipeline output) and export JSON Schemas.

Usage:
  python tools/verify_knowledge.py docs/examples/knowledge-units.case-w-k.json \
      --source doc-case-w-readme=<path> --source doc-case-k-readme=<path> \
      --forbid <term> --forbid <term> [--export-schemas schemas/json]

Checks:
  1. every unit validates against schemas/knowledge_models.py (type-specific attributes, lifecycle rules)
  2. every citation quote appears verbatim in its source document (when the source path is given)
  3. every number in a statement appears in that unit's quotes (no invented numbers)
  4. supporting_unit_ids of synthesised units resolve to units in the same file
  5. no forbidden (client-identifying) terms anywhere in the output
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "schemas"))

from pydantic import TypeAdapter  # noqa: E402

import knowledge_models as km  # noqa: E402
import expense_models as em  # noqa: E402
import ontology  # noqa: E402

NUM = re.compile(r"\d(?:[\d,.]*\d)?%?")   # a number never ends in "," or "." (sentence punctuation)


def export_schemas(out_dir: Path) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    files = {
        "knowledge_unit.schema.json": TypeAdapter(km.KnowledgeUnit).json_schema(),
        "extraction_result.schema.json": km.ExtractionResult.model_json_schema(),
        "receipt_extraction.schema.json": em.ReceiptExtraction.model_json_schema(),
        "ontology.json": ontology.as_json(),
    }
    for name, data in files.items():
        (out_dir / name).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return sorted(files)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("units_file")
    ap.add_argument("--source", action="append", default=[], help="document_id=path")
    ap.add_argument("--forbid", action="append", default=[])
    ap.add_argument("--export-schemas")
    a = ap.parse_args()

    raw_text = Path(a.units_file).read_text(encoding="utf-8")
    data = json.loads(raw_text)
    sources = {}
    for s in a.source:
        doc_id, path = s.split("=", 1)
        sources[doc_id] = Path(path).read_text(encoding="utf-8")

    adapter = TypeAdapter(km.KnowledgeUnit)
    errors: list[str] = []
    ids = {u["id"] for u in data["units"]}
    by_type: dict[str, int] = {}
    quotes_checked = 0

    for u in data["units"]:
        try:
            unit = adapter.validate_python(u)
        except Exception as exc:  # pydantic ValidationError
            errors.append(f"{u.get('id')}: schema: {exc}")
            continue
        by_type[unit.type] = by_type.get(unit.type, 0) + 1
        quote_blob = " ".join(c.quote for c in unit.citations)
        for c in unit.citations:
            if c.document_id in sources:
                quotes_checked += 1
                if c.quote not in sources[c.document_id]:
                    errors.append(f"{unit.id}: quote not found verbatim in {c.document_id}: {c.quote[:60]!r}")
        if unit.origin == "extracted":
            for n in NUM.findall(unit.statement):
                if n not in quote_blob:
                    errors.append(f"{unit.id}: number {n!r} in statement not present in quotes")
        for sid in unit.supporting_unit_ids:
            if str(sid) not in ids:
                errors.append(f"{unit.id}: supporting unit {sid} missing")
        for m in unit.entities:
            if m.entity_type not in ontology.ENTITY_TYPES:
                errors.append(f"{unit.id}: unknown entity_type {m.entity_type}")

    for term in a.forbid:  # whole-word, case-insensitive (so 'eve' does not match 'several')
        if re.search(rf"(?<!\w){re.escape(term)}(?!\w)", raw_text, flags=re.I):
            errors.append(f"forbidden term present: {term!r}")

    print(f"units: {len(data['units'])}  by type: {dict(sorted(by_type.items()))}")
    print(f"verbatim quotes checked against sources: {quotes_checked}")
    print(f"forbidden terms checked: {len(a.forbid)}")
    if a.export_schemas:
        print("exported:", ", ".join(export_schemas(ROOT / a.export_schemas)))
    if errors:
        print("FAILED:")
        for e in errors:
            print("  -", e)
        return 1
    print("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
