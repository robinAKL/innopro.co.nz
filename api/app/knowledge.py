"""Knowledge spaces, document upload and the ingestion pipeline (T-13).

upload → private Blob (knowledge-sources/<space>/<doc>/v<n>/<file>) → text segments with locators
→ chunks + embeddings (kb.chunks) → kx-v1 candidate units (kb.knowledge_units + kb.unit_citations).
Nothing is published automatically: every unit starts as status=candidate for human review.
"""
from __future__ import annotations

import hashlib
import os
import json
import re
import time
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, Field

from schemas import ontology, taxonomy
from schemas.knowledge_models import UnitType

from . import clients, extract, kx
from .auth import Staff, require_staff

router = APIRouter(prefix="/api", tags=["knowledge"])
DOC_KINDS = {"case", "proposal", "meeting_notes", "contract", "sop", "research", "email", "spreadsheet", "other"}
MAX_CHUNKS_FOR_EXTRACTION = 60
PUBLISH_MIN_CONFIDENCE = float(os.getenv("PUBLISH_MIN_CONFIDENCE", "0.8"))
DUPLICATE_UNIT_SIMILARITY = 0.95   # cosine; same type, within the searchable scope of the space
EXTRACTION_WORKERS = 4      # stays well inside the gpt-5-mini deployment's tokens-per-minute quota


# ------------------------------------------------------------------------------------------- spaces
class NewSpace(BaseModel):
    code: str = Field(..., pattern=taxonomy.SPACE_CODE_RE.pattern)
    name: str = Field(..., min_length=2, max_length=120)
    client_ref: str | None = Field(None, max_length=80)


@router.get("/spaces")
def list_spaces(staff: Staff = Depends(require_staff)) -> list[dict]:
    with clients.pg_connect() as conn:
        rows = conn.execute(
            "SELECT s.code, s.kind, s.name, s.client_ref, s.status, "
            "(SELECT count(*) FROM kb.knowledge_units u WHERE u.space_id=s.id AND u.status='published'), "
            "(SELECT count(*) FROM kb.knowledge_units u WHERE u.space_id=s.id AND u.status='candidate'), "
            "(SELECT count(*) FROM kb.documents d WHERE d.space_id=s.id) "
            "FROM kb.spaces s ORDER BY s.kind, s.code").fetchall()
    return [dict(zip(("code", "kind", "name", "client_ref", "status", "published", "candidate", "documents"), r))
            for r in rows]


@router.post("/spaces", status_code=201)
def create_space(body: NewSpace, staff: Staff = Depends(require_staff)) -> dict:
    if body.code in taxonomy.SHARED_SPACES:
        raise HTTPException(409, "COMPANY and LIBRARY already exist")
    with clients.pg_connect() as conn:
        row = conn.execute("INSERT INTO kb.spaces (code, kind, name, client_ref) VALUES (%s,'client',%s,%s) "
                           "ON CONFLICT (code) DO NOTHING RETURNING code", (body.code, body.name, body.client_ref)).fetchone()
    if row is None:
        raise HTTPException(409, "space code already exists")
    return {"code": body.code, "kind": "client", "name": body.name}


# ---------------------------------------------------------------------------------------- documents
def _space(conn, code: str) -> tuple[str, str, str | None, str]:
    row = conn.execute("SELECT id, kind, client_ref, status FROM kb.spaces WHERE code=%s", (code,)).fetchone()
    if row is None:
        raise HTTPException(404, "unknown space")
    if row[3] != "active":
        raise HTTPException(409, "space is archived (read-only)")
    return str(row[0]), row[1], row[2], row[3]


def _safe_name(filename: str) -> str:
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", filename.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]).strip("-.")
    return name[:120] or "file"


