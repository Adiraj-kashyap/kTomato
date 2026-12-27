# M11 The 3D dispatch board

**Goal:** a judge opens the link and understands the backend in 20 seconds. This scores no checklist points, so stop at the cut-off in whatever working state it is.

**Read:** docs/UI.md, docs/PERFORMANCE.md (Web page), docs/CONTRACT.md (Orders, Riders, Tracking)
**Skills:** frontend-design

## Build, in this order. Each step is shippable
1. `web/index.html`, `web/main.js`, `web/style.css`: the page, tickets and controls, no 3D. Full demo works from the ticket list. `@fastify/static` serves `public/` at `/`, with long caching for hashed files.
2. `web/demo.js`: the browser plays the actors through the real API.
3. `web/scene.js`, loaded with `import()` after first paint: city, riders, offer lines.
4. Ticket details with the live stream and support box.
5. Reduced motion, no-WebGL fallback, 380 px layout.

Vanilla JS and Three.js only. No React, no CSS framework, no animation library.

## Acceptance
- `npm run build` and the budget check pass.
- Works in an incognito window against the live URL.
- Look at it, do not assume: if a browser tool is available take screenshots at 1440 and 380 px. If not, ask the user to look and say what is off.
- The API is as fast as before: static files must not slow the judges' run.

## Watch for
- The page starts at most one rush at a time and stops it when the tab closes, so a forgotten tab does not load the server until January.
- Helmet-style security headers can block the worker or the fonts. Test after adding any.
