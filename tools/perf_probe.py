"""Read-only latency probe for the admin API against the live database (T-56).

Times a fresh PG connection (what every request does today), the main GET endpoints in-process, and reports
table scan statistics plus EXPLAIN ANALYZE of the knowledge browse query. Run from your machine after az login;
round trips from NZ to Australia East are slower than in-region, so compare counts and ratios, not absolutes.

Usage (repo root):
  PG_HOST=... PG_DATABASE=innopro PG_USER=<your UPN> python tools/perf_probe.py P-2026-001
"""
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "api"), str(ROOT)]

from fastapi.testclient import TestClient  # noqa: E402

from app import clients  # noqa: E402
from app.auth import Staff, require_staff  # noqa: E402
from app.main import app  # noqa: E402

app.dependency_overrides[require_staff] = lambda: Staff(user_id="e2e-perf-probe", name="e2e perf probe")
api = TestClient(app)


def timed(fn, n=5):
    out = []
    for _ in range(n):
        t = time.perf_counter()
        fn()
        out.append((time.perf_counter() - t) * 1000)
    return f"median {statistics.median(out):6.0f} ms  min {min(out):6.0f}  max {max(out):6.0f}"


def main(space: str) -> int:
    clients.credential().get_token(clients.PG_SCOPE)

    def fresh_connect():
        with clients._EntraConnection.connect(**clients.pg_pool().kwargs) as c:
            c.execute("select 1").fetchone()

    def pooled():
        with clients.pg_connect() as c:
            c.execute("select 1").fetchone()

    print("fresh connect + select 1  ", timed(fresh_connect))
    print("pooled select 1           ", timed(pooled))
    conn = clients._EntraConnection.connect(**clients.pg_pool().kwargs)

    for path, params in [("/api/spaces", {}), ("/api/knowledge/browse", {"space": space, "limit": 25}),
                         ("/api/knowledge/documents", {"space": space}), ("/api/expenses", {})]:
        def call(path=path, params=params):
            r = api.get(path, params=params)
            assert r.status_code in (200, 404), (path, r.status_code, r.text[:200])
        print(f"GET {path:<24}", timed(call, 3))

    print("\ntables with sequential scans (top 12 by seq_tup_read):")
    for row in conn.execute("""select schemaname||'.'||relname, n_live_tup, seq_scan, seq_tup_read, coalesce(idx_scan,0)
                               from pg_stat_user_tables order by seq_tup_read desc limit 12""").fetchall():
        print("  {:<36} rows={:<7} seq_scan={:<7} seq_tup_read={:<10} idx_scan={}".format(*row))

    print("\nEXPLAIN ANALYZE browse page:")
    plan = conn.execute("""explain (analyze, buffers) select u.id from kb.knowledge_units u join kb.spaces s on s.id=u.space_id
        where u.space_id in (select id from kb.spaces where code = %s or kind = 'company')
        order by u.created_at desc, u.id limit 25""", (space,)).fetchall()
    for (line,) in plan:
        print("  " + line)
    conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "P-2026-001"))
