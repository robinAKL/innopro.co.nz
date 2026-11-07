"""Create the PostgreSQL Entra principal for the API's system-assigned managed identity (idempotent),
then apply db/migrations (003 grants least privilege on schema kb).

Usage: python tools/grant_api_identity.py --host <pg-host> --user <entra-admin-upn> --principal-id <object-id>
"""
import argparse
import subprocess
import sys
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apply_schema import entra_token  # noqa: E402

ROLE = "innopro-api"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", required=True)
    ap.add_argument("--user", required=True)
    ap.add_argument("--principal-id", required=True)
    a = ap.parse_args()
    with psycopg.connect(host=a.host, dbname="postgres", user=a.user, password=entra_token(),
                         sslmode="require", autocommit=True) as conn:
        if conn.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (ROLE,)).fetchone():
            print(f"principal {ROLE} already exists")
        else:
            conn.execute("SELECT * FROM pgaadauth_create_principal_with_oid(%s, %s, 'service', false, false)",
                         (ROLE, a.principal_id))
            print(f"created principal {ROLE}")
    return subprocess.call([sys.executable, str(Path(__file__).parent / "apply_migrations.py"),
                            "--host", a.host, "--db", "innopro", "--user", a.user])


if __name__ == "__main__":
    sys.exit(main())
