"""Create the PostgreSQL principal for the Fly.io app and make it a member of "innopro-api" (idempotent).

Membership means it always has exactly the table rights the migrations give innopro-api, and no more.
Usage: python tools/grant_fly_identity.py --host <pg-host> --user <entra-admin-upn> --principal-id <object-id>
"""
import argparse
import sys
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apply_schema import entra_token  # noqa: E402

ROLE = "innopro-fly"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", required=True)
    ap.add_argument("--user", required=True)
    ap.add_argument("--principal-id", required=True)
    a = ap.parse_args()
    with psycopg.connect(host=a.host, dbname="postgres", user=a.user, password=entra_token(),
                         sslmode="require", autocommit=True) as conn:
        if conn.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (ROLE,)).fetchone() is None:
            conn.execute("SELECT * FROM pgaadauth_create_principal_with_oid(%s, %s, 'service', false, false)",
                         (ROLE, a.principal_id))
            print(f"created principal {ROLE}")
        conn.execute(f'GRANT "innopro-api" TO "{ROLE}"')
        print(f"{ROLE} is a member of innopro-api")
    return 0


if __name__ == "__main__":
    sys.exit(main())
