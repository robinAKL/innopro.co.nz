"""Offline tests for the knowledge-base document list, view and download. Postgres and Blob are faked.
Run: python tests/test_kb_documents.py"""
import base64
import datetime as dt
import json
import os
import sys
from pathlib import Path

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "api"))

from app import knowledge  # noqa: E402
from app.auth import Staff  # noqa: E402

ROBIN = Staff(user_id="oid-robin", name="Robin@innopro.co.nz", display_name="Robin", email="Robin@innopro.co.nz")
DOC_A = "11111111-1111-4111-8111-111111111111"   # in P-2026-001
DOC_B = "22222222-2222-4222-8222-222222222222"   # in P-2026-002
DOCS = {
    DOC_A: ("P-2026-001", "P-2026-001/" + DOC_A + "/v1/discovery-notes.pdf", "application/pdf"),
    DOC_B: ("P-2026-002", "P-2026-002/" + DOC_B + "/v1/Proposal-v2.docx",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    "33333333-3333-4333-8333-333333333333": ("P-2026-001", "P-2026-001/x/v1/notes.md", "text/markdown"),
}
SPACES = {"P-2026-001": "Care BC", "P-2026-002": "Harbour Dental"}
WHEN = dt.datetime(2026, 11, 5, 10, 0, tzinfo=dt.timezone.utc)


class FakeResult:
    def __init__(self, rows): self.rows = rows
    def fetchone(self): return self.rows[0] if self.rows else None
    def fetchall(self): return self.rows


class FakeConn:
    calls = []

    def __enter__(self): return self
    def __exit__(self, *a): return False

    def execute(self, sql, params=None):
        FakeConn.calls.append((sql, params))
        if "LATERAL" in sql:   # list_documents / list_all_documents
            return FakeResult([(doc, "Discovery notes", "meeting_notes", "parsed", WHEN, 9, path, mime, 1, 6, 2, 1,
                                space, SPACES[space], "client", "archived" if space == "P-2026-002" else "active")
                               for doc, (space, path, mime) in DOCS.items()
                               if params["space"] is None or space == params["space"]])
        if "v.blob_path, v.mime_type FROM" in sql:   # document_file lookup
            doc, space = params
            hit = DOCS.get(doc)
            return FakeResult([(hit[1], hit[2])] if hit and hit[0] == space else [])
        raise AssertionError("unexpected SQL: " + sql)


class FakeBlob:
    downloads = []

    def download_blob(self, path):
        FakeBlob.downloads.append(path)
        return type("D", (), {"readall": lambda self: b"%PDF-1.4 body of " + path.encode()})()


def _setup():
    knowledge.clients.pg_connect = lambda: FakeConn()
    knowledge.clients.blob_container = lambda: FakeBlob()
    FakeConn.calls, FakeBlob.downloads = [], []


def _status(fn, *a, **k):
    try:
        fn(*a, **k)
    except HTTPException as e:
        return e.status_code
    raise AssertionError("expected HTTPException")


def test_list_has_file_fields_and_only_the_requested_space():
    _setup()
    docs = knowledge.list_documents(space="P-2026-001", staff=ROBIN)
    assert {d["id"] for d in docs} == {DOC_A, "33333333-3333-4333-8333-333333333333"}
    pdf = next(d for d in docs if d["id"] == DOC_A)
    assert pdf["filename"] == "discovery-notes.pdf" and pdf["type"] == "PDF" and pdf["viewable"] is True
    assert pdf["status"] == "parsed" and pdf["uploaded_at"] == WHEN.isoformat()
    assert (pdf["chunks"], pdf["pages"], pdf["published"], pdf["candidate"], pdf["version"]) == (9, 6, 2, 1, 1)
    assert "blob_path" not in pdf and not any("blob.core.windows.net" in json.dumps(d) for d in docs)
    word = knowledge.list_documents(space="P-2026-002", staff=ROBIN)[0]
    assert word["type"] == "DOCX" and word["viewable"] is False
    assert pdf["space"] == "P-2026-001" and pdf["space_name"] == "Care BC"
    sql, params = FakeConn.calls[0]
    assert params == {"space": "P-2026-001"} and "s.code=%(space)s" in sql
    assert "searchable_spaces" not in sql   # no COMPANY/LIBRARY widening
    assert "ORDER BY v.uploaded_at DESC" in sql and "ORDER BY dv.version DESC LIMIT 1" in sql


def test_all_spaces_list_labels_each_row_and_its_files_open_only_through_that_space():
    _setup()
    docs = knowledge.list_all_documents(staff=ROBIN)
    assert FakeConn.calls[-1][1] == {"space": None}
    assert {d["id"]: d["space"] for d in docs} == {k: v[0] for k, v in DOCS.items()}
    b = next(d for d in docs if d["id"] == DOC_B)
    assert b["space_name"] == "Harbour Dental" and b["space_archived"] is True and "blob_path" not in b
    for d in docs:   # the row's own space opens it; any other space is 404
        assert knowledge.document_file(d["id"], space=d["space"], download=True, staff=ROBIN).status_code == 200
        other = "P-2026-002" if d["space"] == "P-2026-001" else "P-2026-001"
        assert _status(knowledge.document_file, d["id"], space=other, download=True, staff=ROBIN) == 404
    assert _status(knowledge.document_file, DOC_A, space="", download=True, staff=ROBIN) == 404


def test_view_pdf_inline_with_restrictive_headers():
    _setup()
    r = knowledge.document_file(DOC_A, space="P-2026-001", download=False, staff=ROBIN)
    assert r.media_type == "application/pdf" and r.body.startswith(b"%PDF")
    assert r.headers["content-disposition"] == 'inline; filename="discovery-notes.pdf"'
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["cache-control"] == "private, no-store"
    assert r.headers["content-security-policy"].startswith("default-src 'none'")
    assert FakeBlob.downloads == ["P-2026-001/" + DOC_A + "/v1/discovery-notes.pdf"]


def test_text_formats_are_shown_as_plain_text_never_html():
    _setup()
    r = knowledge.document_file("33333333-3333-4333-8333-333333333333", space="P-2026-001", download=False, staff=ROBIN)
    assert r.media_type.startswith("text/plain") and r.headers["content-disposition"].startswith("inline")
    assert "sandbox" in r.headers["content-security-policy"]


def test_download_is_an_attachment_with_the_original_type_and_name():
    _setup()
    r = knowledge.document_file(DOC_A, space="P-2026-001", download=True, staff=ROBIN)
    assert r.headers["content-disposition"] == 'attachment; filename="discovery-notes.pdf"'
    r = knowledge.document_file(DOC_B, space="P-2026-002", download=False, staff=ROBIN)   # Word never inline
    assert r.media_type.endswith("wordprocessingml.document")
    assert r.headers["content-disposition"] == 'attachment; filename="Proposal-v2.docx"'
    assert "sandbox" in r.headers["content-security-policy"] and r.headers["x-content-type-options"] == "nosniff"


def test_cross_space_unknown_and_malformed_ids_are_404_without_touching_blob():
    _setup()
    assert _status(knowledge.document_file, DOC_B, space="P-2026-001", download=True, staff=ROBIN) == 404
    assert _status(knowledge.document_file, DOC_A, space="COMPANY", download=False, staff=ROBIN) == 404
    assert _status(knowledge.document_file, "44444444-4444-4444-8444-444444444444", space="P-2026-001",
                   download=False, staff=ROBIN) == 404
    for bad in ("../P-2026-002", "not-a-uuid", ""):
        assert _status(knowledge.document_file, bad, space="P-2026-001", download=False, staff=ROBIN) == 404, bad
    assert FakeBlob.downloads == []
    sql = FakeConn.calls[0][0]
    assert "d.id=%s AND s.code=%s" in sql


def _principal(tenant, roles=("Staff",)):
    body = {"auth_typ": "aad", "claims": [
        {"typ": "http://schemas.microsoft.com/identity/claims/tenantid", "val": tenant},
        {"typ": "http://schemas.microsoft.com/identity/claims/objectidentifier", "val": "00000000-0000-0000-0000-0000000000aa"},
        {"typ": "preferred_username", "val": "staff@innopro.co.nz"}] + [{"typ": "roles", "val": r} for r in roles],
            "role_typ": "roles"}
    return base64.b64encode(json.dumps(body).encode()).decode()


def test_routes_require_staff():
    from fastapi.testclient import TestClient
    from app.main import app
    _setup()
    os.environ.pop("AUTH_MODE", None)
    c = TestClient(app)
    for path in ("/api/knowledge/documents?space=P-2026-001", "/api/knowledge/documents/all",
                 f"/api/knowledge/documents/{DOC_A}/file?space=P-2026-001",
                 f"/api/knowledge/documents/{DOC_A}/file?space=P-2026-001&download=1"):
        assert c.get(path).status_code == 401, path
    tenant = "bf5f2794-5955-495d-8355-7642cfd3b112"
    os.environ["AUTH_MODE"], os.environ["ALLOWED_TENANT_ID"] = "easyauth", tenant
    try:
        no_role = {"x-ms-client-principal": _principal(tenant, roles=()), "x-ms-client-principal-idp": "aad"}
        assert c.get(f"/api/knowledge/documents/{DOC_A}/file?space=P-2026-001", headers=no_role).status_code == 401
        assert c.get("/api/knowledge/documents/all", headers=no_role).status_code == 401
        good = {"x-ms-client-principal": _principal(tenant), "x-ms-client-principal-idp": "aad"}
        r = c.get(f"/api/knowledge/documents/{DOC_A}/file?space=P-2026-001&download=1", headers=good)
        assert r.status_code == 200 and r.headers["content-disposition"].startswith("attachment")
        assert sorted(d["space"] for d in c.get("/api/knowledge/documents/all", headers=good).json()) == \
            ["P-2026-001", "P-2026-001", "P-2026-002"]
        assert c.get(f"/api/knowledge/documents/{DOC_B}/file?space=P-2026-001", headers=good).status_code == 404
    finally:
        os.environ.pop("AUTH_MODE", None)
    assert FakeBlob.downloads == ["P-2026-001/" + DOC_A + "/v1/discovery-notes.pdf"]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
