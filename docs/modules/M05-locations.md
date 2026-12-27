# M05 Rider locations

**Goal:** 10 points. Cheap writes, exact nearest queries, offline after 60 s.

**Read:** docs/CONTRACT.md (Riders), docs/DESIGN.md (Redis keys, Timing), docs/PERFORMANCE.md, docs/logs/M02.md
**Skills:** redis-core, redis-connections
**Patterns:** hot and cold data split

## Build
- `riders/location.js`
  - `recordLocation(rider)`: one pipeline with GEOADD, ZADD `riders:seen`, HSET position with EXPIRE, and SMEMBERS of the rider's orders. Postgres is never touched.
  - `findNear(point, radiusKm, limit)`: GEOSEARCH BYRADIUS ASC WITHDIST, then ZMSCORE for those ids in one call, and drop anyone last seen over 60 s ago. Do not use COUNT ANY: it returns some riders, not the nearest.
  - `isOnline(id)`.
- Time of a ping is the server's clock. A client `ts` is used only to ignore a ping older than the stored one, and never if it is in the future.
- Speed: distance from the previous point over elapsed time, smoothed as 0.7 old + 0.3 new, clamped to 5 to 45 km/h. Ignore jumps faster than 100 km/h. M07 uses it.
- The route: validate, check self, record, reply. No logging line per ping.
- A cleaner every 60 s removes riders silent for 10 minutes from both structures. It is housekeeping only. Correctness comes from the check at query time.

## Acceptance
- lat and lng ranges enforced. Strings, null and missing are 400.
- 500 pings all succeed, and server p95 is within budget. Put the number in the log.
- `findNear` returns by distance and leaves out silent riders. Test with an injected clock, not a 60 s sleep.

## Watch for
- GEOADD takes longitude first. Test with a point where swapping them would fail.
- Redis GEO accepts latitudes only up to about 85. Clamp or reject beyond that, never return 500.
