"""Screenshot all four /admin screens (sample mode, no /api) at desktop and phone widths with Playwright (Edge).

Reports every visible element whose box extends past the viewport's right edge. body uses overflow-x: clip,
so scrollWidth stays at the viewport width even when controls are cut off; this check measures boxes instead.
Use Playwright viewports, not `msedge --headless --screenshot --window-size=375,...`: desktop Edge windows have a
minimum width of about 500px, so the CLI lays the page out wider than 375 and crops the right side.

Usage: python tools/shoot_admin_pages.py http://127.0.0.1:8790  -> docs/preview/admin-<screen>-<size>.png
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "preview"
SCREENS = ["overview", "mail", "knowledge", "expenses"]
SIZES = [("desktop-1440", (1440, 900), False), ("mobile-375", (375, 812), True),
         ("window-375", (375, 812), False), ("mobile-320", (320, 700), True), ("window-500", (500, 900), False)]

OVERFLOW_JS = """() => {
  const vw = document.documentElement.clientWidth;
  const inScroller = (e) => {
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if ((ox === 'auto' || ox === 'scroll') && p.getBoundingClientRect().right <= vw + 0.5) return true;
    }
    return false;
  };
  const bad = [...document.querySelectorAll('body *')].filter((e) => {
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && r.right > vw + 0.5 && !inScroller(e)
      && !e.closest('[hidden], dialog:not([open]), .kb-detail');
  });
  const clipped = [...document.querySelectorAll('body *')].filter((e) => {
    const r = e.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0) || e.closest('[hidden], dialog:not([open]), .kb-detail')) return false;
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'hidden' || ox === 'clip') return r.right > p.getBoundingClientRect().right + 0.5;
      if (ox === 'auto' || ox === 'scroll') return false;
    }
    return false;
  });
  const leaves = (list) => list.filter((e) => !list.some((o) => o !== e && e.contains(o)));
  const label = (e) => (e.id ? '#' + e.id : e.tagName.toLowerCase()) + (e.classList[0] ? '.' + e.classList[0] : '')
    + ' right=' + Math.round(e.getBoundingClientRect().right);
  return {viewport: vw, count: bad.length + clipped.length,
          overflowing: leaves(bad).slice(0, 12).map(label), clippedByParent: leaves(clipped).slice(0, 12).map(label)};
}"""


def main(base: str) -> int:
    results = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge")
        for size_name, (w, h), mobile in SIZES:
            ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if mobile else 1,
                                      is_mobile=mobile, has_touch=mobile)
            page = ctx.new_page()
            for screen in SCREENS:
                page.goto(f"{base}/admin/#/{screen}")
                page.wait_for_selector(f"#screen-{screen}:not([hidden])")
                page.wait_for_timeout(500)
                results[f"{screen}-{size_name}"] = page.evaluate(OVERFLOW_JS)
                page.screenshot(path=str(OUT / f"admin-{screen}-{size_name}.png"), full_page=w < 800)
            ctx.close()
        browser.close()
    print(json.dumps(results, indent=1, ensure_ascii=False))
    return 0 if all(not r["count"] for r in results.values()) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8790"))
