"""Smart intake (T-15): drop files → AI proposes where they belong → one click confirms → knowledge generated.

POST /api/intake/analyze          multipart files[] → one proposal per file (nothing filed yet)
POST /api/intake/{id}/confirm     optional overrides → create space if needed, file, extract, publish
GET  /api/intake/{id}             status + extraction report
POST /api/intake/{id}/discard     drop a staged upload

The proposal covers: title, document type, organisation, target space (existing match or a new client
space with the next P-YYYY-NNN code), industry/process/topic tags from the controlled vocabulary, and
duplicates (identical file anywhere; near-identical opening text = likely new version).
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import time
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from schemas import ontology, taxonomy

from . import clients, extract
from .auth import Staff, require_staff
from .knowledge import DOC_KINDS, process_document

router = APIRouter(prefix="/api/intake", tags=["intake"])
PROMPT_VERSION = "ic-v2"
NEAR_DUPLICATE_SIMILARITY = 0.92
STAGING = "_staging"


def _prompt() -> str:
    for base in (Path(__file__).resolve().parents[1] / "prompts", Path(__file__).resolve().parents[2] / "prompts"):
        p = base / "intake_classify.md"
        if p.exists():
            return p.read_text(encoding="utf-8").split("```", 2)[1].strip()
    raise RuntimeError("prompts/intake_classify.md not found")


def clean_classification(raw: dict, filename: str, opening: str = "") -> dict:
    """Validate the model's proposal; never trust free-form codes or invented organisations."""
    def codes(facet):
        vals = raw.get(facet) or []
        return [c for c in vals if isinstance(c, str) and c in taxonomy.VOCABULARY[facet]][:2]
    kind = raw.get("doc_kind") if raw.get("doc_kind") in DOC_KINDS else "other"
    org = raw.get("organisation")
    org = org.strip()[:80] if isinstance(org, str) and org.strip() else None
    # Only explicitly internal material goes to COMPANY. Unknown client ≠ internal: the card asks the user.
    # INNOPRO's own governance papers name shareholders/directors, which are not clients; proposals never qualify.
    # Companies Office forms list field labels before values, so the model can mistake the shareholder for the
    # subject: a Companies Act form naming INNOPRO, or INNOPRO returned as the organisation, is decided here.
    text = opening.lower()
    statutory = "companies act 1993" in text and "innopro" in text
    governance = kind != "proposal" and (bool(raw.get("about_innopro")) or statutory
                                         or "innopro" in (org or "").lower())
    internal = governance or (bool(raw.get("is_internal")) and org is None)
    title = str(raw.get("title") or Path(filename).stem)[:80].strip() or Path(filename).stem
    return {
        "title": title, "doc_kind": kind, "is_internal": internal, "organisation": org,
        "project": (str(raw["project"])[:80] if raw.get("project") else None),
        "facets": {f: codes(f) for f in taxonomy.FACETS},
        "language": raw.get("language") if raw.get("language") in ("en", "zh", "mixed") else "en",
        "summary": str(raw.get("summary") or "")[:200],
    }


def next_space_code(existing: list[str], year: int) -> str:
    nums = [int(m.group(1)) for c in existing if (m := re.fullmatch(rf"P-{year}-(\d{{3}})", c))]
    return f"P-{year}-{(max(nums) + 1) if nums else 1:03d}"


def match_space(organisation: str | None, internal: bool, spaces: list[dict], fallback_name: str = "") -> dict:
    """Existing client space whose name/client_ref matches the organisation, else a proposed new one.

    Client material is never filed in COMPANY by default: if the client cannot be identified the proposal
    is a new client space marked uncertain, and the confirmation card asks the user to name or pick it.
    """
    if internal:
        return {"code": taxonomy.COMPANY, "name": "INNOPRO company", "new": False, "uncertain": False,
                "reason": "INNOPRO internal material"}
    if not organisation:
        code = next_space_code([s["code"] for s in spaces], dt.date.today().year)
        return {"code": code, "name": (fallback_name or "Unnamed client")[:80], "new": True, "uncertain": True,
                "reason": "client not identified in the document - please confirm the client/project"}
    key = ontology.normalise_name(organisation)
    for s in spaces:
        if s["kind"] != "client" or s["status"] != "active":
            continue
        names = [ontology.normalise_name(x) for x in (s["name"], s.get("client_ref") or "") if x]
        if any(key and (key == n or key in n or n in key) for n in names if n):
            return {"code": s["code"], "name": s["name"], "new": False, "uncertain": False,
                    "reason": f"matches existing space for {organisation}"}
    code = next_space_code([s["code"] for s in spaces], dt.date.today().year)
    return {"code": code, "name": organisation, "new": True, "uncertain": False, "reason": f"new client: {organisation}"}


