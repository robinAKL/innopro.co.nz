# INNOPRO Design System

Source of truth: `web/assets/brand/tokens.css`. The website (`web/*.html`) imports it through `assets/css/site.css`. The workspace imports it through `web/tokens.css`, a thin alias layer that maps the variable names in `admin.css` and `base.css` onto the brand tokens and holds no colours of its own. Components use semantic tokens (`--color-*`), never raw hex.

## Direction
- **Brand reference:** the INNOPRO business card: matte black, brushed gold, a champagne-gold back, the hexagon "S" mark built from five parallelograms, and diagonal gold line work.
- **Validated with** [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill):
  - Landing pattern: *Trust & Authority + Conversion* (Hero → Solutions → Approach → Proof/Why → CTA).
  - Palette: *Luxury/Premium Brand*, dark with a gold accent.
  - Type: *Premium Sans*, which is DM Sans.
  - Motion dial 3 (subtle). Density 3 (spacious) for marketing; admin may use the tighter `--space-1..6` steps.
- **Customer proof:** there are no client logos or invented statistics. The proof slot is filled by principles and engagement models until real case studies exist.

## Tokens (summary)
| Role | Token | Value |
|---|---|---|
| Background | `--color-bg` | `#0b0b0c` |
| Raised / surface | `--color-bg-raised` / `--color-surface` | `#111113` / `#17171a` |
| Text / muted / subtle | `--color-text*` | `#f2eee6` / `#b3afa6` / `#8f8b84` |
| Accent (gold, text-safe) | `--color-accent` | `#d6b574` |
| Gold gradient (fills, buttons, wordmark) | `--gold-gradient` | `#a7813d → #d6b574 → #e9d3a0 → #b8914a` |
| Champagne section | `--light-bg` / `--light-text` / `--light-accent` | `#f7f0e1` / `#141414` / `#7a5c22` |
| Status | `--color-success/warning/danger/info` (+ `-bg`) | for admin badges |

### WCAG contrast (computed)
- Text on bg: 17.0:1
- Muted text: 9.0:1
- Subtle text: 5.8:1
- Gold accent on bg: 10.0:1
- Light text on champagne: 16.2:1
- Light accent on champagne: 5.5:1
- Dark label on gold button: ≥ 5.5:1

All pairs pass AA. Gold text is **not** used on champagne except `--light-accent`.

## Logo files (`web/assets/brand/`)
- `innopro-mark.svg`: gold gradient mark.
- `innopro-mark-mono.svg`: `currentColor` version.
- `favicon.svg`
- `innopro-lockup-dark.svg` / `innopro-lockup-light.svg`: mark plus wordmark.

The mark is a vector redraw of the card icon. Have it professionally outlined before printing.

## Rules (from the ui-ux-pro-max checklist)
- SVG icons only (Lucide-style sprite in `assets/icons.svg`), no emoji.
- Touch targets are at least 44px.
- Visible `:focus-visible` rings.
- `prefers-reduced-motion` is respected.
- Body text is 16px.
- Forms: visible labels, inline errors next to the field, and the first invalid field gets focus.
- Mobile-first breakpoints: 375 / 640 / 860 / 1024 / 1440. No horizontal scroll.

## Content notes for Robin
The copy is a draft for review. `hello@innopro.co.nz` is the confirmed public contact address. Engagement models are labelled by scope ("Fixed scope", "One workflow", "Ongoing"), not by promised durations. No personal names or phone numbers are published.
