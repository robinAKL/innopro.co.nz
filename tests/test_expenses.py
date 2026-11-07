"""Offline tests for the expense rules (T-25). No Azure access needed.
Run: python tests/test_expenses.py"""
import base64
import datetime as dt
import json
import os
import sys
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "api"))

from app import expenses as ex  # noqa: E402

A, B = "oid-partner-a", "oid-partner-b"


def _raises(status, fn, *args):
    try:
        fn(*args)
    except ex.RuleError as err:
        assert err.status == status, (err.status, err.message)
        return err.message
    raise AssertionError(f"expected RuleError {status}")


def test_submitter_can_never_decide_own_claim():
    for action in ("approve", "reject", "paid"):
        status = "approved" if action == "paid" else "submitted"
        msg = _raises(403, ex.authorize, action, A, A, status)
        assert "own claim" in msg
        assert ex.authorize(action, B, A, status) in ("approved", "rejected", "paid")


def test_only_owner_submits_withdraws_discards():
    assert ex.authorize("submit", A, A, "draft") == "submitted"
    assert ex.authorize("submit", A, A, "rejected") == "submitted"     # fix and resubmit
    assert ex.authorize("withdraw", A, A, "submitted") == "draft"
    assert ex.authorize("discard", A, A, "draft") == "discarded"
    for action, status in (("submit", "draft"), ("withdraw", "submitted"), ("discard", "draft")):
        _raises(403, ex.authorize, action, B, A, status)


def test_illegal_transitions_are_409():
    _raises(409, ex.authorize, "approve", B, A, "draft")
    _raises(409, ex.authorize, "approve", B, A, "approved")
    _raises(409, ex.authorize, "paid", B, A, "submitted")          # must be approved first
    _raises(409, ex.authorize, "withdraw", A, A, "approved")       # too late to withdraw
    _raises(409, ex.authorize, "submit", A, A, "paid")
    _raises(409, ex.authorize, "discard", A, A, "submitted")
    _raises(404, ex.authorize, "delete", A, A, "draft")


def test_identity_is_the_object_id_not_the_name():
    # same display name, different oid: still two people; same oid: still the submitter
    assert ex.authorize("approve", "oid-2", "oid-1", "submitted") == "approved"
    _raises(403, ex.authorize, "approve", "oid-1", "oid-1", "submitted")


def test_edit_rules():
    ex.authorize_edit(A, A, "draft")
    ex.authorize_edit(A, A, "rejected")
    _raises(403, ex.authorize_edit, B, A, "draft")
    for status in ("submitted", "approved", "paid", "discarded"):
        _raises(409, ex.authorize_edit, A, A, status)


def test_supporting_document_rules_and_financial_fields_are_not_part_of_attachment_write():
    for status in ("draft", "submitted", "approved", "rejected", "paid"):
        assert ex.authorize_attachment(A, A, status) is None
    _raises(403, ex.authorize_attachment, B, A, "submitted")
    _raises(409, ex.authorize_attachment, A, A, "discarded")
    import inspect
    source = inspect.getsource(ex.add_attachment)
    assert "INSERT INTO fin.expense_attachments" in source
    assert "UPDATE fin.expenses" not in source
    assert '"attachment_added"' in source


def test_invalid_supporting_attachment_id_returns_404_before_database_access():
    from fastapi import HTTPException
    from app.auth import Staff
    from unittest.mock import patch
    staff = Staff(user_id=A, name="A", display_name="A", email="a@example.test")
    with patch.object(ex.clients, "pg_connect", side_effect=AssertionError("database must not be queried")):
        try:
            ex.attachment_route("00000000-0000-0000-0000-000000000000", "not-a-uuid", staff)
        except HTTPException as err:
            assert err.status_code == 404
        else:
            raise AssertionError("invalid attachment IDs must return 404")


def test_submit_blockers():
    full = {"merchant": "Noel Leeming", "description": "Monitor", "expense_date": dt.date(2026, 10, 1),
            "category": "hardware", "amount": Decimal("399.00"), "amount_nzd": Decimal("399.00")}
    assert ex.submit_blockers(full, today=dt.date(2026, 11, 6)) == []
    b = ex.submit_blockers({**full, "merchant": None, "amount_nzd": None}, today=dt.date(2026, 11, 6))
    assert b == ["missing merchant", "missing amount in NZD"]
    assert "date is in the future" in ex.submit_blockers({**full, "expense_date": dt.date(2026, 12, 1)},
                                                         today=dt.date(2026, 11, 6))
    assert "unknown category" in ex.submit_blockers({**full, "category": "golf"}, today=dt.date(2026, 11, 6))