def visible_space_codes(target_code: str, spaces: list[dict]) -> list[str]:
    """Spaces a duplicate check for `target_code` may look at: the target itself (if it exists and is
    active) plus the shared COMPANY and LIBRARY spaces. Never another client's space."""
    allowed = {taxonomy.COMPANY, taxonomy.LIBRARY, target_code}
    return sorted(s["code"] for s in spaces if s["code"] in allowed and s["status"] == "active")


def _classify(filename: str, text: str) -> dict:
    vocab = {f.upper(): sorted(taxonomy.VOCABULARY[f]) for f in taxonomy.FACETS}
    resp = clients.openai_client().chat.completions.create(
        model=clients.setting("AI_CHAT_DEPLOYMENT"),
        messages=[{"role": "system", "content": _prompt()},
                  {"role": "user", "content": json.dumps({"file_name": filename, "opening_text": text[:6000], **vocab},
                                                         ensure_ascii=False)}],
        response_format={"type": "json_object"}, max_completion_tokens=3000, reasoning_effort="low")
    try:
        return json.loads(resp.choices[0].message.content or "{}")
    except json.JSONDecodeError:
        return {}


@router.post("/analyze")
async def analyze(files: list[UploadFile] = File(...), staff: Staff = Depends(require_staff)) -> list[dict]:
    if len(files) > 10:
        raise HTTPException(400, "at most 10 files per batch")
    with clients.pg_connect() as conn:
        spaces = [dict(zip(("code", "kind", "name", "client_ref", "status", "id"), r)) for r in conn.execute(
            "SELECT code, kind, name, client_ref, status, id FROM kb.spaces").fetchall()]
    out = []
    for f in files:
        name = f.filename or "file"
        data = await f.read(extract.MAX_BYTES + 1)
        try:
            ext = extract.extension(name)
        except extract.UnsupportedFile as exc:
            out.append({"filename": name, "error": str(exc)}); continue
        if not data or len(data) > extract.MAX_BYTES:
            out.append({"filename": name, "error": "empty file or larger than 25 MB"}); continue
        sha = hashlib.sha256(data).hexdigest()
        segments = extract.extract_segments(name, data)
        opening = "\n\n".join(s.text for s in segments)[:6000]
        proposal = clean_classification(_classify(name, opening), name, opening)
        space = match_space(proposal["organisation"], proposal["is_internal"], spaces,
                            fallback_name=proposal.get("project") or proposal["title"])
        # pending new spaces proposed earlier in this batch get distinct codes
        if space["new"]:
            taken = [s["code"] for s in spaces] + [o["proposal"]["space"]["code"] for o in out if "proposal" in o]
            space["code"] = next_space_code(taken, dt.date.today().year)
        proposal["space"] = space
        proposal["duplicate"] = _duplicates(sha, opening, visible_space_codes(space["code"], spaces))
        blob_path = f"{STAGING}/{sha[:16]}/{re.sub(r'[^A-Za-z0-9._-]+', '-', name)[:120]}"
        clients.blob_container().upload_blob(blob_path, data, overwrite=True,
                                             metadata={"sha256": sha, "staged_by": staff.user_id})
        with clients.pg_connect() as conn:
            item_id = conn.execute(
                "INSERT INTO kb.intake_items (created_by, filename, blob_path, sha256, mime_type, size_bytes, proposal) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s::jsonb) RETURNING id",
                (staff.user_id, name, blob_path, sha, extract.ALLOWED[ext], len(data), json.dumps(proposal))).fetchone()[0]
            conn.commit()
        out.append({"id": str(item_id), "filename": name, "proposal": proposal})
    return out


def _duplicates(sha: str, opening: str, scope_codes: list[str]) -> dict:
    """Exact and near-duplicate check limited to `scope_codes` (target space + shared spaces).
    Documents in other clients' spaces are invisible here: no match, no title, no space code."""
    with clients.pg_connect() as conn:
        exact = conn.execute(
            "SELECT d.id, d.title, s.code FROM kb.document_versions v JOIN kb.documents d ON d.id=v.document_id "
            "JOIN kb.spaces s ON s.id=d.space_id WHERE v.sha256=%s AND s.code = ANY(%s) LIMIT 1",
            (sha, scope_codes)).fetchone()
        if exact:
            return {"kind": "identical", "document_id": str(exact[0]), "title": exact[1], "space": exact[2]}
        if not opening.strip():
            return {"kind": "none"}
        vec = clients.vector_literal(clients.embed([opening[:4000]])[0])
        near = conn.execute(
            "SELECT d.id, d.title, s.code, 1 - (c.embedding <=> %s::vector) FROM kb.chunks c "
            "JOIN kb.documents d ON d.id=c.document_id JOIN kb.spaces s ON s.id=d.space_id "
            "WHERE c.ordinal = 0 AND c.embedding IS NOT NULL AND s.code = ANY(%s) "
            "ORDER BY c.embedding <=> %s::vector LIMIT 1", (vec, scope_codes, vec)).fetchone()
    if near and near[3] >= NEAR_DUPLICATE_SIMILARITY:
        return {"kind": "similar", "document_id": str(near[0]), "title": near[1], "space": near[2],
                "similarity": round(float(near[3]), 3)}
    return {"kind": "none"}