def store_document(*, space_code: str, title: str, kind: str, filename: str, data: bytes, created_by: str) -> dict:
    """Validate, store in Blob and register the document version. Returns {document_id, ...}."""
    ext = extract.extension(filename)
    if not data:
        raise HTTPException(400, "empty file")
    if len(data) > extract.MAX_BYTES:
        raise HTTPException(413, "file larger than 25 MB")
    if kind not in DOC_KINDS:
        raise HTTPException(400, f"kind must be one of {sorted(DOC_KINDS)}")
    sha = hashlib.sha256(data).hexdigest()
    with clients.pg_connect() as conn:
        space_id, _, _, _ = _space(conn, space_code)
        dup = conn.execute("SELECT d.id FROM kb.document_versions v JOIN kb.documents d ON d.id=v.document_id "
                           "WHERE v.sha256=%s AND d.space_id=%s", (sha, space_id)).fetchone()
        if dup:   # duplicates are per space; other clients' spaces are never consulted
            return {"document_id": str(dup[0]), "duplicate": True, "status": "already_stored"}
        doc_id = str(uuid.uuid4())
        blob_path = f"{space_code}/{doc_id}/v1/{_safe_name(filename)}"
        from azure.storage.blob import ContentSettings
        clients.blob_container().upload_blob(blob_path, data, overwrite=False,
                                             content_settings=ContentSettings(content_type=extract.ALLOWED[ext]),
                                             metadata={"sha256": sha, "space": space_code})
        with conn.transaction():
            conn.execute("INSERT INTO kb.documents (id, title, kind, project_ref, created_by, space_id) "
                         "VALUES (%s,%s,%s,%s,%s,%s)", (doc_id, title[:200], kind, space_code, created_by, space_id))
            conn.execute("INSERT INTO kb.document_versions (document_id, version, blob_path, sha256, mime_type) "
                         "VALUES (%s,1,%s,%s,%s)", (doc_id, blob_path, sha, extract.ALLOWED[ext]))
    return {"document_id": doc_id, "duplicate": False, "status": "pending", "blob_path": blob_path, "sha256": sha}


