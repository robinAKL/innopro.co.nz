"""Screenshot /admin knowledge screen at real device widths with Playwright (Edge channel).

Live mode is simulated by intercepting /api/* in the browser (page.route) with generated sample data at
realistic volume (64 units in one project, a dozen client projects), so no production data is read or
written. Also reports element-level horizontal overflow, which a scrollWidth check cannot see when body
uses overflow-x: clip.

Usage: python tools/shoot_admin.py http://127.0.0.1:8765  → docs/preview/admin-knowledge-*.png
"""
import json
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "preview"
TYPES = ["fact"] * 6 + ["rule", "rule", "decision", "constraint", "risk", "open_question", "assumption", "insight"]
STATEMENTS = [
    "Quotes above NZD 50,000 need operations manager approval before they are sent.",
    "The service desk logs every work order in Urbanise and emails the property manager on completion.",
    "Should subcontractor labour rates be included in automated quotes?",
    "Invoices are matched to purchase orders by hand at month end, which takes two people three days.",
    "方案以“事项”为中心，串联邮件、规则、AI 与 Urbanise。",
    "Kiwi Knowledge 提供商业数据与 AI 应用相关的培训、咨询与项目交付。",
]
UNITS = [{"id": f"u{i:02d}", "type": TYPES[i % len(TYPES)], "statement": STATEMENTS[i % len(STATEMENTS)] + ("" if i < 6 else f" (item {i})"),
          "confidence": 0.95 if i % 9 else 0.7, "status": "candidate" if i in (5, 17) else "published",
          "space": "P-2026-001", "created_at": "2026-11-05T10:00:00Z", "locator": f"slide {i % 23 + 1}", "citations": 1}
         for i in range(64)]
UNITS += [{"id": "c1", "type": "rule", "statement": "INNOPRO expense claims over NZD 1,000 need a tax invoice naming INNOPRO.",
           "confidence": 0.9, "status": "published", "space": "COMPANY", "created_at": "2026-11-04T10:00:00Z", "locator": "p1", "citations": 1}]
CLIENTS = ["Care BC", "Example Builders", "Harbour Freight", "Kauri Health", "Southern Dairy", "Tui Logistics",
           "Matai Legal", "Rimu Retail", "Kahu Energy", "Pounamu Foods", "Waka Transport", "Koru Finance"]
SPACES = ([{"code": "COMPANY", "kind": "company", "name": "INNOPRO company", "status": "active", "published": 1, "candidate": 0},
           {"code": "LIBRARY", "kind": "library", "name": "Method library", "status": "active", "published": 0, "candidate": 0}] +
          [{"code": f"P-2026-{i + 1:03d}", "kind": "client", "name": n, "status": "active",
            "published": 62 if i == 0 else 3 * i, "candidate": 2 if i == 0 else i % 3} for i, n in enumerate(CLIENTS)])
DOC = {"id": "d1", "title": "Care BC AI 工作流解决方案（讨论稿）", "space": "P-2026-001", "units": 64}
CARD = {"id": "x", "filename": "proposal.pptx", "proposal": {
    "title": "AI solution proposal for quote automation", "doc_kind": "proposal",
    "summary": "Proposal for automating quote preparation, approvals and CSV export to accounting.",
    "organisation": "Example Builders", "space": {"code": "P-2026-002", "name": "Example Builders", "new": False, "uncertain": False},
    "facets": {"industry": ["construction"], "process": ["quote_to_order", "document_processing"], "topic": ["ai_automation"]},
    "duplicate": {"kind": "none"}}}
PROGRESS = {"id": "x", "status": "processing", "progress": {"stage": "extracting", "pages": 23, "chunks_total": 23,
            "chunks_done": 12, "units_found": 31, "percent": 52, "eta_seconds": [58, 102]}}

OVERFLOW_JS = """() => {
  const vw = document.documentElement.clientWidth;
  const bad = [...document.querySelectorAll('body *')].filter(e => {
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width > 0 && cs.visibility !== 'hidden' && r.right > vw + 0.5 && !e.closest('.table-wrap, .kb-tabs');
  }).map(e => (e.id ? '#' + e.id : '') + '.' + String(e.className).split(' ')[0] + ' right=' + Math.round(e.getBoundingClientRect().right));
  return {viewport: vw, overflowing: bad.slice(0, 10), count: bad.length};
}"""


