"""Unit tests for the knowledge and expense schemas. Run: python -m pytest tests -q  (or python tests/test_schemas.py)"""
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "schemas"))

from pydantic import TypeAdapter, ValidationError  # noqa: E402

import expense_models as em  # noqa: E402
import knowledge_models as km  # noqa: E402
import ontology  # noqa: E402
import taxonomy  # noqa: E402

KU = TypeAdapter(km.KnowledgeUnit)
CITE = {"document_id": "doc-1", "locator": "L1", "quote": "Missing/invalid rules block pricing."}


def _rule(**kw):
    base = dict(type="rule", statement="Missing pricing rules block pricing.", confidence=0.9,
                citations=[CITE], attributes={"when": "rule missing", "then": "block pricing"},
                scope={"space_code": "COMPANY"})
    base.update(kw)
    return base


def raises(fn):
    try:
        fn()
    except (ValidationError, ValueError):
        return True
    return False


def test_valid_rule():
    assert KU.validate_python(_rule()).type == "rule"


def test_extracted_unit_needs_citation():
    assert raises(lambda: KU.validate_python(_rule(citations=[])))


def test_wrong_attributes_for_type_rejected():
    assert raises(lambda: KU.validate_python(_rule(attributes={"subject": "a", "predicate": "b", "object": "c"})))


def test_publish_requires_reviewer():
    assert raises(lambda: KU.validate_python(_rule(status="published")))
    ok = KU.validate_python(_rule(status="published", review={"reviewer": "it-director", "reviewed_at": "2026-11-05T10:00:00Z"}))
    assert ok.status == "published"


def test_low_confidence_cannot_publish():
    assert raises(lambda: KU.validate_python(_rule(confidence=0.4, status="published",
                                                   review={"reviewer": "x", "reviewed_at": "2026-11-05T10:00:00Z"})))


def test_synthesised_needs_two_supports():
    ins = dict(type="insight", origin="synthesised", statement="Two cases keep numbers in code.", confidence=0.8,
               attributes={"observation": "o", "implication": "i", "generality": "cross_case"},
               scope={"space_code": "LIBRARY"})
    assert raises(lambda: KU.validate_python(dict(ins, supporting_unit_ids=["6f1c2a52-6a8e-4d0e-9a5e-1c0de0000001"])))
    assert KU.validate_python(dict(ins, supporting_unit_ids=["6f1c2a52-6a8e-4d0e-9a5e-1c0de0000001",
                                                             "6f1c2a52-6a8e-4d0e-9a5e-1c0de0000002"]))


def test_ontology_edges_and_resolution():
    ontology.check_edge("for_client", "project", "organisation")
    assert raises(lambda: ontology.check_edge("for_client", "system", "organisation"))
    assert ontology.normalise_name("Acme Ltd.") == ontology.normalise_name("ACME limited") == "acme"
    assert ontology.merge_policy("organisation", True, 0.99) == "suggest"   # never auto-merge orgs
    assert ontology.merge_policy("technology", False, 0.96) == "auto_merge"


def test_gst_three_twentythirds():
    x = em.ReceiptExtraction(kind="tax_invoice", total_amount=Decimal("115.00"), gst_amount=Decimal("15.00"))
    assert em.check_gst(x).level == "ok"
    y = em.ReceiptExtraction(kind="receipt", total_amount=Decimal("115.00"), gst_amount=Decimal("17.25"))
    assert em.check_gst(y).level == "warn"
    assert em.expected_gst(Decimal("84.60")) == Decimal("11.03")


def test_tsi_up_to_200_requires_basic_record():
    bare = em.ReceiptExtraction(kind="receipt", total_amount=Decimal("45"))
    r = em.check_taxable_supply_info(bare)
    assert r.level == "warn"
    for f in ("seller name", "date", "description"):
        assert f in r.message
    assert "GST number" not in r.message                       # not required at this tier
    full = em.ReceiptExtraction(kind="receipt", total_amount=Decimal("45"), merchant_name="Cafe",
                                issue_date=date(2026, 11, 1), description="Coffee")
    assert em.check_taxable_supply_info(full).level == "ok"


def test_tsi_200_to_1000_requires_gst_number_and_payment_info():
    base = dict(kind="tax_invoice", total_amount=Decimal("450"), merchant_name="Shop",
                issue_date=date(2026, 11, 1), description="Monitor")
    r = em.check_taxable_supply_info(em.ReceiptExtraction(**base))
    assert "seller GST number" in r.message and "payment info" in r.message
    incl_only = em.ReceiptExtraction(**base, merchant_gst_number="123-456-789", gst_inclusive_statement=True)
    r_incl = em.check_taxable_supply_info(incl_only)
    assert r_incl.level == "warn" and "payment info" in r_incl.message   # bare 'incl. GST' is not enough
    set_a = em.ReceiptExtraction(**base, merchant_gst_number="123-456-789", gst_inclusive_statement=True,
                                 gst_standard_rate_all_items_statement=True)
    assert em.check_taxable_supply_info(set_a).level == "ok"
    set_b = em.ReceiptExtraction(**base, merchant_gst_number="123-456-789",
                                 amount_excl_gst=Decimal("391.30"), gst_amount=Decimal("58.70"))
    assert em.check_taxable_supply_info(set_b).level == "ok"
    half_b = em.ReceiptExtraction(**base, merchant_gst_number="123-456-789", gst_amount=Decimal("58.70"))
    assert "payment info" in em.check_taxable_supply_info(half_b).message