class Overrides(BaseModel):
    title: str | None = Field(None, max_length=200)
    doc_kind: str | None = None
    space_code: str | None = Field(None, pattern=taxonomy.SPACE_CODE_RE.pattern)
    new_space_name: str | None = Field(None, max_length=120)
    facets: dict[str, list[str]] | None = None


def _load_item(conn, item_id: str, staff: Staff):
    row = conn.execute("SELECT status, filename, blob_path, sha256, mime_type, proposal, created_by, document_id, result "
                       "FROM kb.intake_items WHERE id=%s", (item_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "unknown intake item")
    return dict(zip(("status", "filename", "blob_path", "sha256", "mime_type", "proposal", "created_by",
                     "document_id", "result"), row))


@router.post("/{item_id}/confirm", status_code=202)
def confirm(item_id: str, background: BackgroundTasks, body: Overrides | None = None,
            staff: Staff = Depends(require_staff)) -> dict:
    body = body or Overrides()
    with clients.pg_connect() as conn, conn.transaction():
        item = _load_item(conn, item_id, staff)
        if item["status"] != "analyzed":
            raise HTTPException(409, f"already {item['status']}")
        p = item["proposal"]
        if p["duplicate"]["kind"] == "identical" and not body.space_code:
            raise HTTPException(409, "identical file already in the knowledge base")
        kind = body.doc_kind if body.doc_kind in DOC_KINDS else p["doc_kind"]
        title = (body.title or p["title"]).strip()
        facets = {f: [c for c in (body.facets or p["facets"]).get(f, []) if c in taxonomy.VOCABULARY[f]]
                  for f in taxonomy.FACETS}
        code = body.space_code or p["space"]["code"]
        if p["space"].get("uncertain") and not (body.new_space_name or body.space_code):
            raise HTTPException(422, "client not identified - choose a space or enter the client/project name")
        wanted_new = p["space"].get("new") and (not body.space_code or body.space_code == p["space"]["code"])
        if wanted_new:
            # The proposed code was only reserved on paper. If someone created a space with that code in the
            # meantime, never file into it: reuse a space for the same client if one now exists, else take
            # the next free code. (Race found in review: two uploads proposing the same new P-code.)
            conn.execute("LOCK TABLE kb.spaces IN SHARE ROW EXCLUSIVE MODE")
            rows = [dict(zip(("code", "kind", "name", "client_ref", "status"), r)) for r in conn.execute(
                "SELECT code, kind, name, client_ref, status FROM kb.spaces").fetchall()]
            if any(r["code"] == code for r in rows):
                wanted_name = body.new_space_name or p["space"]["name"]
                again = match_space(p.get("organisation") or wanted_name, False, rows, fallback_name=wanted_name)
                code = again["code"]
        space = conn.execute("SELECT id, status FROM kb.spaces WHERE code=%s", (code,)).fetchone()
        if space is None:
            if code in taxonomy.SHARED_SPACES:
                raise HTTPException(500, "shared space missing")
            name = body.new_space_name or p["space"]["name"] or code
            org = p.get("organisation")
            space = conn.execute("INSERT INTO kb.spaces (code, kind, name, client_ref) VALUES (%s,'client',%s,%s) "
                                 "RETURNING id, status", (code, name[:120], org)).fetchone()
        if space[1] != "active":
            raise HTTPException(409, "target space is archived")
        space_id = str(space[0])
        # the final space may differ from the proposal (user edit): re-check identical files there only
        same = conn.execute("SELECT 1 FROM kb.document_versions v JOIN kb.documents d ON d.id=v.document_id "
                            "WHERE v.sha256=%s AND d.space_id IN (%s, (SELECT id FROM kb.spaces WHERE code=%s), "
                            "(SELECT id FROM kb.spaces WHERE code=%s))",
                            (item["sha256"], space_id, taxonomy.COMPANY, taxonomy.LIBRARY)).fetchone()
        if same:
            raise HTTPException(409, "identical file already in this space or a shared space")
        doc_id = conn.execute("SELECT gen_random_uuid()").fetchone()[0]
        final = f"{code}/{doc_id}/v1/{item['blob_path'].rsplit('/', 1)[-1]}"
        src = clients.blob_container().get_blob_client(item["blob_path"])
        clients.blob_container().get_blob_client(final).upload_blob(src.download_blob().readall(), overwrite=False,
                                                                    metadata={"sha256": item["sha256"], "space": code})
        conn.execute("INSERT INTO kb.documents (id, title, kind, project_ref, created_by, space_id) VALUES (%s,%s,%s,%s,%s,%s)",
                     (doc_id, title[:200], kind, code, staff.user_id, space_id))
        conn.execute("INSERT INTO kb.document_versions (document_id, version, blob_path, sha256, mime_type) "
                     "VALUES (%s,1,%s,%s,%s)", (doc_id, final, item["sha256"], item["mime_type"]))
        for facet, codes in facets.items():
            for c in codes:
                conn.execute("INSERT INTO kb.document_facets (document_id, facet, code, suggested_by, confirmed) "
                             "VALUES (%s,%s,%s,%s,true)", (doc_id, facet, c, f"{clients.setting('AI_CHAT_DEPLOYMENT')}@{PROMPT_VERSION}"))
        decision = {"title": title, "doc_kind": kind, "space_code": code, "facets": facets}
        conn.execute("UPDATE kb.intake_items SET status='processing', decision=%s::jsonb, document_id=%s, "
                     "confirmed_by=%s, confirmed_at=now() WHERE id=%s", (json.dumps(decision), doc_id, staff.user_id, item_id))
    src.delete_blob()
    background.add_task(_run, item_id, str(doc_id), staff.user_id, facets)
    return {"id": item_id, "status": "processing", "document_id": str(doc_id), "space_code": code}


def _save_progress(item_id: str, state: dict) -> None:
    with clients.pg_connect() as conn:
        conn.execute("UPDATE kb.intake_items SET result=%s::jsonb WHERE id=%s AND status='processing'",
                     (json.dumps({"progress": state}), item_id))
        conn.commit()


def progress_view(state: dict | None, now: float) -> dict | None:
    """Percent and ETA only from measured work: chunks extracted so far and how long they took.

    Before two chunks are done there is no rate to extrapolate from, so no ETA is given. The range is
    widened (0.8×–1.4×) because chunk lengths and model latency vary, plus a fixed allowance for saving.
    """
    if not state:
        return None
    view = {k: state[k] for k in ("stage", "pages", "chunks_total", "chunks_done", "units_found") if k in state}
    total, done = state.get("chunks_total") or 0, state.get("chunks_done") or 0
    if state.get("stage") == "extracting" and total:
        view["percent"] = round(100 * done / total)
        started = state.get("extract_started")
        if started is not None and 2 <= done < total:
            per_chunk = max(now - started, 0) / done
            remaining = (total - done) * per_chunk + 10
            view["eta_seconds"] = [round(remaining * 0.8), round(remaining * 1.4)]
    elif state.get("stage") == "saving":
        view["percent"] = 100
    return view


def _run(item_id: str, doc_id: str, user_id: str, facets: dict) -> None:
    try:
        report = process_document(doc_id, publish_by=user_id, facets=facets,
                                  progress=lambda state: _save_progress(item_id, state))
        status = "done"
    except Exception as exc:  # recorded for the UI; details stay in logs
        report, status = {"error": type(exc).__name__}, "failed"
    with clients.pg_connect() as conn:
        conn.execute("UPDATE kb.intake_items SET status=%s, result=%s::jsonb WHERE id=%s",
                     (status, json.dumps(report, default=str), item_id))
        conn.commit()


@router.get("/{item_id}")
def status(item_id: str, staff: Staff = Depends(require_staff)) -> dict:
    with clients.pg_connect() as conn:
        item = _load_item(conn, item_id, staff)
    result = item["result"] or {}
    processing = item["status"] == "processing"
    return {"id": item_id, "status": item["status"], "filename": item["filename"], "proposal": item["proposal"],
            "document_id": str(item["document_id"]) if item["document_id"] else None,
            "result": None if processing else item["result"],
            "progress": progress_view(result.get("progress"), time.time()) if processing else None}


@router.post("/{item_id}/discard")
def discard(item_id: str, staff: Staff = Depends(require_staff)) -> dict:
    with clients.pg_connect() as conn:
        item = _load_item(conn, item_id, staff)
        if item["status"] != "analyzed":
            raise HTTPException(409, f"already {item['status']}")
        conn.execute("UPDATE kb.intake_items SET status='discarded' WHERE id=%s", (item_id,))
        conn.commit()
    clients.blob_container().get_blob_client(item["blob_path"]).delete_blob(delete_snapshots="include")
    return {"id": item_id, "status": "discarded"}
