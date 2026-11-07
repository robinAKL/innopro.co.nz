"""Check the knowledge browser API (T-23) against the live database without changing it.

Runs the FastAPI app in-process with an e2e- test identity and your az login as the PG user. Everything
is a read, except one review call that runs inside a transaction which is always rolled back.

Usage (repo root, after az login):
  PG_HOST=... PG_DATABASE=innopro PG_USER=<your UPN> python tools/check_browse.py P-2026-001
"""
import sys
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "api"), str(ROOT)]

from fastapi.testclient import TestClient  # noqa: E402

from app import clients  # noqa: E402
from app.auth import Staff, require_staff  # noqa: E402
from app.main import app  # noqa: E402

app.dependency_overrides[require_staff] = lambda: Staff(user_id="e2e-check-browse", name="e2e check")
api = TestClient(app)


def get(path, **params):
    r = api.get(path, params=params)
    assert r.status_code == 200, (path, r.status_code, r.text)
    return r.json()


def main(space: str) -> int:
    spaces = get("/api/spaces")
    me = next(s for s in spaces if s["code"] == space)
    others = [s["code"] for s in spaces if s["kind"] == "client" and s["code"] != space]
    print(f"space {space}: published={me['published']} candidate={me['candidate']} documents={me['documents']}")

    first = get("/api/knowledge/browse", space=space, limit=25)
    by_status = {}
    for c in first["counts"]:
        by_status[c["status"]] = by_status.get(c["status"], 0) + c["n"]
    print("page 1:", len(first["items"]), "of", first["total"], "| counts by status", by_status,
          "| documents", [(d["title"][:40], d["units"]) for d in first["documents"]])
    assert len(first["items"]) == min(25, first["total"])
    assert first["total"] == sum(by_status.values())

    seen, offset = [], 0
    while True:
        page = get("/api/knowledge/browse", space=space, limit=25, offset=offset)
        seen += [u["id"] for u in page["items"]]
        if len(page["items"]) < 25:
            break
        offset += 25
    assert len(seen) == len(set(seen)) == first["total"], "paging must return every unit exactly once"
    print("paging: all", len(seen), "units returned once each")

    leaked = [u for u in get("/api/knowledge/browse", space=space, limit=100)["items"] if u["space"] in others]
    assert not leaked, "units from another client's space"
    print("isolation: no units from", others or "(no other client spaces)")
    company = get("/api/knowledge/browse", space="COMPANY", limit=100)
    assert not [u for u in company["items"] if u["space"] == space], "client units visible from COMPANY"
    assert not [d for d in company["documents"] if d["space"] == space], "client documents visible from COMPANY"
    others.append("COMPANY")
    print(f"isolation: COMPANY sees {company['total']} units, none from {space}")

    review = get("/api/knowledge/browse", space=space, status="candidate", limit=100)
    assert review["total"] == by_status.get("candidate", 0) and all(u["status"] == "candidate" for u in review["items"])
    print("to-review tab:", review["total"])

    for t in sorted({c["type"] for c in first["counts"]}):
        typed = get("/api/knowledge/browse", space=space, type=t, limit=100)
        assert all(u["type"] == t for u in typed["items"])
        assert typed["total"] == sum(c["n"] for c in first["counts"] if c["type"] == t)
    print("type tabs: totals match counts")

    word = first["items"][0]["statement"].split()[0][:6] if first["items"] else "x"
    hits = get("/api/knowledge/browse", space=space, q=word, limit=100)
    assert all(word.lower() in u["statement"].lower() for u in hits["items"])
    assert get("/api/knowledge/browse", space=space, q="%_no_such_text_%")["total"] == 0
    print(f"search {word!r}: {hits['total']} hits; LIKE wildcards are escaped")

    if first["documents"]:
        d = first["documents"][0]
        assert get("/api/knowledge/browse", space=space, document=d["id"], limit=100)["total"] == d["units"]
        print("document filter: matches", d["units"])

    if first["items"]:
        unit = first["items"][0]
        detail = get(f"/api/knowledge/units/{unit['id']}", space=space)
        print("detail:", detail["type"], len(detail["citations"]), "citations", len(detail["facets"]), "facets",
              len(detail["history"]), "events")
        for other in others:
            r = api.get(f"/api/knowledge/units/{unit['id']}", params={"space": other})
            if unit["space"] == space:
                assert r.status_code == 404, "a client unit must not be readable from another client's space"
        print("detail isolation: 404 from", others)

    if review["items"]:
        check_review_rolled_back(space, review["items"][0]["id"])
    return 0


def check_review_rolled_back(space: str, unit_id: str) -> None:
    real = clients.pg_connect

    class RollbackOnly:
        def __init__(self):
            # A dedicated connection, so the rolled-back and closed connection never goes back into the pool.
            self.conn = clients._EntraConnection.connect(**clients.pg_pool().kwargs)
            self.conn.execute("SELECT 1")          # open the outer transaction; the endpoint's block is a savepoint

        def __getattr__(self, name):
            return getattr(self.conn, name)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            self.conn.rollback()
            self.conn.close()

    @contextmanager
    def patched():
        clients.pg_connect = RollbackOnly
        try:
            yield
        finally:
            clients.pg_connect = real

    with patched():
        r = api.post(f"/api/knowledge/units/{unit_id}/review", json={"action": "publish", "space": space})
    assert r.status_code == 200 and r.json()["status"] == "published", r.text
    after = get(f"/api/knowledge/units/{unit_id}", space=space)
    assert after["status"] == "candidate", "rollback failed"
    print("review endpoint: publish accepted inside a rolled-back transaction; unit still candidate")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "P-2026-001"))
