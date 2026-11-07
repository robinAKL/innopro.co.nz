"""Write tests/fixtures/expenses/*.json: real API response shapes for the Expenses UI (T-26), produced by the
same functions the API calls, inside a transaction that is rolled back (nothing is kept in the database).
Identities are synthetic ("Partner A" / "Partner B"); the viewer of every fixture is Partner B unless the
file name says otherwise.

Usage: python tools/make_expense_fixtures.py --host <pg-host> --user <entra-admin-upn>
"""
import argparse
import datetime as dt
import json
import sys
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "api"), str(Path(__file__).resolve().parent)]
from apply_schema import entra_token  # noqa: E402
from app import expenses as ex  # noqa: E402
from app.auth import Staff  # noqa: E402

OUT = ROOT / "tests" / "fixtures" / "expenses"
A = Staff(user_id="00000000-0000-0000-0000-00000000000a", name="partner.a@example.invalid", display_name="Partner A")
B = Staff(user_id="00000000-0000-0000-0000-00000000000b", name="partner.b@example.invalid", display_name="Partner B")


def write(name, data):
    (OUT / name).write_text(json.dumps(data, indent=2, ensure_ascii=False, default=str) + "\n", encoding="utf-8")
    print("wrote", name)


def build(conn):
    t = dt.date.today()
    d = lambda n: t - dt.timedelta(days=n)  # noqa: E731
    claims = [
        (A, {"merchant": "Warehouse Stationery", "description": "Printer paper and toner", "expense_date": d(40),
             "category": "office_supplies", "amount": "86.25", "gst_amount": "11.25", "payment_method": "Visa ****1234"},
         ["submit", ("B", "approve"), ("B", "paid", None, "ANZ transfer")]),
        (A, {"merchant": "Air New Zealand", "description": "AKL-WLG client workshop", "expense_date": d(20),
             "category": "travel", "amount": "289.00", "gst_amount": "37.70"}, ["submit", ("B", "approve")]),
        (B, {"merchant": "Microsoft", "description": "Microsoft 365 Business Standard", "expense_date": d(12),
             "category": "software_subscription", "amount": "37.80", "gst_amount": "4.93"}, ["submit"]),
        (A, {"merchant": "Ponsonby Cafe", "description": "Client lunch", "expense_date": d(8),
             "category": "meals_entertainment", "amount": "64.50", "gst_amount": "8.41"},
         ["submit", ("B", "reject", "Which client? Add the client name in notes")]),
        (A, {"merchant": "Wilson Parking", "description": "Parking, Viaduct", "expense_date": d(5),
             "category": "parking", "amount": "18.00"}, ["submit"]),
        (B, {"merchant": "OpenAI", "description": "API credits", "expense_date": d(3), "category": "software_subscription",
             "currency": "USD", "amount": "50.00", "amount_nzd": "86.40"}, []),
    ]
    ids = []
    for who, fields, steps in claims:
        cid = ex.create(conn, who, fields, note="fixture")
        ids.append(cid)
        for s in steps:
            if s == "submit":
                ex.transition(conn, who, cid, "submit")
            else:
                actor = B if s[0] == "B" else A
                ex.transition(conn, actor, cid, s[1], reason=s[2] if len(s) > 2 else None,
                              reference=s[3] if len(s) > 3 else None)
    write("meta.json", {"me": {"oid": B.user_id, "name": B.display_name},
                        "categories": [{"key": k, "label": en, "label_zh": zh} for k, (en, zh) in ex.CATEGORY_LABELS.items()],
                        "statuses": [{"key": k, "label": en, "label_zh": zh} for k, (en, zh) in ex.STATUS_LABELS.items()],
                        "receipt_types": sorted(ex.RECEIPT_TYPES), "max_receipt_mb": ex.MAX_RECEIPT_BYTES // 1048576})
    write("people.json", [{"oid": p.user_id, "name": p.display_name, "email": p.name, "me": p is B} for p in (A, B)])
    write("list_mine_partner_b.json", ex.list_claims(conn, B, {"scope": "mine"}))
    write("list_to_approve_partner_b.json", ex.list_claims(conn, B, {"scope": "to_approve"}))
    write("list_all_partner_b.json", ex.list_claims(conn, B, {"scope": "all"}))
    write("detail_paid.json", ex.get_one(conn, ids[0], B.user_id))
    write("detail_rejected_partner_a.json", ex.get_one(conn, ids[3], A.user_id))
    write("detail_draft_foreign_currency.json", ex.get_one(conn, ids[5], B.user_id))
    write("summary.json", ex.summary(conn, B, {}))
    up = ex.get_one(conn, ids[4], A.user_id)
    up["reading"] = {"ok": True, "problem": None, "low_confidence": ["gst_amount"]}
    write("upload_receipt_response_partner_a.json", up)
    write("errors.json", {
        "approve_own_claim": {"status": 403, "body": {"detail": "you cannot approve, reject or mark paid your own claim"}},
        "reject_without_reason": {"status": 422, "body": {"detail": "a reason is required to reject a claim"}},
        "submit_incomplete": {"status": 422, "body": {"detail": "cannot submit yet: missing merchant; missing amount in NZD"}},
        "wrong_state": {"status": 409, "body": {"detail": "cannot approve a claim that is draft"}},
        "receipt_type": {"status": 415, "body": {"detail": "receipts can be JPG, PNG, WebP or PDF"}},
        "signed_out": {"status": 401, "body": {"detail": "sign-in required"}}})


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--host", required=True); a.add_argument("--db", default="innopro"); a.add_argument("--user", required=True)
    a = a.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    with psycopg.connect(host=a.host, dbname=a.db, user=a.user, password=entra_token(), sslmode="require",
                         autocommit=True) as conn:
        before = conn.execute("SELECT last_value, is_called FROM fin.expense_ref_seq").fetchone()
        with conn.transaction():
            build(conn)
            raise psycopg.Rollback()
        conn.execute("SELECT setval('fin.expense_ref_seq', %s, %s)", before)
        left = conn.execute("SELECT count(*) FROM fin.people WHERE oid LIKE '00000000-0000-0000-0000-00000000000%%'").fetchone()[0]
        assert left == 0
    print("rolled back; nothing kept")


if __name__ == "__main__":
    main()