def process_document(document_id: str, *, max_chunks: int = MAX_CHUNKS_FOR_EXTRACTION,
                     publish_by: str | None = None, facets: dict | None = None,
                     progress: Callable[[dict], None] | None = None) -> dict:
    """Parse → chunk → embed → extract units. Idempotent per document version.

    publish_by: Entra object id of the person who confirmed the intake. Their confirmation is the review:
    units with verified quotes and confidence ≥ PUBLISH_MIN_CONFIDENCE are published under their name;
    the rest stay candidate. Without publish_by everything stays candidate.
    progress: receives {"stage", ...} at each stage and after every extracted chunk. Failures in the
    callback never stop processing.
    """
    def report_progress(**state):
        if progress is None:
            return
        try:
            progress(state)
        except Exception:   # progress is best-effort UI feedback
            pass

    with clients.pg_connect() as conn:
        row = conn.execute(
            "SELECT v.blob_path, v.version, s.code, s.client_ref, v.parse_status FROM kb.document_versions v "
            "JOIN kb.documents d ON d.id=v.document_id JOIN kb.spaces s ON s.id=d.space_id "
            "WHERE v.document_id=%s ORDER BY v.version DESC LIMIT 1", (document_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "unknown document")
    blob_path, version, space_code, client_ref, parse_status = row
    if parse_status == "parsed":
        return {"document_id": document_id, "status": "already_parsed"}
    try:
        report_progress(stage="reading")
        data = clients.blob_container().download_blob(blob_path).readall()
        segments = extract.extract_segments(blob_path, data)
        chunks = extract.chunk_segments(segments)
        to_extract = min(len(chunks), max_chunks)
        report_progress(stage="embedding", pages=len(segments), chunks_total=to_extract)
        vectors = clients.embed([c.content for c in chunks]) if chunks else []
        scope = {"space_code": space_code, "client_ref": client_ref, "visibility": "internal"}
        report = {"document_id": document_id, "segments": len(segments), "chunks": len(chunks),
                  "embedding_dims": len(vectors[0]) if vectors else 0, "units": {}, "dropped": {}}
        with clients.pg_connect() as conn, conn.transaction():
            chunk_ids = []
            for c, v in zip(chunks, vectors):
                chunk_ids.append(str(conn.execute(
                    "INSERT INTO kb.chunks (document_id, version, ordinal, locator, content, embedding) "
                    "VALUES (%s,%s,%s,%s,%s,%s::vector) RETURNING id",
                    (document_id, version, c.ordinal, c.locator, c.content, clients.vector_literal(v))).fetchone()[0]))
        kept = []
        oc, deployment = clients.openai_client(), clients.setting("AI_CHAT_DEPLOYMENT")

        def run(pair):
            c, cid = pair
            return kx.extract_chunk(oc, deployment, document_id=document_id, version=version, chunk_id=cid,
                                    locator=c.locator, content=c.content, scope=scope)

        started = time.time()
        report_progress(stage="extracting", pages=len(segments), chunks_total=to_extract, chunks_done=0,
                        extract_started=started)
        with ThreadPoolExecutor(max_workers=EXTRACTION_WORKERS) as pool:   # results keep chunk order
            for done, res in enumerate(pool.map(run, list(zip(chunks, chunk_ids))[:max_chunks]), start=1):
                kept.extend(res.kept)
                for k, n in res.dropped.items():
                    report["dropped"][k] = report["dropped"].get(k, 0) + n
                report_progress(stage="extracting", pages=len(segments), chunks_total=to_extract,
                                chunks_done=done, extract_started=started, units_found=len(kept))
        report_progress(stage="saving", pages=len(segments), chunks_total=to_extract, chunks_done=to_extract,
                        units_found=len(kept))
        unit_vectors = clients.embed([u.statement for u in kept]) if kept else []
        report.update(published=0, candidate=0, merged_duplicates=0, entities=0)
        with clients.pg_connect() as conn, conn.transaction():
            space_id = str(conn.execute("SELECT id FROM kb.spaces WHERE code=%s", (space_code,)).fetchone()[0])
            for u, v in zip(kept, unit_vectors):
                store_unit(conn, u, v, document_id=document_id, version=version, space_id=space_id,
                           space_code=space_code, client_ref=client_ref, publish_by=publish_by,
                           min_conf=PUBLISH_MIN_CONFIDENCE, facets=facets or {}, report=report)
            conn.execute("UPDATE kb.document_versions SET parse_status='parsed', page_count=%s "
                         "WHERE document_id=%s AND version=%s", (len(segments), document_id, version))
        report["status"] = "parsed"
        report["chunks_sent_to_extraction"] = min(len(chunks), max_chunks)
        return report
    except Exception:
        with clients.pg_connect() as conn:
            conn.execute("UPDATE kb.document_versions SET parse_status='failed' WHERE document_id=%s AND version=%s",
                         (document_id, version))
        raise


def store_unit(conn, u, v, *, document_id, version, space_id, space_code, client_ref, publish_by, min_conf,
               facets, report) -> None:
    """Insert one validated unit — or merge it into an existing near-identical unit — with facets and entities."""
    vec = clients.vector_literal(v)
    dup = conn.execute(
        "SELECT id, 1 - (embedding <=> %s::vector) FROM kb.knowledge_units "
        "WHERE type=%s AND status IN ('candidate','reviewed','published') AND embedding IS NOT NULL "
        "AND space_id = %s ORDER BY embedding <=> %s::vector LIMIT 1",   # same space only: never attach a
        # client's evidence to a COMPANY/LIBRARY unit or to another client's unit
        (vec, u.type, space_id, vec)).fetchone()
    if dup and dup[1] >= DUPLICATE_UNIT_SIMILARITY:
        for c in u.citations:   # keep the new evidence on the existing unit
            conn.execute("INSERT INTO kb.unit_citations (unit_id, document_id, version, chunk_id, locator, quote) "
                         "VALUES (%s,%s,%s,%s,%s,%s)", (dup[0], document_id, version, c.chunk_id, c.locator, c.quote))
        conn.execute("INSERT INTO kb.review_events (target_kind, target_id, action, actor, note) "
                     "VALUES ('unit', %s, 'merge', %s, %s)",
                     (dup[0], publish_by or "system:kx", f"duplicate (cosine {dup[1]:.3f}) from document {document_id}"))
        report["merged_duplicates"] += 1
        return
    publish = bool(publish_by) and u.confidence >= min_conf
    attrs = u.attributes.model_dump(mode="json")
    conn.execute(
        "INSERT INTO kb.knowledge_units (id, type, statement, language, attributes, confidence, origin, status, "
        "project_ref, client_ref, visibility, tags, extracted_by, embedding, space_id, reviewed_by, reviewed_at) "
        "VALUES (%s,%s,%s,%s,%s::jsonb,%s,'extracted',%s,%s,%s,%s,%s,%s,%s::vector,%s,%s, CASE WHEN %s THEN now() END)",
        (str(u.id), u.type, u.statement, u.language, json.dumps(attrs), u.confidence,
         "published" if publish else "candidate", space_code, client_ref, u.scope.visibility, u.tags,
         u.extracted_by, vec, space_id, publish_by if publish else None, publish))
    for c in u.citations:
        conn.execute("INSERT INTO kb.unit_citations (unit_id, document_id, version, chunk_id, locator, quote) "
                     "VALUES (%s,%s,%s,%s,%s,%s)", (str(u.id), document_id, version, c.chunk_id, c.locator, c.quote))
    conn.execute("INSERT INTO kb.review_events (target_kind, target_id, action, actor, note) VALUES ('unit', %s, %s, %s, %s)",
                 (str(u.id), "publish" if publish else "create", publish_by if publish else "system:kx",
                  f"confirmed at intake; quotes verified; confidence {u.confidence:.2f} >= {min_conf}" if publish
                  else "extracted; awaiting review"))
    for facet, codes in facets.items():
        for code in codes:
            conn.execute("INSERT INTO kb.unit_facets (unit_id, facet, code) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                         (str(u.id), facet, code))
    for e in u.entities:
        norm = ontology.normalise_name(e.name)
        if not norm:
            continue
        eid = conn.execute(
            "INSERT INTO kb.entities (type, name, normalized_name, space_id) VALUES (%s,%s,%s,%s) "
            "ON CONFLICT (type, normalized_name, space_id) DO UPDATE SET name = kb.entities.name RETURNING id",
            (e.entity_type, e.name, norm, space_id)).fetchone()[0]
        conn.execute("INSERT INTO kb.unit_entities (unit_id, entity_id, role) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                     (str(u.id), eid, e.role))
        report["entities"] += 1
    report["units"][u.type] = report["units"].get(u.type, 0) + 1
    report["published" if publish else "candidate"] += 1


@router.post("/knowledge/documents", status_code=202)
async def upload_document(background: BackgroundTasks, file: UploadFile = File(...), space_code: str = Form(...),
                          title: str = Form(""), kind: str = Form("other"),
                          staff: Staff = Depends(require_staff)) -> dict:
    data = await file.read(extract.MAX_BYTES + 1)
    try:
        stored = store_document(space_code=space_code, title=title or file.filename or "Untitled", kind=kind,
                                filename=file.filename or "", data=data, created_by=staff.user_id)
    except extract.UnsupportedFile as exc:
        raise HTTPException(415, str(exc)) from exc
    if not stored["duplicate"]:
        background.add_task(process_document, stored["document_id"])
    return {k: v for k, v in stored.items() if k != "blob_path"}


VIEWABLE_TYPES = {"application/pdf", "text/plain", "text/markdown", "text/csv"}


def _documents(space: str | None) -> list[dict]:
    """Latest version of each document, newest first; only `space` when given, otherwise every space."""
    with clients.pg_connect() as conn:
        rows = conn.execute(
            "SELECT d.id, d.title, d.kind, v.parse_status, v.uploaded_at, "
            "(SELECT count(*) FROM kb.chunks c WHERE c.document_id=d.id) AS chunks, "
            "v.blob_path, v.mime_type, v.version, v.page_count, "
            "(SELECT count(DISTINCT c.unit_id) FILTER (WHERE u.status='published') FROM kb.unit_citations c "
            " JOIN kb.knowledge_units u ON u.id=c.unit_id WHERE c.document_id=d.id), "
            "(SELECT count(DISTINCT c.unit_id) FILTER (WHERE u.status='candidate') FROM kb.unit_citations c "
            " JOIN kb.knowledge_units u ON u.id=c.unit_id WHERE c.document_id=d.id), "
            "s.code, s.name, s.kind, s.status "
            "FROM kb.documents d JOIN kb.spaces s ON s.id=d.space_id "
            "JOIN LATERAL (SELECT * FROM kb.document_versions dv WHERE dv.document_id=d.id "
            "              ORDER BY dv.version DESC LIMIT 1) v ON true "
            "WHERE (%(space)s::text IS NULL OR s.code=%(space)s) ORDER BY v.uploaded_at DESC, d.id",
            {"space": space}).fetchall()
    return [{"id": str(r[0]), "title": r[1], "kind": r[2], "status": r[3], "uploaded_at": r[4].isoformat(),
             "chunks": r[5], "filename": r[6].rsplit("/", 1)[-1], "mime_type": r[7],
             "type": r[6].rsplit(".", 1)[-1].upper() if "." in r[6] else "", "version": r[8], "pages": r[9],
             "published": r[10] or 0, "candidate": r[11] or 0, "viewable": r[7] in VIEWABLE_TYPES,
             "space": r[12], "space_name": r[13], "space_kind": r[14], "space_archived": r[15] != "active"}
            for r in rows]


@router.get("/knowledge/documents")
def list_documents(space: str = Query(...), staff: Staff = Depends(require_staff)) -> list[dict]:
    """Documents stored in `space` only (never COMPANY/LIBRARY or another client)."""
    return _documents(space)


@router.get("/knowledge/documents/all")
def list_all_documents(staff: Staff = Depends(require_staff)) -> list[dict]:
    """Every space's documents for staff, each labelled with its space; files still open only through that space."""
    return _documents(None)


@router.get("/knowledge/documents/{document_id}/file")
def document_file(document_id: str, space: str = Query(...), download: bool = False,
                  staff: Staff = Depends(require_staff)) -> Response:
    """The original upload, streamed from the private container. Only served through the document's own space."""
    try:
        doc_id = str(uuid.UUID(document_id))
    except ValueError:
        raise HTTPException(404, "unknown document") from None
    with clients.pg_connect() as conn:
        row = conn.execute(
            "SELECT v.blob_path, v.mime_type FROM kb.documents d JOIN kb.spaces s ON s.id=d.space_id "
            "JOIN kb.document_versions v ON v.document_id=d.id WHERE d.id=%s AND s.code=%s "
            "ORDER BY v.version DESC LIMIT 1", (doc_id, space)).fetchone()
    if row is None:   # another space's document is indistinguishable from a missing one
        raise HTTPException(404, "unknown document")
    blob_path, mime = row
    data = clients.blob_container().download_blob(blob_path).readall()
    name = _safe_name(blob_path)
    inline = not download and mime in VIEWABLE_TYPES
    if inline and mime == "application/pdf":
        media, csp = mime, "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
    elif inline:   # Markdown/CSV would otherwise download; shown as text, never rendered as HTML
        media, csp = "text/plain; charset=utf-8", "default-src 'none'; sandbox"
    else:
        media, csp = mime or "application/octet-stream", "default-src 'none'; sandbox"
    return Response(data, media_type=media,
                    headers={"Content-Disposition": ("inline" if inline else "attachment") + f'; filename="{name}"',
                             "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff",
                             "Cache-Control": "private, no-store"})


@router.get("/knowledge/units")
def list_units(space: str = Query(...), status: str = Query("candidate"), include_library: bool = True,
               staff: Staff = Depends(require_staff)) -> list[dict]:
    """Units visible from `space`: that space + COMPANY (+ LIBRARY). Never another client's space."""
    with clients.pg_connect() as conn:
        rows = conn.execute(
            "SELECT u.id, u.type, u.statement, u.confidence, u.status, s.code, "
            "(SELECT json_agg(json_build_object('locator', c.locator, 'quote', c.quote)) FROM kb.unit_citations c "
            " WHERE c.unit_id=u.id) FROM kb.knowledge_units u JOIN kb.spaces s ON s.id=u.space_id "
            "WHERE u.status=%s AND u.space_id IN (SELECT kb.searchable_spaces((SELECT id FROM kb.spaces WHERE code=%s), %s)) "
            "ORDER BY u.created_at DESC LIMIT 200", (status, space, include_library)).fetchall()
    return [{"id": str(r[0]), "type": r[1], "statement": r[2], "confidence": r[3], "status": r[4], "space": r[5],
             "citations": r[6] or []} for r in rows]


# ------------------------------------------------------------------------------------------ browse
BROWSE_STATUSES = {"all": ["published", "candidate"], "published": ["published"], "candidate": ["candidate"]}
UNIT_TYPES = {t.value for t in UnitType}
SCOPE_SQL = "SELECT kb.searchable_spaces((SELECT id FROM kb.spaces WHERE code=%(space)s), %(lib)s)"


def _uuid_or_none(value: str | None, what: str) -> str | None:
    if not value:
        return None
    try:
        return str(uuid.UUID(value))
    except ValueError:
        raise HTTPException(400, f"invalid {what} id") from None


def _like(q: str) -> str:
    return "%" + re.sub(r"([\\%_])", r"\\\1", q.strip()) + "%"


@router.get("/knowledge/browse")
def browse_units(space: str = Query(...), include_library: bool = True, q: str = Query("", max_length=200),
                 type: str = Query(""), status: str = Query("all"), document: str | None = None,
                 limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0),
                 staff: Staff = Depends(require_staff)) -> dict:
    """One page of units visible from `space` (that space + COMPANY [+ LIBRARY]), newest first.

    counts ignore the type and status filters so every tab can show its size whichever tab is open;
    documents lists the sources cited by in-scope units, for the document filter.
    """
    if status not in BROWSE_STATUSES:
        raise HTTPException(400, "status must be all, published or candidate")
    if type and type not in UNIT_TYPES:
        raise HTTPException(400, "unknown unit type")
    params = {"space": space, "lib": include_library, "statuses": BROWSE_STATUSES[status], "q": q.strip(),
              "like": _like(q), "doc": _uuid_or_none(document, "document"), "type": type,
              "limit": limit, "offset": offset}
    base = ("FROM kb.knowledge_units u JOIN kb.spaces s ON s.id=u.space_id "
            f"WHERE u.space_id IN ({SCOPE_SQL}) AND u.status = ANY(%(statuses)s) "
            "AND (%(q)s = '' OR u.statement ILIKE %(like)s) "
            "AND (%(doc)s::uuid IS NULL OR EXISTS (SELECT 1 FROM kb.unit_citations c "
            "     WHERE c.unit_id=u.id AND c.document_id=%(doc)s::uuid)) ")
    typed = "AND (%(type)s = '' OR u.type = %(type)s) "
    with clients.pg_connect() as conn:
        if conn.execute("SELECT 1 FROM kb.spaces WHERE code=%s", (space,)).fetchone() is None:
            raise HTTPException(404, "unknown space")
        counts = conn.execute("SELECT u.type, u.status, count(*) " + base + "GROUP BY 1, 2",
                              dict(params, statuses=BROWSE_STATUSES["all"])).fetchall()
        total = conn.execute("SELECT count(*) " + base + typed, params).fetchone()[0]
        rows = conn.execute(
            "SELECT u.id, u.type, u.statement, u.status, u.confidence, s.code, u.created_at, "
            "(SELECT c.locator FROM kb.unit_citations c WHERE c.unit_id=u.id ORDER BY c.locator LIMIT 1), "
            "(SELECT count(*) FROM kb.unit_citations c WHERE c.unit_id=u.id) "
            + base + typed + "ORDER BY u.created_at DESC, u.id LIMIT %(limit)s OFFSET %(offset)s", params).fetchall()
        documents = conn.execute(
            "SELECT d.id, d.title, ds.code, count(DISTINCT u.id) FROM kb.unit_citations c "
            "JOIN kb.knowledge_units u ON u.id=c.unit_id JOIN kb.documents d ON d.id=c.document_id "
            "JOIN kb.spaces ds ON ds.id=d.space_id "
            f"WHERE u.space_id IN ({SCOPE_SQL}) AND u.status = ANY(%(statuses)s) "
            "GROUP BY 1, 2, 3 ORDER BY 2", params).fetchall() if offset == 0 else None
    out = {"total": total, "offset": offset, "limit": limit,
           "counts": [{"type": r[0], "status": r[1], "n": r[2]} for r in counts],
           "items": [{"id": str(r[0]), "type": r[1], "statement": r[2], "status": r[3], "confidence": r[4],
                      "space": r[5], "created_at": r[6].isoformat(), "locator": r[7], "citations": r[8]}
                     for r in rows]}
    if documents is not None:
        out["documents"] = [{"id": str(r[0]), "title": r[1], "space": r[2], "units": r[3]} for r in documents]
    return out


def _unit_in_scope(conn, unit_id: str, space: str, include_library: bool) -> tuple:
    row = conn.execute(
        "SELECT u.id, u.type, u.statement, u.status, u.confidence, s.code, s.name, u.created_at, u.reviewed_at, "
        "u.reviewed_by IS NOT NULL, u.extracted_by, u.language FROM kb.knowledge_units u "
        f"JOIN kb.spaces s ON s.id=u.space_id WHERE u.id=%(id)s AND u.space_id IN ({SCOPE_SQL})",
        {"id": unit_id, "space": space, "lib": include_library}).fetchone()
    if row is None:   # outside the scope of `space` is indistinguishable from missing
        raise HTTPException(404, "unknown unit")
    return row


@router.get("/knowledge/units/{unit_id}")
def unit_detail(unit_id: str, space: str = Query(...), include_library: bool = True,
                staff: Staff = Depends(require_staff)) -> dict:
    unit_id = _uuid_or_none(unit_id, "unit")
    with clients.pg_connect() as conn:
        r = _unit_in_scope(conn, unit_id, space, include_library)
        citations = conn.execute(
            "SELECT c.locator, c.quote, d.id, d.title FROM kb.unit_citations c "
            "JOIN kb.documents d ON d.id=c.document_id WHERE c.unit_id=%s ORDER BY d.title, c.locator",
            (unit_id,)).fetchall()
        facets = conn.execute(
            "SELECT f.facet, f.code, coalesce(t.label_en, f.code) FROM kb.unit_facets f "
            "LEFT JOIN kb.taxonomy t ON t.facet=f.facet AND t.code=f.code WHERE f.unit_id=%s ORDER BY 1, 3",
            (unit_id,)).fetchall()
        history = conn.execute(
            "SELECT action, at, note FROM kb.review_events WHERE target_kind='unit' AND target_id=%s "
            "ORDER BY at DESC LIMIT 10", (unit_id,)).fetchall()
    return {"id": str(r[0]), "type": r[1], "statement": r[2], "status": r[3], "confidence": r[4],
            "space": r[5], "space_name": r[6], "created_at": r[7].isoformat(),
            "reviewed_at": r[8].isoformat() if r[8] else None, "reviewed": r[9], "extracted_by": r[10],
            "language": r[11],
            "citations": [{"locator": c[0], "quote": c[1], "document_id": str(c[2]), "document": c[3]}
                          for c in citations],
            "facets": [{"facet": f[0], "code": f[1], "label": f[2]} for f in facets],
            "history": [{"action": h[0], "at": h[1].isoformat(), "note": h[2]} for h in history]}


class UnitReview(BaseModel):
    action: str = Field(..., pattern="^(publish|reject)$")
    space: str
    include_library: bool = True
    note: str | None = Field(None, max_length=500)


@router.post("/knowledge/units/{unit_id}/review")
def review_unit(unit_id: str, body: UnitReview, staff: Staff = Depends(require_staff)) -> dict:
    """Publish or reject a candidate unit. Only candidates can be reviewed; every change is audited."""
    unit_id = _uuid_or_none(unit_id, "unit")
    new_status = "published" if body.action == "publish" else "rejected"
    with clients.pg_connect() as conn, conn.transaction():
        _unit_in_scope(conn, unit_id, body.space, body.include_library)
        row = conn.execute(
            "UPDATE kb.knowledge_units SET status=%s, reviewed_by=%s, reviewed_at=now(), updated_at=now() "
            "WHERE id=%s AND status='candidate' RETURNING status", (new_status, staff.user_id, unit_id)).fetchone()
        if row is None:
            raise HTTPException(409, "only candidate units can be reviewed")
        conn.execute(
            "INSERT INTO kb.review_events (target_kind, target_id, action, actor, before, after, note) "
            "VALUES ('unit', %s, %s, %s, %s::jsonb, %s::jsonb, %s)",
            (unit_id, body.action, staff.user_id, json.dumps({"status": "candidate"}),
             json.dumps({"status": new_status}), body.note or f"{body.action}ed in knowledge browser"))
    return {"id": unit_id, "status": new_status}

