"""Delete ONE disposable test space and everything filed in it. Guard rails from incident T-19.

Refuses unless ALL of these hold:
  * the space code starts with "ZZ-" (tests must create ZZ- spaces; real client spaces are P-YYYY-NNN);
  * every document in the space was created by a test identity (created_by starts with "e2e-");
  * no intake item that targets the space was created by a real user.
Prints exactly what it will delete and requires --yes to act. Blobs go to soft delete (14-day undo).

Usage: python tools/purge_test_space.py ZZ-E2E-001 [--yes]
"""
import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "api")]
os.environ.setdefault("PG_HOST", "pg-innopro-3aenup.postgres.database.azure.com")
os.environ.setdefault("PG_DATABASE", "innopro")
os.environ.setdefault("PG_USER", "hello@innopro.co.nz")
os.environ.setdefault("STORAGE_ACCOUNT", "stinnopro3aenup")

from app import clients  # noqa: E402

TEST_PREFIX = "ZZ-"
TEST_ACTOR_PREFIX = "e2e-"


class Refused(SystemExit):
    pass


def plan(conn, code: str) -> dict:
    if not code.startswith(TEST_PREFIX):
        raise Refused(f"refused: {code} is not a disposable test space (must start with {TEST_PREFIX})")
    row = conn.execute("SELECT id, kind FROM kb.spaces WHERE code=%s", (code,)).fetchone()
    if row is None:
        raise Refused(f"refused: space {code} does not exist")
    sid = row[0]
    docs = conn.execute("SELECT d.id, d.created_by, v.blob_path FROM kb.documents d JOIN kb.document_versions v "
                        "ON v.document_id=d.id WHERE d.space_id=%s", (sid,)).fetchall()
    real = [str(d[0]) for d in docs if not str(d[1]).startswith(TEST_ACTOR_PREFIX)]
    if real:
        raise Refused(f"refused: {len(real)} document(s) in {code} were created by a real user: {real[:3]}")
    intakes = conn.execute("SELECT id, created_by, blob_path FROM kb.intake_items WHERE decision->>'space_code'=%s "
                           "OR document_id = ANY(%s)", (code, [d[0] for d in docs])).fetchall()
    real_in = [str(i[0]) for i in intakes if not str(i[1]).startswith(TEST_ACTOR_PREFIX)]
    if real_in:
        raise Refused(f"refused: intake item(s) by a real user target {code}: {real_in[:3]}")
    units = [r[0] for r in conn.execute("SELECT id FROM kb.knowledge_units WHERE space_id=%s", (sid,)).fetchall()]
    return {"space_id": sid, "docs": [d[0] for d in docs], "units": units, "intakes": [i[0] for i in intakes],
            "blobs": [d[2] for d in docs] + [i[2] for i in intakes]}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("space_code")
    ap.add_argument("--yes", action="store_true")
    a = ap.parse_args()
    with clients.pg_connect() as conn:
        p = plan(conn, a.space_code)
        print(f"{a.space_code}: documents {len(p['docs'])}, units {len(p['units'])}, intake items {len(p['intakes'])}, "
              f"blobs {len(set(p['blobs']))}")
        if not a.yes:
            print("dry run - pass --yes to delete")
            return 0
        with conn.transaction():
            conn.execute("DELETE FROM kb.review_events WHERE target_id = ANY(%s) OR target_id = ANY(%s)", (p["units"], p["docs"]))
            conn.execute("DELETE FROM kb.intake_items WHERE id = ANY(%s)", (p["intakes"],))
            conn.execute("DELETE FROM kb.unit_citations WHERE document_id = ANY(%s)", (p["docs"],))
            conn.execute("DELETE FROM kb.knowledge_units WHERE id = ANY(%s)", (p["units"],))
            conn.execute("DELETE FROM kb.entities WHERE space_id=%s", (p["space_id"],))
            conn.execute("DELETE FROM kb.documents WHERE id = ANY(%s)", (p["docs"],))
            conn.execute("DELETE FROM kb.spaces WHERE id=%s AND code LIKE 'ZZ-%%'", (p["space_id"],))
    for b in set(p["blobs"]):
        bc = clients.blob_container().get_blob_client(b)
        if bc.exists():
            bc.delete_blob()          # soft delete: recoverable for 14 days
    print("purged", a.space_code)
    return 0


if __name__ == "__main__":
    sys.exit(main())