def test_tsi_over_1000_requires_recipient_details():
    base = dict(kind="tax_invoice", total_amount=Decimal("1500"), merchant_name="Shop", issue_date=date(2026, 11, 1),
                description="Laptop", merchant_gst_number="123-456-789", gst_standard_rate_all_items_statement=True)
    r = em.check_taxable_supply_info(em.ReceiptExtraction(**base))
    assert "recipient name" in r.message and "recipient identifier" in r.message
    only_name = em.ReceiptExtraction(**base, recipient_name="INNOPRO Ltd")
    assert "recipient identifier" in em.check_taxable_supply_info(only_name).message
    full = em.ReceiptExtraction(**base, recipient_name="INNOPRO Ltd", recipient_identifier="hello@innopro.co.nz")
    assert em.check_taxable_supply_info(full).level == "ok"


def test_tsi_is_advisory_never_blocks():
    for amt in ("45", "450", "1500"):
        r = em.check_taxable_supply_info(em.ReceiptExtraction(kind="other", total_amount=Decimal(amt)))
        assert r.level == "warn" and "not tax advice" in r.message
    assert em.check_taxable_supply_info(em.ReceiptExtraction(kind="receipt", currency="AUD",
                                                             total_amount=Decimal("50"))).level == "info"


def test_duplicate_key_and_blocks():
    a = em.ReceiptExtraction(kind="receipt", merchant_name="  Café  Uno ", issue_date=date(2026, 11, 1), total_amount=Decimal("12.5"))
    b = em.ReceiptExtraction(kind="screenshot", merchant_name="café uno", issue_date=date(2026, 11, 1), total_amount=Decimal("12.50"))
    assert em.duplicate_key(a) == em.duplicate_key(b)
    bad = em.ReceiptExtraction(kind="receipt", total_amount=Decimal("-1"), issue_date=date(2999, 1, 1),
                               field_confidence={"total_amount": 0.5})
    levels = {r.code: r.level for r in em.run_checks(bad)}
    assert levels["amount"] == "block" and levels["date"] == "block" and levels["confidence"] == "warn"


def test_unknown_category_rejected():
    assert raises(lambda: em.ReceiptExtraction(kind="receipt", suggested_category="yachts"))


# --------------------------------------------------------------------------- spaces + taxonomy (T-12)
def test_unit_requires_exactly_one_space():
    no_scope = _rule(); no_scope.pop("scope")
    assert raises(lambda: KU.validate_python(no_scope))
    assert raises(lambda: KU.validate_python(_rule(scope={"space_code": "client w"})))   # bad code format
    assert KU.validate_python(_rule(scope={"space_code": "P-2026-001"})).scope.space_code == "P-2026-001"


def test_library_only_accepts_deidentified_units():
    assert raises(lambda: KU.validate_python(_rule(scope={"space_code": "LIBRARY", "client_ref": "Client W"})))
    assert raises(lambda: KU.validate_python(_rule(scope={"space_code": "LIBRARY", "visibility": "confidential"})))
    promoted = KU.validate_python(_rule(scope={"space_code": "LIBRARY"},
                                        promoted_from="6f1c2a52-6a8e-4d0e-9a5e-1c0de0000001"))
    assert str(promoted.promoted_from).endswith("0001")


def test_facets_use_controlled_vocabulary():
    ok = KU.validate_python(_rule(scope={"space_code": "COMPANY",
                                         "facets": {"industry": ["construction"], "process": ["quote_to_order"],
                                                    "topic": ["tax_gst", "ai_automation"]}}))
    assert ok.scope.facets.topic == ["tax_gst", "ai_automation"]
    assert raises(lambda: KU.validate_python(_rule(scope={"space_code": "COMPANY",
                                                          "facets": {"industry": ["yachting"]}})))


def test_retrieval_scope_isolates_client_spaces():
    spaces = [taxonomy.Space("COMPANY", "company"), taxonomy.Space("LIBRARY", "library"),
              taxonomy.Space("P-2026-001", "client"), taxonomy.Space("P-2026-002", "client"),
              taxonomy.Space("P-2025-009", "client", "archived")]
    a = taxonomy.Space("P-2026-001", "client")
    assert taxonomy.searchable_space_codes(a, spaces) == ["COMPANY", "LIBRARY", "P-2026-001"]
    assert taxonomy.searchable_space_codes(a, spaces, include_library=False) == ["COMPANY", "P-2026-001"]
    assert "P-2026-002" not in taxonomy.searchable_space_codes(a, spaces)
    assert taxonomy.searchable_space_codes(taxonomy.Space("P-2025-009", "client", "archived"), spaces) ==         ["COMPANY", "LIBRARY"]


def test_sql_seed_matches_python_vocabulary():
    import re
    sql = (ROOT / "db" / "migrations" / "002_spaces_taxonomy.sql").read_text(encoding="utf-8")
    block = sql.split("INSERT INTO taxonomy", 1)[1].split("ON CONFLICT", 1)[0]
    seeded = set(re.findall(r"\('(industry|process|topic)',\s*'([a-z_]+)'", block))
    expected = {(f, c) for f, codes in taxonomy.VOCABULARY.items() for c in codes}
    assert seeded == expected, (expected - seeded, seeded - expected)


def test_worked_example_units_each_have_one_space():
    import json
    data = json.loads((ROOT / "docs" / "examples" / "knowledge-units.case-w-k.json").read_text(encoding="utf-8"))
    codes = {KU.validate_python(u).scope.space_code for u in data["units"]}
    assert codes == {"CLIENT-W", "CLIENT-K", "LIBRARY"}


if __name__ == "__main__":
    n = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); n += 1
            print("PASS", name)
    print(f"{n} tests passed")
