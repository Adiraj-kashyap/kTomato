# F05: the board on the free plan

**Question:** how little can a visit to the page cost, in bytes for the server and in work for the visitor's laptop?

**Limits:** 60 KB gzip for the first load, 5 GB out per month, 60 fps on integrated graphics.

`bench.js` opens the built page in a real Chrome and counts the bytes on the server's sockets, headers included. Then it counts frames, draw calls and main thread CPU on an AMD Radeon integrated GPU. The API is a stub, because this measures the page and not the server. Every run is in `runs.jsonl`.

## Result (27 Dec 2026, laptop)

| | Before | After |
|---|---|---|
| First visit, all files | 664,487 bytes | 159,550 bytes |
| Second visit | 420 bytes | 505 bytes |
| First visits in 5 GB, if nothing else is sent | 7,524 | 31,338 |
| Frames per second when nothing moves | 30 to 60 | 1 |
| CPU when nothing moves | 24 to 66 ms per second | 2 to 4 ms per second |
| Frames per second while riders move | 25 to 60 | 30 to 60 |
| Draw calls per frame | 5 to 8 | 5 to 8 |
| First load, JS and CSS, gzip | 5.7 KB | 5.8 KB |

"Before" is what the server would send if it only served the build folder. The byte counts of equal runs are identical. The frame rate changes between 30 and 60 from run to run, before and after, probably because other work ran on the laptop. So no gain is claimed while riders move.

The fonts of the tickets load when the first ticket or label appears. That adds 14,392 bytes (23,556 before) once, and is not in the visit above.

## Ideas

| Idea | Link | Before | After | Kept | Why |
|---|---|---|---|---|---|
| Compress with Brotli in the build, server only sends the file | [preCompressed in @fastify/static](https://github.com/fastify/fastify-static#precompressed) | 664,487 bytes | 175,773 bytes | yes | 74% less, and no server CPU for compression |
| Fonts with only ASCII, common punctuation and the rupee sign | [fontTools subset](https://fonttools.readthedocs.io/en/latest/subset/) | 175,773 bytes | 159,550 bytes | yes | 9% less. An accented letter falls back to the system font |
| Draw only when something moves | [Rendering on demand](https://threejs.org/manual/en/rendering-on-demand.html) | 24 to 66 ms CPU per second | 2 to 4 ms | yes | A city at rest needs no new picture. The board asks for one frame a second and after each change |
| Stop a rush after 5 minutes, or 30 s after the tab is hidden | | no limit | limit | yes | A forgotten tab would send requests until January. Not a measured saving, there is no rush without `demo.js` |
| Remove the 54 of 141 shader parts that the page never uses | [Tree shaking three.js](https://discourse.threejs.org/t/tree-shaking-three-js/1349) | 122,585 bytes | 112,328 bytes | no | 8% of one file, below the 10% that code this hard to explain needs. An update of Three.js could break it silently |

**A mistake worth remembering:** the first version compressed the code in a bundle hook. Vite still changes the code after that hook, so the `.br` file differed from the original and the city did not load. The bench showed 6 requests where 8 were expected. Now the finished files are read from disk, and the bench stops if a `.br` file differs from its original or the city is missing.

## Fonts again

If a font changes, make the small version with:

```
pyftsubset font.woff2 --flavor=woff2 --output-file=web/fonts/font.woff2 --unicodes="U+20-7E,U+A0,U+B0,U+B7,U+D7,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2026,U+20B9"
```

## What the server must do (main tab)

```js
await app.register(fastifyStatic, {
  root: resolve('public'), preCompressed: true, cacheControl: false,
  setHeaders: (reply, path) => reply.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
});
```

`bench.js` runs exactly this. Without `preCompressed` the `.br` files are never sent.

## Not measured

- The judges' runs and health checks share the 5 GB. Their bytes are counted in F04, so the number of visits above is an upper limit.
- The requests and bytes of a dinner rush, because `demo.js` does not exist yet. It should call `render()` after each change of the board, stop when its `signal` aborts, and open one stream for the open ticket only.
- Whether Render's proxy changes the compression on the live server.
