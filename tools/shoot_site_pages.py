"""Screenshot the four public pages at desktop and phone widths with Playwright (Edge) and report horizontal overflow.

Uses the same box-based overflow check as shoot_admin_pages.py (see its docstring for why not `msedge --screenshot`).
Also reports text inside the T-01 diagrams and T-11 charts rendered below 12px, and whether the diagrams' boxes overflow their figure.

Usage: python -m http.server 8791 -d web   then   python tools/shoot_site_pages.py http://127.0.0.1:8791
       -> docs/preview/site-<page>-<size>.png
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from shoot_admin_pages import OVERFLOW_JS  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "preview"
PAGES = ["index", "services", "about", "contact"]
SIZES = [("desktop-1440", (1440, 900), False), ("tablet-900", (900, 1000), False),
         ("mobile-375", (375, 812), True), ("mobile-320", (320, 700), True)]

DIAGRAM_JS = """() => {
  const out = [];
  for (const fig of document.querySelectorAll('.flow-compare, .pipeline, .steps--gated, .chart, .agent-map')) {
    const fr = fig.getBoundingClientRect();
    const small = [...fig.querySelectorAll('li, p, span, h3, figcaption')]
      .filter((e) => e.textContent.trim() && parseFloat(getComputedStyle(e).fontSize) < 12).length;
    const spill = [...fig.querySelectorAll('*:not(.visually-hidden)')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && (r.right > fr.right + 0.5 || r.left < fr.left - 0.5 || e.scrollWidth > e.clientWidth + 1);
    }).map((e) => e.tagName.toLowerCase() + '.' + (e.className || '') + ' "' + e.textContent.trim().slice(0, 24) + '"');
    out.push({diagram: fig.classList[0], width: Math.round(fr.width), textUnder12px: small, spill: spill.slice(0, 6)});
  }
  return out;
}"""


def main(base: str) -> int:
    results, ok = {}, True
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge")
        for size_name, (w, h), mobile in SIZES:
            ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if mobile else 1,
                                      is_mobile=mobile, has_touch=mobile, reduced_motion="reduce")
            page = ctx.new_page()
            for name in PAGES:
                page.goto(f"{base}/{name}.html", wait_until="networkidle")
                page.evaluate("document.fonts.ready")
                page.wait_for_timeout(300)
                page.screenshot(path=str(OUT / f"site-{name}-{size_name}.png"), full_page=True)
                # Hero lines and watermarks are aria-hidden art that bleeds past the edge on purpose inside
                # overflow:hidden sections; they're absolutely positioned, so hiding them doesn't move content.
                page.evaluate("document.querySelectorAll('.hero-lines, .watermark').forEach((e) => e.setAttribute('hidden', ''))")
                overflow = page.evaluate(OVERFLOW_JS)
                diagrams = page.evaluate(DIAGRAM_JS)
                ok = ok and not overflow["count"] and all(not d["spill"] and not d["textUnder12px"] for d in diagrams)
                results[f"{name}-{size_name}"] = {"overflow": overflow["count"], "detail": overflow["overflowing"]
                                                  + overflow["clippedByParent"], "diagrams": diagrams}
            ctx.close()
        browser.close()
    print(json.dumps(results, indent=1, ensure_ascii=False))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8791"))
