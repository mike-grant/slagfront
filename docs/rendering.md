# Slagfront rendering on Apple M3 Pro

Production builds on the same Mac, plugged in. Each cell shows an earlier build → the new defaults. The laptop viewport was 1440 × 860 at 2× and the ultrawide viewport was 3440 × 1440 at 1×. These are Playwright viewports. Display electronics and battery runtime were outside the test.

> **Update, 28 December 2026.** The 30 fps cap measured below was replaced. 30 does not divide evenly into a 50 Hz screen, so frames were held for 20 ms, then 40 ms, which looked like lag. The game now measures the screen and draws on a whole number of refreshes: every one up to about 60 a second, or half that in battery saver. Shadows follow every second frame. In the Firefox ultrawide battle (377 units, 50 Hz) the original build ran at 38 fps and 22.0 GPU W, the 30 fps cap at 3.0 W, and the current build at a steady 50 fps and 3.9 W. Single short runs while other apps were open.

> **Update, 31 December 2026.** Carved terrain, 4× multisampling, real grass blades and quality levels. Average render time per frame with a late battle on screen, new build against the 28 December one, alternating between them with `test/ab.mjs`:
>
> | Graphics | Greenhaven | Painted Mesas |
> |---|---:|---:|
> | High | 3.99 → 3.99 ms | 3.11 → 3.73 ms |
> | Balanced | 4.05 → 2.89 ms | 3.29 → 2.74 ms |
> | Battery saver, half the frames | 3.98 → 2.26 ms | not measured |
>
> `test/power.mjs` at 60 fps on High, two runs each: the battle drew 2.05 and 1.98 → 1.38 and 1.49 GPU W, though its render time rose from about 5.3 to 6.1 ms. The quiet base varied too much between runs to compare (1.19 and 0.65 → 0.50 and 1.07 W). Auto uses Balanced on touch devices and wherever the browser reports battery power; Safari and Firefox do not report it. The tables below predate this and describe the old Battery saver.

## Work each second

| Browser | Width | Scene | CPU ms/s | Render ms/s¹ | Calls/s | M triangles/s | GPU W² |
|---|---:|---|---:|---:|---:|---:|---:|
| Chromium | 1440 | Menu | 110 → 0 | 587 → 0 | 21,311 → 0 | 72.0 → 0.0 | 4.09 → 0.10 |
| Chromium | 1440 | Base | 87 → 41 | 452 → 112 | 14,154 → 4,259 | 43.2 → 12.3 | 3.62 → 0.19 |
| Chromium | 1440 | Paused | 94 → 0 | 485 → 0 | 14,155 → 0 | 43.2 → 0.0 | 3.49 → 0.11 |
| Chromium | 1440 | Battle | 220 → 145 | 738 → 153 | 41,762 → 9,472 | 173.9 → 35.9 | 17.97 → 0.80 |
| Chromium | 3440 | Menu | 126 → 0 | 844 → 0 | 22,419 → 0 | 78.4 → 0.0 | 20.32 → 0.01 |
| Chromium | 3440 | Base | 104 → 44 | 866 → 131 | 14,816 → 5,084 | 44.7 → 13.6 | 22.25 → 0.70 |
| Chromium | 3440 | Paused | 93 → 0 | 881 → 0 | 14,818 → 0 | 44.7 → 0.0 | 22.27 → 0.01 |
| Chromium | 3440 | Battle | 222 → 117 | 845 → 208 | 41,252 → 11,897 | 169.4 → 44.0 | 24.51 → 1.91 |
| Firefox | 1440 | Menu | 163 → 0 | 493 → 0 | 17,724 → 0 | 59.8 → 0.0 | 2.78 → 0.01 |
| Firefox | 1440 | Base | 200 → 112 | 396 → 99 | 11,792 → 4,260 | 36.0 → 12.4 | 2.23 → 0.41 |
| Firefox | 1440 | Paused | 161 → 0 | 384 → 0 | 11,678 → 0 | 35.6 → 0.0 | 2.17 → 0.01 |
| Firefox | 1440 | Battle | 321 → 212 | 540 → 158 | 34,803 → 9,474 | 144.9 → 35.9 | 11.73 → 1.06 |
| Firefox | 3440 | Menu | 188 → 0 | 712 → 0 | 18,702 → 0 | 65.4 → 0.0 | 7.26 → 0.19 |
| Firefox | 3440 | Base | 158 → 91 | 589 → 138 | 12,226 → 5,070 | 36.9 → 13.6 | 4.67 → 0.69 |
| Firefox | 3440 | Paused | 157 → 0 | 583 → 0 | 12,350 → 0 | 37.2 → 0.0 | 4.43 → 0.05 |
| Firefox | 3440 | Battle | 351 → 400 | 733 → 181 | 35,573 → 11,152 | 146.0 → 40.9 | 14.62 → 1.19 |

The Firefox ultrawide battle was the exception for CPU time. It rose 14% in the full run as the frame rate dipped to 26.9 and the game reduced resolution. A separate repeat of just this scene reached 30 fps at the normal cap with 208 CPU ms/s, 209 render ms/s, 11,902 calls/s, 44.1 million triangles/s and 1.65 GPU W. The tables retain the full run. CPU time varied enough that a reduction in this case is uncertain.

## Cost per drawn frame

A dash means no frame was drawn during the sample. The menu uses a single original WebP captured from the game's Metal Heart map. Paused play redraws briefly on interaction and as assets finish loading.

