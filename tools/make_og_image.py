"""Render the 1200x630 social preview image (og:image) from the brand mark and tokens with Playwright (Edge).

Usage: python tools/make_og_image.py  -> web/assets/brand/og-image.png
"""
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BRAND = ROOT / "web" / "assets" / "brand"
OUT = BRAND / "og-image.png"

HTML = f"""<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400..700&display=swap">
<link rel="stylesheet" href="{(BRAND / 'tokens.css').as_uri()}">
<style>
  html, body {{ margin: 0; width: 1200px; height: 630px; }}
  body {{ position: relative; overflow: hidden; display: grid; grid-template-columns: 1fr 300px; align-items: center;
         gap: 64px; padding: 0 96px; box-sizing: border-box; font-family: var(--font-sans); color: var(--color-text);
         background: radial-gradient(60% 80% at 82% 50%, rgba(194,155,85,.18), transparent 70%), var(--color-bg); }}
  .eyebrow {{ font-size: 20px; font-weight: 600; letter-spacing: var(--tracking-eyebrow); text-transform: uppercase;
             color: var(--color-accent); }}
  .word {{ margin: 22px 0 18px; font-size: 104px; font-weight: 700; letter-spacing: var(--tracking-wordmark); line-height: 1;
          background: var(--gold-gradient); -webkit-background-clip: text; background-clip: text; color: transparent; }}
  .tag {{ font-size: 40px; font-weight: 500; line-height: 1.2; }}
  .url {{ margin-top: 40px; font-size: 22px; color: var(--color-text-subtle); }}
  img {{ width: 300px; filter: drop-shadow(0 30px 60px rgba(194,155,85,.25)); }}
  .rule {{ position: absolute; left: 96px; right: 96px; bottom: 56px; height: 1px; background: var(--color-border); }}
</style></head><body>
  <div><div class="eyebrow">Business &amp; Technology Consulting</div><div class="word">INNOPRO</div>
       <div class="tag">Turning Ideas into Business Value.</div><div class="url">innopro.co.nz</div></div>
  <img src="{(BRAND / 'innopro-mark.svg').as_uri()}" alt="">
  <div class="rule"></div>
</body></html>"""


def main() -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge")
        page = browser.new_page(viewport={"width": 1200, "height": 630})
        # about:blank can't load file:// assets, so render from a file next to them.
        src = BRAND / "_og-image.html"
        src.write_text(HTML, encoding="utf-8")
        try:
            page.goto(src.as_uri(), wait_until="networkidle")
            page.evaluate("document.fonts.ready")
            page.screenshot(path=str(OUT))
        finally:
            src.unlink()
        browser.close()
    print(OUT, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
