"""Apply db/knowledge_schema.sql to the INNOPRO PostgreSQL server using an Entra access token
(no password needed; the signed-in az user is the server's Entra admin).

Usage: python tools/apply_schema.py --host <pg-host> --db innopro --user <upn> [--check-only]
Requires: az CLI logged in to the INNOPRO tenant, psycopg 3.
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parents[1]


def entra_token() -> str:
    out = subprocess.run(
        ["az", "account", "get-access-token", "--resource-type", "oss-rdbms", "-o", "json"],
        capture_output=True, text=True, check=True, shell=(sys.platform == "win32"))
    return json.loads(out.stdout)["accessToken"]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", required=True)
    ap.add_argument("--db", default="innopro")
    ap.add_argument("--user", required=True)
    ap.add_argument("--check-only", action="store_true")
    a = ap.parse_args()

    conn = psycopg.connect(host=a.host, dbname=a.db, user=a.user, password=entra_token(),
                           sslmode="require", autocommit=True)
    with conn:
        exists = conn.execute("SELECT to_regclass('kb.knowledge_units') IS NOT NULL").fetchone()[0]
        if a.check_only:
            pass
        elif exists:
            print("schema already present (kb.knowledge_units exists) - skipped")
        else:
            sql = (ROOT / "db" / "knowledge_schema.sql").read_text(encoding="utf-8")
            conn.execute(sql)
            print("schema applied")
        ext = conn.execute("SELECT extname, extversion FROM pg_extension ORDER BY 1").fetchall()
        tables = conn.execute(
            "SELECT table_name FROM information_schema.tables WHERE table_schema='kb' ORDER BY 1").fetchall()
        idx = conn.execute(
            "SELECT indexname FROM pg_indexes WHERE schemaname='kb' AND indexdef ILIKE '%hnsw%' ORDER BY 1").fetchall()
        print("extensions:", ", ".join(f"{n} {v}" for n, v in ext))
        print("kb tables:", ", ".join(t for (t,) in tables))
        print("hnsw indexes:", ", ".join(i for (i,) in idx))
    return 0


if __name__ == "__main__":
    sys.exit(main())
