"""Live check of the expense workflow (T-25) against the real PostgreSQL, inside ONE transaction that is
rolled back at the end: no rows are left behind. Two synthetic staff identities (no real names) play
submitter and approver. Also checks the API role's grants (event log is append-only).

Usage: python tools/check_expenses.py --host <pg-host> --db innopro --user <entra-admin-upn>
"""
import argparse
import datetime as dt
import sys
from decimal import Decimal
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "api"), str(Path(__file__).resolve().parent)]
from apply_schema import entra_token  # noqa: E402
from app import expenses as ex  # noqa: E402
from app.auth import Staff  # noqa: E402

A = Staff(user_id="zz-check-a", name="check-a", display_name="Check A")
B = Staff(user_id="zz-check-b", name="check-b", display_name="Check B")
OK = []


def ok(msg):
    OK.append(msg)
    print("ok  ", msg)


def expect(status, fn, *args, **kw):
    try:
        fn(*args, **kw)
    except ex.RuleError as err:
        assert err.status == status, (status, err.status, err.message)
        return err.message
    raise AssertionError(f"expected {status}")


def run(conn):
    day = dt.date.today() - dt.timedelta(days=3)
    full = {"merchant": "ZZ Check Stationers", "description": "Printer paper", "expense_date": day,
            "category": "office_supplies", "amount": "57.50", "gst_amount": "7.50"}
    v0 = ex.version(conn)["version"]
    c1 = ex.create(conn, A, full, note="check")
    v1 = ex.version(conn)["version"]
    ex.update(conn, A, c1, {"notes": "v"})
    v2 = ex.version(conn)["version"]
    assert len({v0, v1, v2}) == 3, (v0, v1, v2)
    ok("version marker changes on create and on edit (live dashboard polling)")
    e = ex.get_one(conn, c1, A.user_id)
    assert e["status"] == "draft" and e["amount_nzd"] == "57.50" and e["ref"].startswith("E-")
    ok(f"A creates draft {e['ref']} (amount_nzd auto = amount for NZD)")
    expect(404, ex.get_one, conn, c1, B.user_id)
    ok("B cannot see A's draft (404)")
    expect(404, ex.transition, conn, B, c1, "submit")   # a draft is invisible to others
    ex.transition(conn, A, c1, "submit")
    ok("only A can submit A's claim")
    msg = expect(403, ex.transition, conn, A, c1, "approve")
    ok(f"A cannot approve own claim (403: {msg})")
    expect(422, ex.transition, conn, B, c1, "reject", reason="  ")
    ok("reject without a reason -> 422")
    ex.transition(conn, B, c1, "reject", reason="Please attach the receipt")
    expect(403, ex.update, conn, B, c1, {"amount": "1"})
    ex.update(conn, A, c1, {"amount": "56.50", "notes": "corrected"})
    e = ex.get_one(conn, c1, A.user_id)
    assert e["status"] == "rejected" and e["amount_nzd"] == "56.50" and e["reject_reason"]
    ok("B rejects with reason; only A can edit; edit keeps NZD amount in sync")
    ex.transition(conn, A, c1, "submit")
    expect(409, ex.update, conn, A, c1, {"amount": "1"})
    ok("submitted claim is locked for editing (409)")
    ex.transition(conn, B, c1, "approve")
    expect(403, ex.transition, conn, A, c1, "paid")
    expect(409, ex.transition, conn, B, c1, "approve")
    ex.transition(conn, B, c1, "paid", reference="ANZ 2026-11-06")
    e = ex.get_one(conn, c1, B.user_id)
    assert e["status"] == "paid" and e["approver"] == B.user_id and e["paid_by"] == B.user_id
    assert e["reject_reason"] is None and e["paid_reference"] == "ANZ 2026-11-06"
    actions = [(v["action"], v["actor"]) for v in e["events"]]
    assert actions == [("created", A.user_id), ("edited", A.user_id), ("submit", A.user_id),
                       ("reject", B.user_id), ("edited", A.user_id), ("submit", A.user_id),
                       ("approve", B.user_id), ("paid", B.user_id)], actions
    ok("approve -> paid by B; A cannot mark own claim paid; double approve 409; 8 events in order with actors")

    c2 = ex.create(conn, B, {**full, "merchant": "ZZ Check Air", "category": "travel", "amount": "420.00",
                             "gst_amount": None, "description": "AKL-WLG"})
    ex.transition(conn, B, c2, "submit")
    c3 = ex.create(conn, A, {**full, "merchant": "ZZ Check Cafe", "category": "meals_entertainment", "amount": "38.00"})
    ex.transition(conn, A, c3, "submit")
    ex.create(conn, A, {"merchant": "ZZ Check Draft"})
    todo_a = ex.list_claims(conn, A, {"scope": "to_approve"})["items"]
    todo_b = ex.list_claims(conn, B, {"scope": "to_approve"})["items"]
    assert [i["id"] for i in todo_a if i["merchant"].startswith("ZZ")] == [c2]
    assert [i["id"] for i in todo_b if i["merchant"].startswith("ZZ")] == [c3]
    assert all(i["can"]["approve"] for i in todo_a) and not any(i["can"]["approve"] for i in
                                                                ex.list_claims(conn, A, {"scope": "mine"})["items"])
    ok("to_approve queue holds only the other partner's submitted claims; own items never offer approve")

    dup = ex.create(conn, B, {**full, "amount": "56.50"})
    d = ex.get_one(conn, dup, B.user_id)["duplicates"]
    assert d and d[0]["id"] == c1 and d[0]["reason"] == "same merchant, date and amount"
    ok(f"duplicate warning: same merchant/date/amount as {d[0]['ref']}")

    flt = {"date_from": day.isoformat(), "date_to": day.isoformat(), "q": "ZZ Check"}
    s = ex.summary(conn, B, {k: v for k, v in flt.items() if k != "q"})
    checked = 0
    for group in ("by_month", "by_category", "by_person", "by_status"):
        for b in s[group]:
            got = ex.list_claims(conn, B, {**b["filter"], "scope": "all"}, size=200)
            assert got["total"] == b["count"] and got["sum_nzd"] == b["amount_nzd"], (group, b, got["total"], got["sum_nzd"])
            checked += 1
    assert s["total"]["amount_nzd"] == str(Decimal("56.50") + Decimal("420.00") + Decimal("38.00"))
    ok(f"summary: {checked} buckets each equal the sum of their drilldown list; total {s['total']['amount_nzd']} NZD")

    lst = ex.list_claims(conn, B, {**flt, "scope": "all"}, size=200)
    rows = ex.export_csv(conn, B, {**flt, "scope": "all"}).lstrip("﻿").strip().splitlines()
    assert len(rows) - 1 == lst["total"]
    ok(f"CSV has {len(rows) - 1} rows = list total for the same filters")

    with conn.transaction():
        try:
            with conn.transaction():
                conn.execute("UPDATE fin.expenses SET approver = submitter WHERE id = %s", (c3,))
            raise AssertionError("self-approval accepted by DB")
        except psycopg.errors.CheckViolation:
            ok("database itself rejects approver = submitter (check constraint)")


