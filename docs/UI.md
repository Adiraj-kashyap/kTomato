# The dispatch board (M11)

A single page that lets a judge watch the backend work. It must use the real API. Nothing on screen is faked: if the server stops, the board stops.

## Idea: the paper city

A small city cut from card, lying on a dispatcher's desk, seen from above at an angle. Orders print as kitchen tickets along one side. When a ticket turns READY, a line is drawn from the restaurant to the rider being offered it. If the offer runs out, the line snaps back and reaches for the next rider. The dispatch algorithm is the animation.

## Look

- Ground `#D7DDD6`, card white `#F4F6F3`, ink `#17201B`, tomato `#E5341D` for riders on a job, mustard `#E0A100` for open offers, blue-grey `#6F8791` for idle riders. No gradients, no glow, no glass.
- Type: Barlow Condensed for labels, Martian Mono for tickets, times and numbers. Self-host the woff2 files, Latin subset, two weights each at most.
- Tickets have a perforated edge and a status stamp. Copy is what a dispatcher would write: "Offered to rider 14, 22 s left".

## Scene

- Generated from a seed: blocks on a slightly bent grid, footprints and heights from value noise, a river cut through it. A new seed per visit.
- Buildings are one InstancedMesh, flat shaded, with dark edges baked in as a second instanced mesh. Riders are instanced pins that lean in the direction of travel.
- Move riders between pings by interpolating, so a 5 s ping looks continuous.
- Orbit with drag, zoom with scroll, limited so the city never leaves the view.

## Flow

1. The page paints at once: headline, one line on what this is, a "Start a dinner rush" button, links to /docs and GitHub. The city fades in when Three.js has loaded.
2. Start calls `POST /api/eval/actors` for 12 riders, 4 restaurants and 8 customers, then the browser plays all of them through the public API. Payments need the webhook secret, so sign them with a small server route `POST /api/demo/pay`, which exists only while EVAL_ENABLED is true and only pays test-hook orders.
3. Clicking a ticket opens that order's live stream: status, rider, ETA counting down, and a box to ask support about it.
4. A "Silence this rider" button on each rider stops their pings, so a judge can watch them go offline.

## Must hold

- `docs/PERFORMANCE.md` web budget. `node kit/web-budget.mjs` enforces it.
- `prefers-reduced-motion`: no camera movement, riders jump between points.
- No WebGL: the same data as a flat SVG map. Tickets work without either.
- Keyboard reachable, visible focus, text contrast 4.5 to 1, usable at 380 px wide.
- Every screen has an empty, loading and error state with a sentence that says what to do.
