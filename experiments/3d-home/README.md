# Experiment: 3D glass homepage

A standalone prototype of the INNOPRO homepage in the style of award-winning studio sites
(WebGL hero, scroll-driven motion). It reuses the live site's copy, brand tokens and logo.
It does **not** replace or change `web/`.

## Run

```bash
cd experiments/3d-home
npm install
npm run dev        # http://localhost:5288
npm run build      # static output in dist/
```

## Stack

| Layer | Tech |
|---|---|
| Build | Vite + React 18 |
| 3D | three.js r170, React Three Fiber 8, drei 9, postprocessing (bloom, vignette) |
| Motion | GSAP (ScrollTrigger, SplitText), Lenis smooth scroll |

three.js is pinned to 0.170 for compatibility with drei 9.

## What is in it

- Loader with counter, then masked line reveals of the hero.
- The INNOPRO mark extruded as gold glass (native `MeshPhysicalMaterial` transmission + dispersion),
  diagonal gold line work and a warm back glow behind it; follows the pointer and moves per section on scroll.
- Velocity-reactive keyword marquee, word-by-word statement reveal.
- Pinned horizontal product section; each product card plays a looping "how it works" demo
  (`src/Demos.jsx`). TaxTidy figures are sample data and labelled as such.
- Services rows with gold fill on hover, process steps, magnetic CTA, custom cursor.
- Mobile layout (logo above text, stacked cards) and `prefers-reduced-motion` support.

## Performance notes

Pixel ratio capped at 1.25, no MSAA, bloom at 0.75 resolution, CSS grain instead of a noise pass,
no `backdrop-filter` over the live canvas, and `PerformanceMonitor` drops quality on slow devices.
The glass transmission pass is the main GPU cost; swap it for a metallic material if needed.
