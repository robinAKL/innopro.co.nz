"""Move every document and knowledge unit of mis-filed client spaces into COMPANY, then archive those spaces (T-12).

Used for INNOPRO's own shareholder consents that intake filed as if the shareholder were a client. Runs in one
transaction; without --apply it rolls back, so the default is a dry run that prints what would change.

- Documents and units: space_id -> COMPANY, project_ref -> 'COMPANY', client_ref -> NULL.
- Units with a near-identical unit (same type, cosine >= DUPLICATE_UNIT_SIMILARITY) already in COMPANY are merged the
  way ingestion merges them: their citations move onto the existing unit and the moved unit is deprecated.
- Entities: moved when COMPANY has no entity of the same type/normalised name; otherwise unit links and edges are
  repointed to the COMPANY entity and the old one is marked merged_into it.
- Spaces are archived, never deleted. Originals stay at their blob path and open through COMPANY.
- Writes a JSON backup of every affected row before changing anything.

Usage (repo root, after az login):
  PG_HOST=... PG_DATABASE=innopro PG_USER=<your UPN> python tools/move_to_company.py P-2026-002 P-2026-003 [--apply]
"""
import argparse
import datetime as dt
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "api"), str(ROOT)]

from app import clients  # noqa: E402
from app.knowledge import DUPLICATE_UNIT_SIMILARITY  # noqa: E402
from schemas import taxonomy  # noqa: E402

ACTOR = "system:T-12 move to COMPANY"


