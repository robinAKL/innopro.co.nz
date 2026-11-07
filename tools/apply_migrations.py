"""Apply db/migrations/*.sql in order (after the base db/knowledge_schema.sql) and verify them.

Uses an Entra access token for the signed-in az user (no password). Each migration runs in its own
transaction and is recorded in kb.schema_migrations, so re-running is a no-op.

Usage:
  python tools/apply_migrations.py --host <pg-host> --db innopro --user <upn>            # apply + check
  python tools/apply_migrations.py --host <pg-host> --db innopro --user <upn> --check-only
"""
import argparse
import sys
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apply_schema import entra_token  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = sorted((ROOT / "db" / "migrations").glob("*.sql"))


def apply(conn) -> None:
    conn.execute("CREATE TABLE IF NOT EXISTS kb.schema_migrations "
                 "(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())")
    done = {r[0] for r in conn.execute("SELECT name FROM kb.schema_migrations")}
    for path in MIGRATIONS:
        if path.name in done:
            print(f"skip   {path.name} (already applied)")
            continue
        with conn.transaction():
            conn.execute(path.read_text(encoding="utf-8"))
            conn.execute("INSERT INTO kb.schema_migrations (name) VALUES (%s)", (path.name,))
        print(f"applied {path.name}")


def check(conn) -> None:
    rows = conn.execute("SELECT name, applied_at FROM kb.schema_migrations ORDER BY name").fetchall()
    print("migrations:", ", ".join(f"{n} @ {t:%Y-%m-%d %H:%M}Z" for n, t in rows))
    tables = [r[0] for r in conn.execute(
        "SELECT table_name FROM information_schema.tables WHERE table_schema='kb' "
        "AND table_name IN ('spaces','space_members','taxonomy','document_facets','unit_facets') ORDER BY 1")]
    print("new tables:", ", ".join(tables))
    print("spaces:", conn.execute("SELECT string_agg(code||'/'||kind, ', ' ORDER BY code) FROM kb.spaces").fetchone()[0])
    print("taxonomy:", ", ".join(f"{f}={n}" for f, n in conn.execute(
        "SELECT facet, count(*) FROM kb.taxonomy GROUP BY facet ORDER BY facet")))
    nn = conn.execute("SELECT string_agg(table_name||'.space_id '||is_nullable, ', ') FROM information_schema.columns "
                      "WHERE table_schema='kb' AND column_name='space_id'").fetchone()[0]
    print("space_id nullable:", nn)

    # Isolation check inside a transaction that is always rolled back: nothing is left behind.
    with conn.transaction():
        conn.execute("INSERT INTO kb.spaces (code, kind, name, client_ref) VALUES "
                     "('ZZ-CHECK-A','client','check A','A'), ('ZZ-CHECK-B','client','check B','B'), "
                     "('ZZ-CHECK-OLD','client','check old','C')")
        conn.execute("UPDATE kb.spaces SET status='archived' WHERE code='ZZ-CHECK-OLD'")
        q = ("SELECT string_agg(s.code, ', ' ORDER BY s.code) FROM kb.searchable_spaces("
             "(SELECT id FROM kb.spaces WHERE code=%s), %s) x JOIN kb.spaces s ON s.id = x")
        print("searchable(ZZ-CHECK-A, library=true): ", conn.execute(q, ("ZZ-CHECK-A", True)).fetchone()[0])
        print("searchable(ZZ-CHECK-A, library=false):", conn.execute(q, ("ZZ-CHECK-A", False)).fetchone()[0])
        print("searchable(ZZ-CHECK-OLD archived):    ", conn.execute(q, ("ZZ-CHECK-OLD", True)).fetchone()[0])
        raise psycopg.Rollback()   # undo the check rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", required=True)
    ap.add_argument("--db", default="innopro")
    ap.add_argument("--user", required=True)
    ap.add_argument("--check-only", action="store_true")
    a = ap.parse_args()
    with psycopg.connect(host=a.host, dbname=a.db, user=a.user, password=entra_token(),
                         sslmode="require", autocommit=True) as conn:
        if not a.check_only:
            apply(conn)
        check(conn)
        left = conn.execute("SELECT count(*) FROM kb.spaces WHERE code LIKE 'ZZ-CHECK-%'").fetchone()[0]
        print("check rows left behind:", left)
    return 0


if __name__ == "__main__":
    sys.exit(main())
