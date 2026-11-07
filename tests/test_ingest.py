"""Offline tests for the ingestion pipeline: extractors, chunker, kx post-validation and auth fail-closed.
Run: python tests/test_ingest.py   (no Azure access needed)"""
import io
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "api"))

from app import extract, kx  # noqa: E402

SCOPE = {"space_code": "P-2026-001", "client_ref": "Client X", "visibility": "internal"}
CHUNK = ("Quotes are prepared in a shared spreadsheet. Orders over 50 units need manager approval before "
         "they are sent. The ERP has no public API, so prices are re-keyed by hand.")


def _pdf_bytes(lines):
    """Minimal one-page PDF with a text stream (enough for pypdf extraction)."""
    text = " ".join(f"({l}) Tj T*" for l in lines)
    stream = f"BT /F1 12 Tf 14 TL 72 720 Td {text} ET".encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
            b"/Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offsets = io.BytesIO(), []
    out.write(b"%PDF-1.4\n")
    for i, o in enumerate(objs, 1):
        offsets.append(out.tell())
        out.write(b"%d 0 obj\n" % i + o + b"\nendobj\n")
    xref = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1))
    for off in offsets:
        out.write(b"%010d 00000 n \n" % off)
    out.write(b"trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objs) + 1, xref))
    return out.getvalue()


def test_rejects_unsupported_types():
    for name in ("run.exe", "macro.docm", "noext"):
        try:
            extract.extension(name)
            raise AssertionError(name)
        except extract.UnsupportedFile:
            pass


def test_pdf_pages_keep_locators():
    segs = extract.extract_segments("a.pdf", _pdf_bytes(["Approval rule one", "Second line"]))
    assert segs[0].locator == "p1" and "Approval rule one" in segs[0].text


def test_pptx_slides_and_notes():
    from pptx import Presentation
    from pptx.util import Inches
    prs = Presentation()
    for title, note in [("Discovery", "Ask about ERP access"), ("Pricing rules", "")]:
        s = prs.slides.add_slide(prs.slide_layouts[5])
        s.shapes.title.text = title
        tb = s.shapes.add_textbox(Inches(1), Inches(2), Inches(6), Inches(1))
        tb.text_frame.text = f"{title} body text"
        if note:
            s.notes_slide.notes_text_frame.text = note
    buf = io.BytesIO(); prs.save(buf)
    segs = extract.extract_segments("deck.pptx", buf.getvalue())
    assert [s.locator for s in segs] == ["slide 1", "slide 2"]
    assert "Notes: Ask about ERP access" in segs[0].text


def test_docx_headings_become_locators():
    import docx
    d = docx.Document()
    d.add_heading("Scope", level=1); d.add_paragraph("Phase one covers quoting.")
    d.add_heading("Risks", level=1); d.add_paragraph("Data quality is unknown.")
    buf = io.BytesIO(); d.save(buf)
    segs = extract.extract_segments("brief.docx", buf.getvalue())
    assert segs[0].locator.startswith("§ Scope") and segs[1].locator.startswith("§ Risks")


def test_text_and_csv_locators():
    assert extract.extract_segments("n.md", b"line1\nline2")[0].locator == "L1-L2"
    rows = "\n".join(f"{i},x" for i in range(85)).encode()
    assert [s.locator for s in extract.extract_segments("t.csv", rows)] == ["rows 1-40", "rows 41-80", "rows 81-85"]


def test_chunker_packs_and_splits_with_overlap():
    segs = [extract.Segment(f"p{i}", "word " * 60) for i in range(1, 6)]           # 300 chars each
    chunks = extract.chunk_segments(segs, target=700, overlap=50)
    assert chunks[0].locator == "p1 – p2" and all(len(c.content) <= 700 for c in chunks)
    long = extract.chunk_segments([extract.Segment("p9", "Sentence. " * 400)], target=500, overlap=100)
    assert len(long) > 5 and all(c.locator == "p9" for c in long)
    assert long[0].content[-50:].strip() in long[1].content                           # overlap kept


def _validate(units):
    return kx.validate_units(json.dumps({"units": units}), document_id="doc-1", version=1,
                             chunk_id="11111111-1111-1111-1111-111111111111", locator="p1", content=CHUNK,
                             scope=SCOPE, model="gpt-5-mini")


def test_kx_keeps_valid_rule_with_verbatim_quote():
    r = _validate([{"type": "rule", "statement": "Orders over 50 units need manager approval before sending.",
                    "confidence": 0.9, "attributes": {"when": "order over 50 units", "then": "manager approves",
                                                      "kind": "approval", "status": "published", "origin": "manual"},
                    "quotes": ["Orders over 50 units need manager approval before they are sent."],
                    "entities": [{"entity_type": "role", "name": "manager"}, {"entity_type": "Bogus", "name": "x"}]}])
    assert len(r.kept) == 1 and r.dropped == {}
    u = r.kept[0]
    assert u.status == "candidate" and u.origin == "extracted" and u.scope.space_code == "P-2026-001"
    assert u.citations[0].locator == "p1" and [e.entity_type for e in u.entities] == ["role"]


def test_kx_drops_paraphrased_quote_invented_number_and_synthesis_types():
    r = _validate([
        {"type": "fact", "statement": "Quotes live in a spreadsheet.", "confidence": 0.9,
         "attributes": {"subject": "quotes", "predicate": "kept in", "object": "spreadsheet"},
         "quotes": ["Quotes are kept in Excel."]},                                        # not verbatim
        {"type": "rule", "statement": "Orders over 80 units need approval.", "confidence": 0.9,
         "attributes": {"when": "a", "then": "b"}, "quotes": ["Orders over 50 units need manager approval"]},
        {"type": "pattern", "statement": "AI labels, code computes.", "confidence": 0.9, "attributes": {},
         "quotes": ["The ERP has no public API"]},
        {"type": "constraint", "statement": "The ERP has no public API.", "confidence": 0.3,
         "attributes": {"condition": "no API", "consequence": "re-keying"}, "quotes": ["The ERP has no public API"]},
    ])
    assert r.kept == []
    assert r.dropped == {"quote_not_verbatim": 1, "number_not_in_quote": 1, "type_not_allowed": 1,
                         "low_confidence": 1}


def test_kx_accepts_decorated_but_verbatim_quote():
    r = _validate([{"type": "constraint", "statement": "The ERP has no public API, so prices are re-keyed by hand.",
                    "confidence": 0.9, "attributes": {"condition": "ERP has no public API", "consequence": "re-keying"},
                    "quotes": ['"The ERP has no public API, so prices are re-keyed by hand." (p1)']}])
    assert len(r.kept) == 1 and r.kept[0].citations[0].quote.startswith("The ERP has no public API")


def test_kx_survives_garbage():
    assert kx.validate_units("not json", document_id="d", version=1, chunk_id="c", locator="p1", content=CHUNK,
                             scope=SCOPE, model="m").dropped == {"invalid_json": 1}


def _principal(tid, oid="00000000-0000-0000-0000-0000000000aa", roles=("Staff",)):
    import base64
    body = {"auth_typ": "aad", "claims": [
        {"typ": "http://schemas.microsoft.com/identity/claims/tenantid", "val": tid},
        {"typ": "http://schemas.microsoft.com/identity/claims/objectidentifier", "val": oid},
        {"typ": "preferred_username", "val": "staff@innopro.co.nz"}] + [{"typ": "roles", "val": r} for r in roles],
            "role_typ": "roles"}
    return base64.b64encode(json.dumps(body).encode()).decode()


def test_auth_fails_closed_and_site_is_served():
    import os
    from fastapi.testclient import TestClient
    from app.main import app
    TENANT = "bf5f2794-5955-495d-8355-7642cfd3b112"
    c = TestClient(app)
    os.environ.pop("AUTH_MODE", None); os.environ["ALLOWED_TENANT_ID"] = TENANT
    good = {"x-ms-client-principal": _principal(TENANT), "x-ms-client-principal-idp": "aad"}
    # public website
    assert c.get("/health").status_code == 200
    for page in ("/", "/services.html", "/about.html", "/contact.html", "/admin.js", "/assets/css/site.css"):
        assert c.get(page).status_code == 200, page
    assert c.get("/staticwebapp.config.json").status_code == 404
    # no AUTH_MODE: even a well-formed principal is ignored
    for path in ("/api/me", "/api/spaces", "/api/knowledge/units?space=COMPANY"):
        assert c.get(path, headers=good).status_code == 401
    r = c.get("/admin/", headers=good, follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"].startswith("/.auth/login/aad")
    # easyauth mode: wrong tenant / missing idp / garbage → still rejected
    os.environ["AUTH_MODE"] = "easyauth"
    try:
        assert c.get("/api/me", headers={"x-ms-client-principal": _principal("other-tenant"),
                                         "x-ms-client-principal-idp": "aad"}).status_code == 401
        assert c.get("/api/me", headers={"x-ms-client-principal": _principal(TENANT)}).status_code == 401
        no_role = {"x-ms-client-principal": _principal(TENANT, roles=()), "x-ms-client-principal-idp": "aad"}
        assert c.get("/api/me", headers=no_role).status_code == 401                       # signed in, not assigned
        assert c.get("/admin/", headers=no_role, follow_redirects=False).status_code == 302
        assert c.get("/api/me", headers={"x-ms-client-principal": "!!", "x-ms-client-principal-idp": "aad"}).status_code == 401
        assert c.get("/admin/", follow_redirects=False).status_code == 302
        # correct tenant through Easy Auth → allowed
        assert c.get("/api/me", headers=good).json()["signed_in"] is True
        r = c.get("/admin/", headers=good)
        assert r.status_code == 200 and "Knowledge base" in r.text and r.headers["cache-control"] == "no-store"
    finally:
        os.environ.pop("AUTH_MODE", None)
    assert c.post("/api/knowledge/documents", data={"space_code": "COMPANY"},
                  files={"file": ("a.txt", b"hello world")}).status_code == 401

def test_intake_classification_is_sanitised():
    from app import intake
    c = intake.clean_classification({"title": "Care BC AI 方案", "doc_kind": "pitch", "organisation": "  Care BC Ltd ",
                                     "industry": ["health_aged_care", "spaceflight"], "process": ["customer_service"],
                                     "topic": ["ai_automation", "x", "governance", "data_quality"],
                                     "language": "zh", "is_internal": True}, "deck.pptx")
    assert c["doc_kind"] == "other" and c["organisation"] == "Care BC Ltd" and c["is_internal"] is False
    assert c["facets"]["industry"] == ["health_aged_care"] and len(c["facets"]["topic"]) == 2
    internal = intake.clean_classification({"is_internal": True, "organisation": None}, "pricing.docx")
    assert internal["is_internal"] is True and internal["title"] == "pricing"
    unknown = intake.clean_classification({"is_internal": False, "organisation": None, "title": "AI 方案"}, "deck.pptx")
    assert unknown["is_internal"] is False                                   # unknown client is NOT internal


def test_intake_innopro_governance_goes_to_company():
    from app import intake
    spaces = [{"code": "COMPANY", "kind": "company", "name": "INNOPRO company", "client_ref": None, "status": "active"},
              {"code": "P-2026-002", "kind": "client", "name": "VCG GROUP LIMITED", "client_ref": "VCG GROUP LIMITED",
               "status": "archived"}]
    for org in ("VCG GROUP LIMITED", "KIWI KNOWLEDGE LIMITED"):
        c = intake.clean_classification({"title": f"Shareholder consent - {org}", "doc_kind": "contract",
                                         "is_internal": False, "about_innopro": True, "organisation": org}, "c.pdf")
        assert c["is_internal"] is True
        assert intake.match_space(c["organisation"], c["is_internal"], spaces)["code"] == "COMPANY"
    client = intake.clean_classification({"doc_kind": "contract", "is_internal": False, "about_innopro": False,
                                          "organisation": "Harbour Builders"}, "msa.pdf")
    assert client["is_internal"] is False
    assert intake.match_space(client["organisation"], False, spaces)["code"] != "COMPANY"
    pitch = intake.clean_classification({"doc_kind": "proposal", "is_internal": True, "about_innopro": True,
                                         "organisation": "Care BC Ltd"}, "deck.pptx")
    assert pitch["is_internal"] is False                                     # a client proposal never goes to COMPANY
    # the model missed it, but the statutory form names INNOPRO as the proposed company
    form = ("Consent of shareholder of proposed company\nSection 12(1) Companies Act 1993\nName of proposed company\n"
            "Shareholder's full legal name\nKIWI KNOWLEDGE LIMITED\n60\nINNOPRO BUSINESS SOLUTIONS LIMITED")
    missed = {"doc_kind": "contract", "is_internal": False, "about_innopro": False, "organisation": "KIWI KNOWLEDGE LIMITED"}
    assert intake.clean_classification(missed, "consent.pdf", form)["is_internal"] is True
    assert intake.clean_classification({**missed, "organisation": "INNOPRO BUSINESS SOLUTIONS LIMITED"},
                                       "consent.pdf")["is_internal"] is True
    sow = "Statement of work between INNOPRO and Harbour Builders for a quoting workflow."
    assert intake.clean_classification({"doc_kind": "contract", "is_internal": False, "organisation": "Harbour Builders"},
                                       "sow.pdf", sow)["is_internal"] is False


def test_intake_space_matching_and_codes():
    from app import intake
    spaces = [{"code": "COMPANY", "kind": "company", "name": "INNOPRO company", "client_ref": None, "status": "active"},
              {"code": "P-2026-001", "kind": "client", "name": "Care BC", "client_ref": "Care BC Ltd", "status": "active"},
              {"code": "P-2026-007", "kind": "client", "name": "Old client", "client_ref": None, "status": "archived"}]
    assert intake.match_space("Care BC Limited", False, spaces)["code"] == "P-2026-001"
    assert intake.match_space(None, True, spaces)["code"] == "COMPANY"
    unsure = intake.match_space(None, False, spaces, fallback_name="AI 方案")
    assert unsure["code"] != "COMPANY" and unsure["uncertain"] and unsure["new"]   # never defaults to COMPANY
    new = intake.match_space("Harbour Builders", False, spaces)
    assert new["new"] and new["code"] == "P-2026-008" and new["name"] == "Harbour Builders"
    assert intake.match_space("Old client", False, spaces)["new"] is True          # archived spaces are not reused
    assert intake.next_space_code(["P-2025-004"], 2026) == "P-2026-001"


def test_kx_drops_contact_details_but_keeps_dates():
    chunk = "The coordinator can be reached at ops@example.co.nz. Kickoff is on 2026-11-05 and review is weekly."
    def v(statement, quote):
        return kx.validate_units(json.dumps({"units": [{"type": "fact", "statement": statement, "confidence": 0.9,
            "attributes": {"subject": "s", "predicate": "p", "object": "o"}, "quotes": [quote]}]}),
            document_id="d", version=1, chunk_id="11111111-1111-1111-1111-111111111111", locator="p1",
            content=chunk, scope=SCOPE, model="m")
    assert v("Contact the coordinator at ops@example.co.nz.", "reached at ops@example.co.nz").dropped == {"contact_details": 1}
    assert len(v("Kickoff is on 2026-11-05.", "Kickoff is on 2026-11-05").kept) == 1

def test_duplicate_scope_never_includes_other_clients():
    from app import intake
    spaces = [{"code": "COMPANY", "status": "active"}, {"code": "LIBRARY", "status": "active"},
              {"code": "P-2026-001", "status": "active"}, {"code": "P-2026-002", "status": "active"},
              {"code": "P-2026-003", "status": "archived"}]
    assert intake.visible_space_codes("P-2026-002", spaces) == ["COMPANY", "LIBRARY", "P-2026-002"]
    assert intake.visible_space_codes("P-2026-009", spaces) == ["COMPANY", "LIBRARY"]      # new space: shared only
    assert "P-2026-001" not in intake.visible_space_codes("COMPANY", spaces)

if __name__ == "__main__":
    n = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); n += 1
            print("PASS", name)
    print(f"{n} tests passed")