def grants(conn):
    q = "SELECT has_table_privilege('innopro-api', %s, %s)"
    want = {("fin.expense_events", "INSERT"): True, ("fin.expense_events", "UPDATE"): False,
            ("fin.expense_events", "DELETE"): False, ("fin.expenses", "UPDATE"): True,
            ("fin.expenses", "DELETE"): False, ("fin.people", "INSERT"): True}
    for (t, p), w in want.items():
        assert conn.execute(q, (t, p)).fetchone()[0] is w, (t, p)
    ok("innopro-api grants: events INSERT only (append-only), no DELETE on expenses")


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--host", required=True); a.add_argument("--db", default="innopro"); a.add_argument("--user", required=True)
    a = a.parse_args()
    with psycopg.connect(host=a.host, dbname=a.db, user=a.user, password=entra_token(), sslmode="require",
                         autocommit=True) as conn:
        grants(conn)
        before = conn.execute("SELECT last_value, is_called FROM fin.expense_ref_seq").fetchone()
        with conn.transaction():
            run(conn)
            raise psycopg.Rollback()
        conn.execute("SELECT setval('fin.expense_ref_seq', %s, %s)", before)   # sequences ignore rollback
        left = conn.execute("SELECT (SELECT count(*) FROM fin.expenses WHERE merchant LIKE 'ZZ Check%%'), "
                            "(SELECT count(*) FROM fin.people WHERE oid LIKE 'zz-check-%%')").fetchone()
        assert left == (0, 0), left
        ok("rolled back: 0 check rows left; ref sequence restored")
    print(f"{len(OK)} checks passed")


if __name__ == "__main__":
    main()