def test_clean_fields():
    f = ex.clean_fields({"amount": "12.345", "currency": "nzd", "category": "parking", "expense_date": "2026-11-01"})
    assert f["amount"] == Decimal("12.35") and f["amount_nzd"] == Decimal("12.35") and f["currency"] == "NZD"
    assert f["expense_date"] == dt.date(2026, 11, 1)
    f = ex.clean_fields({"amount": "20", "currency": "USD"})
    assert "amount_nzd" not in f                                    # foreign currency: user enters NZD cost
    _raises(422, ex.clean_fields, {"category": "golf"})
    _raises(422, ex.clean_fields, {"amount": "ten"})
    _raises(422, ex.clean_fields, {"currency": "NZ$"})
    _raises(422, ex.clean_fields, {"expense_date": "1/11/2026"})


def test_filters_shared_by_list_summary_csv():
    w, a = ex.build_filters({"scope": "to_approve"}, A)
    assert "e.status = 'submitted' AND e.submitter <> %s" in w and a[0] == A
    w, a = ex.build_filters({"scope": "mine", "status": "approved,paid", "month": "2026-10"}, A)
    assert "e.submitter = %s" in w and ["approved", "paid"] in a and "2026-10" in a
    w, a = ex.build_filters({"scope": "all"}, A)
    assert "(e.status <> 'draft' OR e.submitter = %s)" in w       # other people's drafts stay private
    w, a = ex.build_filters({"q": "50%_off"}, A)
    assert r"%50\%\_off%" in a
    _raises(422, ex.build_filters, {"scope": "everyone"}, A)
    _raises(422, ex.build_filters, {"status": "deleted"}, A)
    _raises(422, ex.build_filters, {"month": "Oct"}, A)
    _raises(422, ex.build_filters, {"date_from": "yesterday"}, A)


def test_csv_injection_is_neutralised():
    assert ex.csv_safe("=HYPERLINK(\"x\")") == "'=HYPERLINK(\"x\")"
    assert ex.csv_safe("-5") == "'-5" and ex.csv_safe("Parking") == "Parking" and ex.csv_safe(None) == ""


def test_dup_key():
    assert ex.dup_key("  Z  Energy ", dt.date(2026, 10, 2), "80", "NZD") == "z energy|2026-10-02|80.00|NZD"
    assert ex.dup_key(None, dt.date(2026, 10, 2), "80", "NZD") is None


def test_model_output_is_coerced_not_trusted():
    x = ex.coerce_extraction({"kind": "napkin", "currency": "dollars", "total_amount": "abc", "merchant_name": "Z",
                              "suggested_category": "golf", "issue_date": "2026-10-02", "evil": "x"})
    assert x.kind.value == "other" and x.currency == "NZD" and x.total_amount is None
    assert x.merchant_name == "Z" and x.suggested_category is None and str(x.issue_date) == "2026-10-02"


def test_record_checks_on_claim():
    e = {"merchant": "Z Energy", "expense_date": dt.date(2026, 10, 2), "currency": "NZD",
         "amount": Decimal("115.00"), "gst_amount": Decimal("15.00"), "description": "Fuel", "receipt_blob": None}
    codes = {c["code"]: c["level"] for c in ex.record_checks(e)}
    assert codes["gst"] == "ok" and codes["receipt"] == "warn"


def test_categories_and_statuses_have_labels():
    assert set(ex.CATEGORY_LABELS) == set(ex.em.CATEGORIES)
    assert set(ex.STATUS_LABELS) == set(ex.STATUSES)


def test_api_fails_closed_without_sign_in():
    from fastapi.testclient import TestClient
    from app.main import app
    os.environ.pop("AUTH_MODE", None)
    c = TestClient(app)
    for method, path in (("get", "/api/expenses"), ("get", "/api/expenses/summary"), ("get", "/api/expenses/meta"),
                         ("get", "/api/expenses/export.csv"), ("get", "/api/people"), ("get", "/api/expenses/version"),
                         ("post", "/api/expenses"), ("post", "/api/expenses/00000000-0000-0000-0000-000000000000/approve")):
        r = getattr(c, method)(path, **({"json": {}} if method == "post" else {}))
        assert r.status_code == 401, (path, r.status_code)


def test_forged_principal_without_staff_role_is_rejected():
    from fastapi.testclient import TestClient
    from app.main import app
    os.environ.update(AUTH_MODE="easyauth", ALLOWED_TENANT_ID="tenant-1", STAFF_ROLE="Staff")
    principal = base64.b64encode(json.dumps({"claims": [{"typ": "tid", "val": "tenant-1"},
                                                         {"typ": "oid", "val": "x"}]}).encode()).decode()
    try:
        r = TestClient(app).get("/api/expenses", headers={"x-ms-client-principal": principal,
                                                          "x-ms-client-principal-idp": "aad"})
        assert r.status_code == 401
    finally:
        os.environ.pop("AUTH_MODE", None)


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"ok   {name}")
            except Exception as exc:  # noqa: BLE001
                fails += 1
                print(f"FAIL {name}: {type(exc).__name__}: {exc}")
    print(f"{'all passed' if not fails else f'{fails} failed'}")
    sys.exit(1 if fails else 0)
