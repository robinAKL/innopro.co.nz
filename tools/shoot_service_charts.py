"""Close-up screenshots of the two illustrative Services charts (Revenue Growth, Cost Reduction).

Usage: python -m http.server 8791 -d web   then   python tools/shoot_service_charts.py http://127.0.0.1:8791
       -> docs/preview/site-crop-chart-<growth|cost>-<size>.png
"""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parents[1] / "docs" / "preview"
SIZES = [("desktop-1440", (1440, 900), False), ("mobile-375", (375, 812), True), ("mobile-320", (320, 700), True)]


def main(base: str) -> int:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge")
        for size_name, (w, h), mobile in SIZES:
            ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2,
                                      is_mobile=mobile, has_touch=mobile, reduced_motion="reduce")
            page = ctx.new_page()
            page.goto(f"{base}/services.html", wait_until="networkidle")
            page.evaluate("document.fonts.ready")
            for row in ("growth", "cost"):
                fig = page.locator(f"#{row} figure.chart")
                fig.scroll_into_view_if_needed()
                page.wait_for_timeout(200)
                fig.screenshot(path=str(OUT / f"site-crop-chart-{row}-{size_name}.png"))
            ctx.close()
        browser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8791"))