def browse(qs):
    one = lambda k, d="": qs.get(k, [d])[0]  # noqa: E731
    space, status, typ, q = one("space"), one("status", "all"), one("type"), one("q").lower()
    scope = {space, "COMPANY"} | ({"LIBRARY"} if one("include_library", "true") == "true" else set())
    base = [u for u in UNITS if u["space"] in scope and (not q or q in u["statement"].lower())]
    counts = {}
    for u in base:
        counts[(u["type"], u["status"])] = counts.get((u["type"], u["status"]), 0) + 1
    typed = [u for u in base if (status == "all" or u["status"] == status) and (not typ or u["type"] == typ)]
    offset, limit = int(one("offset", "0")), int(one("limit", "25"))
    return {"total": len(typed), "offset": offset, "limit": limit, "items": typed[offset:offset + limit],
            "counts": [{"type": t, "status": s, "n": n} for (t, s), n in counts.items()],
            "documents": [DOC] if space == "P-2026-001" else []}


def detail(unit_id):
    u = next(x for x in UNITS if x["id"] == unit_id)
    return dict(u, space_name="Care BC", reviewed=u["status"] == "published", extracted_by="gpt-5-mini@kx-v1", language="zh",
                citations=[{"locator": u["locator"], "quote": "以“事项”为中心，串联邮件、规则、AI 与 Urbanise 页面自动化。",
                            "document_id": "d1", "document": DOC["title"]}],
                facets=[{"facet": "industry", "code": "property_management", "label": "Property management"},
                        {"facet": "topic", "code": "ai_automation", "label": "AI & automation"}],
                history=[{"action": "publish" if u["status"] == "published" else "create", "at": "2026-11-05T10:01:00Z",
                          "note": "confirmed at intake; quotes verified; confidence 0.95 >= 0.8"}])


def api(route):
    url = urlparse(route.request.url)
    def ok(body):
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    if url.path == "/api/me":
        return ok({"name": "preview", "signed_in": True})
    if url.path == "/api/spaces":
        return ok(SPACES)
    if url.path == "/api/knowledge/browse":
        return ok(browse(parse_qs(url.query)))
    if url.path.startswith("/api/knowledge/units/"):
        return ok(detail(url.path.rsplit("/", 1)[-1]))
    if url.path == "/api/knowledge/documents":
        return ok([{"id": "d1", "title": DOC["title"], "kind": "proposal", "status": "parsed",
                    "uploaded_at": "2026-11-05T10:00:00Z", "chunks": 23}])
    if url.path == "/api/intake/x":
        return ok(PROGRESS)
    return route.fulfill(status=404, body="{}")


SHOTS = [  # name, viewport, mobile, open detail
    ("desktop-1600", (1600, 1000), False, True),
    ("laptop-1366", (1366, 900), False, True),
    ("mobile-375", (375, 812), True, False),
    ("mobile-375-detail", (375, 812), True, True),
]


def main(base: str) -> int:
    results = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge")
        for mode in ("sample", "live"):
            for name, size, mobile, open_detail in SHOTS:
                ctx = browser.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=2 if mobile else 1,
                                          is_mobile=mobile, has_touch=mobile)
                page = ctx.new_page()
                if mode == "live":
                    page.route("**/api/**", api)
                page.goto(f"{base}/admin/#/knowledge")
                page.wait_for_selector('#kb-browser[data-state="ready"]')
                if mode == "live":
                    page.evaluate("""(card) => {
                        document.querySelector('#kb-cards').insertAdjacentHTML('beforeend', kbCard(card));
                        const c = document.querySelector('[data-intake="x"]');
                        c.querySelectorAll('[data-act]').forEach((b) => { b.disabled = true; });
                        kbWatch(c, 'x'); }""", CARD)
                    page.wait_for_timeout(400)
                if open_detail:
                    page.click(".kb-row >> nth=1")
                    page.wait_for_selector(".kb-detail-statement")
                page.wait_for_timeout(300)
                results[f"{mode}-{name}"] = page.evaluate(OVERFLOW_JS)
                if open_detail and size[0] <= 1440:
                    page.screenshot(path=str(OUT / f"admin-knowledge-{mode}-{name}.png"))
                else:
                    page.locator("#screen-knowledge").screenshot(path=str(OUT / f"admin-knowledge-{mode}-{name}.png"))
                ctx.close()
        browser.close()
    print(json.dumps(results, indent=1))
    return 0 if all(not r["count"] for r in results.values()) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765"))