| Browser | Width | Scene | FPS | CPU ms | Render ms¹ | Calls | k triangles |
|---|---:|---|---:|---:|---:|---:|---:|
| Chromium | 1440 | Menu | 60.0 → 0.0 | 1.83 → — | 9.79 → — | 355 → — | 1,200.1 → — |
| Chromium | 1440 | Base | 60.0 → 30.0 | 1.46 → 1.38 | 7.54 → 3.75 | 236 → 142 | 719.8 → 411.7 |
| Chromium | 1440 | Paused | 60.0 → 0.0 | 1.57 → — | 8.08 → — | 236 → — | 719.8 → — |
| Chromium | 1440 | Battle | 60.0 → 30.0 | 3.67 → 4.83 | 12.30 → 5.10 | 696 → 316 | 2,898.3 → 1,196.7 |
| Chromium | 3440 | Menu | 60.0 → 0.0 | 2.10 → — | 14.07 → — | 374 → — | 1,306.9 → — |
| Chromium | 3440 | Base | 60.0 → 30.0 | 1.73 → 1.47 | 14.44 → 4.36 | 247 → 170 | 744.9 → 453.8 |
| Chromium | 3440 | Paused | 60.0 → 0.0 | 1.55 → — | 14.68 → — | 247 → — | 744.9 → — |
| Chromium | 3440 | Battle | 56.8 → 30.0 | 3.91 → 3.90 | 14.87 → 6.93 | 726 → 397 | 2,981.4 → 1,467.5 |
| Firefox | 1440 | Menu | 50.0 → 0.0 | 3.27 → — | 9.87 → — | 355 → — | 1,196.9 → — |
| Firefox | 1440 | Base | 50.0 → 30.0 | 4.00 → 3.73 | 7.93 → 3.30 | 236 → 142 | 719.8 → 411.7 |
| Firefox | 1440 | Paused | 49.5 → 0.0 | 3.26 → — | 7.77 → — | 236 → — | 719.8 → — |
| Firefox | 1440 | Battle | 50.0 → 30.0 | 6.41 → 7.07 | 10.80 → 5.27 | 696 → 316 | 2,898.1 → 1,198.0 |
| Firefox | 3440 | Menu | 50.0 → 0.0 | 3.77 → — | 14.23 → — | 374 → — | 1,308.0 → — |
| Firefox | 3440 | Base | 49.5 → 29.8 | 3.20 → 3.04 | 11.90 → 4.63 | 247 → 170 | 744.9 → 454.8 |
| Firefox | 3440 | Paused | 50.0 → 0.0 | 3.13 → — | 11.67 → — | 247 → — | 744.9 → — |
| Firefox | 3440 | Battle | 49.0 → 26.9 | 7.17 → 14.86 | 14.97 → 6.73 | 726 → 414 | 2,980.1 → 1,518.3 |

## How to reproduce

1. Build with `npm run build` and run `PORT=8099 node server/index.js`.
2. Run `PORT=8099 node test/power.mjs` against each build, using the same script for both. On Apple Silicon use `GPU_SAMPLER=./tools/gpu-watts.py PORT=8099 node test/power.mjs` to include the optional macOS power reading. Close other GPU-heavy workloads first. This run used Chromium 161 with Metal and Firefox 162. The headless refresh rates were about 60 and 50 Hz respectively. Zen itself and 120 Hz hardware were not tested.
3. The script waits four seconds, then measures six seconds of actual draws. Each viewport visits the menu, a Greenhaven start, its pause dialog and a live seed-5 hard-AI battle. Two columns of 120 heavy tanks join the 160 units at tick 13,000. The camera stays at distance 60 with fog revealed for stress testing. Over 360 units remained throughout all battle samples. The original adaptive resolution remains enabled, as do the new default limits. The optional battery saver is off.
4. For interaction checks run `node test/idle.mjs` and `node test/online.mjs <outdir>`. The latter temporarily overrides page visibility on one client while leaving the live socket connected. `npm test` separately checks replay hashes.

CPU is elapsed time in the animation callbacks, including simulation, HUD and WebGL submission. It excludes other processes, browser compositing and work outside those callbacks. Calls and triangles are Three.js submission counters summed over all passes including shadows. The baseline HUD already throttled panel and minimap updates. Autosave runs every 30 seconds and was outside the active sample.

¹ Render time is a **GPU throughput proxy**. After each live sample the test drains the queue with a pixel readback, draws 30 frames of that scene back to back and drains again. This includes JS and driver overhead. Render ms/s multiplies that average by observed FPS. CPU and rendering overlap, so the columns cannot be added. Firefox did not expose WebGL timer queries. Chromium's Metal timer returned implausible elapsed times longer than the synchronized batch, so the tables use the same readback method for both.

² GPU power is the **whole Mac GPU** estimate from the Apple IOReport Energy Model channel `GPU Energy`. The optional `GPU_SAMPLER` executable takes a duration in seconds and prints watts. This run divided the counter delta in nJ by elapsed monotonic seconds and 10⁹ during five seconds of the live sample. Other apps, GPU clock changes and background activity affect it. These short, single runs cannot establish percentage battery savings or hours of play.

## What changed visually

Team-coloured fenders and striping, cool reflected light on armour edges, stronger terrain colour variation, brighter shallows and more localised bloom. The normal-distance line-up uses the same map, placements and camera. The platform shots show different instants of the same moving skirmish.

| Before | After |
|---|---|
| ![Original Greenhaven](graphics/line-before.webp) | ![New Greenhaven](graphics/line-after.webp) |
| ![Original platform](graphics/platform-before.webp) | ![New platform](graphics/platform-after.webp) |

The default trades some edge smoothness and shadow refresh speed for lower cost. The battlefield tops out at 3.2 million pixels and 1.25× density, while text and tactical overlays stay separate. During the paused pan check, Chromium drew 60 fps and Firefox drew 49 fps. Battery saver uses 1.8 million pixels.