def rows(conn, sql, params):
    cur = conn.execute(sql, params)
    cols = [d.name for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def backup(conn, space_ids: list[str], out: Path) -> None:
    p = {"s": space_ids}
    unit_ids = "SELECT id FROM kb.knowledge_units WHERE space_id = ANY(%(s)s::uuid[])"
    ent_ids = "SELECT id FROM kb.entities WHERE space_id = ANY(%(s)s::uuid[])"
    data = {
        "spaces": rows(conn, "SELECT * FROM kb.spaces WHERE id = ANY(%(s)s::uuid[])", p),
        "documents": rows(conn, "SELECT * FROM kb.documents WHERE space_id = ANY(%(s)s::uuid[])", p),
        "knowledge_units": rows(conn, "SELECT id, type, statement, status, project_ref, client_ref, space_id, "
                                      "reviewed_by, reviewed_at FROM kb.knowledge_units "
                                      f"WHERE space_id = ANY(%(s)s::uuid[])", p),
        "unit_citations": rows(conn, f"SELECT * FROM kb.unit_citations WHERE unit_id IN ({unit_ids})", p),
        "entities": rows(conn, "SELECT id, type, name, normalized_name, merged_into, space_id FROM kb.entities "
                               "WHERE space_id = ANY(%(s)s::uuid[])", p),
        "unit_entities": rows(conn, f"SELECT * FROM kb.unit_entities WHERE entity_id IN ({ent_ids})", p),
        "edges": rows(conn, f"SELECT * FROM kb.edges WHERE (src_kind='entity' AND src_id IN ({ent_ids})) "
                            f"OR (dst_kind='entity' AND dst_id IN ({ent_ids}))", p),
    }
    out.write_text(json.dumps(data, default=str, ensure_ascii=False, indent=1), encoding="utf-8")


def move(conn, codes: list[str]) -> dict:
    company = conn.execute("SELECT id FROM kb.spaces WHERE code=%s", (taxonomy.COMPANY,)).fetchone()[0]
    spaces = conn.execute("SELECT id, code, kind, status FROM kb.spaces WHERE code = ANY(%s)", (codes,)).fetchall()
    if sorted(s[1] for s in spaces) != sorted(codes) or any(s[2] != "client" or s[3] != "active" for s in spaces):
        raise SystemExit(f"expected active client spaces {codes}, found {spaces}")
    ids = [str(s[0]) for s in spaces]
    report = {"documents": 0, "units_moved": 0, "units_merged": [], "entities_moved": 0, "entities_merged": [],
              "spaces_archived": codes}

    report["documents"] = conn.execute(
        "UPDATE kb.documents SET space_id=%s, project_ref=%s WHERE space_id = ANY(%s::uuid[])",
        (company, taxonomy.COMPANY, ids)).rowcount

    units = conn.execute("SELECT id, type, statement, status FROM kb.knowledge_units "
                         "WHERE space_id = ANY(%s::uuid[]) ORDER BY created_at, id", (ids,)).fetchall()
    for uid, utype, statement, status in units:
        dup = None
        if status in ("candidate", "reviewed", "published"):
            dup = conn.execute(
                "SELECT c.id, c.statement, 1 - (c.embedding <=> m.embedding) FROM kb.knowledge_units c, "
                "kb.knowledge_units m WHERE m.id=%s AND m.embedding IS NOT NULL AND c.space_id=%s AND c.type=%s "
                "AND c.status IN ('candidate','reviewed','published') AND c.embedding IS NOT NULL "
                "ORDER BY c.embedding <=> m.embedding LIMIT 1", (uid, company, utype)).fetchone()
        conn.execute("UPDATE kb.knowledge_units SET space_id=%s, project_ref=%s, client_ref=NULL WHERE id=%s",
                     (company, taxonomy.COMPANY, uid))
        if dup and dup[2] >= DUPLICATE_UNIT_SIMILARITY:
            conn.execute("UPDATE kb.unit_citations SET unit_id=%s WHERE unit_id=%s", (dup[0], uid))
            conn.execute("UPDATE kb.knowledge_units SET status='deprecated', updated_at=now() WHERE id=%s", (uid,))
            conn.execute("INSERT INTO kb.review_events (target_kind, target_id, action, actor, note) "
                         "VALUES ('unit', %s, 'merge', %s, %s)",
                         (dup[0], ACTOR, f"duplicate (cosine {dup[2]:.3f}) of unit {uid} moved to COMPANY"))
            conn.execute("INSERT INTO kb.review_events (target_kind, target_id, action, actor, note) "
                         "VALUES ('unit', %s, 'deprecate', %s, %s)", (uid, ACTOR, f"merged into {dup[0]}"))
            report["units_merged"].append((statement[:70], dup[1][:70], round(dup[2], 3)))
        else:
            report["units_moved"] += 1

    ents = conn.execute("SELECT id, type, name, normalized_name FROM kb.entities WHERE space_id = ANY(%s::uuid[]) "
                        "AND merged_into IS NULL ORDER BY id", (ids,)).fetchall()
    for eid, etype, name, norm in ents:
        target = conn.execute("SELECT id FROM kb.entities WHERE space_id=%s AND type=%s AND normalized_name=%s",
                              (company, etype, norm)).fetchone()
        if not target:
            conn.execute("UPDATE kb.entities SET space_id=%s WHERE id=%s", (company, eid))
            report["entities_moved"] += 1
            continue
        tid = target[0]
        conn.execute("INSERT INTO kb.unit_entities (unit_id, entity_id, role) SELECT unit_id, %s, role "
                     "FROM kb.unit_entities WHERE entity_id=%s ON CONFLICT DO NOTHING", (tid, eid))
        conn.execute("DELETE FROM kb.unit_entities WHERE entity_id=%s", (eid,))
        for end in ("src", "dst"):
            conn.execute(f"UPDATE kb.edges e SET {end}_id=%s WHERE {end}_kind='entity' AND {end}_id=%s AND NOT EXISTS "
                         f"(SELECT 1 FROM kb.edges x WHERE x.src_kind=e.src_kind AND x.relation=e.relation "
                         f"AND x.dst_kind=e.dst_kind AND x.{end}_id=%s AND "
                         f"x.{'dst' if end == 'src' else 'src'}_id=e.{'dst' if end == 'src' else 'src'}_id)",
                         (tid, eid, tid))
        conn.execute("UPDATE kb.entities SET merged_into=%s WHERE id=%s", (tid, eid))
        conn.execute("INSERT INTO kb.review_events (target_kind, target_id, action, actor, note) "
                     "VALUES ('entity', %s, 'merge', %s, %s)", (tid, ACTOR, f"entity {eid} ({name}) merged on move"))
        report["entities_merged"].append(name)

    conn.execute("UPDATE kb.spaces SET status='archived', archived_at=now() WHERE id = ANY(%s::uuid[])", (ids,))
    return report


def counts(conn, codes: list[str]) -> dict:
    out = {}
    for code in [taxonomy.COMPANY, *codes]:
        out[code] = conn.execute(
            "SELECT s.status, (SELECT count(*) FROM kb.documents d WHERE d.space_id=s.id), "
            "(SELECT count(*) FROM kb.knowledge_units u WHERE u.space_id=s.id AND u.status='published'), "
            "(SELECT count(*) FROM kb.knowledge_units u WHERE u.space_id=s.id AND u.status='candidate'), "
            "(SELECT count(*) FROM kb.entities e WHERE e.space_id=s.id AND e.merged_into IS NULL) "
            "FROM kb.spaces s WHERE s.code=%s", (code,)).fetchone()
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("codes", nargs="+")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    label = "(status, documents, published, candidate, entities)"
    with clients.pg_connect() as conn:
        ids = [str(r[0]) for r in conn.execute("SELECT id FROM kb.spaces WHERE code = ANY(%s)", (args.codes,))]
        out = ROOT / ".secrets" / f"t12-backup-{dt.datetime.now():%Y%m%d-%H%M%S}.json"
        out.parent.mkdir(exist_ok=True)
        backup(conn, ids, out)
        print("backup:", out)
        print("before", label, counts(conn, args.codes))
        tx = conn.transaction(force_rollback=not args.apply)
        with tx:
            report = move(conn, args.codes)
            print("after ", label, counts(conn, args.codes))
        for k, v in report.items():
            print(f"{k}: {v}")
        print("APPLIED" if args.apply else "DRY RUN - rolled back, nothing changed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
