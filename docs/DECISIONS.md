# Decisions

Append only. Format: what, why, what it costs.

**D1. JavaScript, not TypeScript.** The author has to explain every line. JSON Schema on routes gives runtime validation, which types do not. Cost: fewer editor hints.

**D2. Fastify with plain `pg`.** JSON Schema gives validation, fast serialising and OpenAPI from one source. SQL stays visible, because the locking is the point of the project. Cost: no query builder.

**D3. SSE, not WebSocket.** Traffic goes one way, it reconnects by itself and it is plain HTTP. Cost: browsers cannot send an auth header, so `?token=` is accepted and redacted in logs.

**D4. Payment accepts the order automatically.** The brief says "only accept the order after payment succeeds". That could mean payment triggers ACCEPTED, or that the restaurant accepts and is refused before payment. Doing the first, and letting the restaurant's ACCEPTED be a harmless repeat, satisfies both. The restaurant can still cancel. `AUTO_ACCEPT_ON_PAYMENT=false` switches it off.

**D5. An open offer reserves capacity.** A rider with capacity 2 never sees a third offer, so accept cannot fail for lack of room. Cost: an ignored offer blocks one slot for 30 s.

**D6. Test-hook riders are preferred for test-hook orders of the same batch.** Riders from an earlier test may still count as online for 60 s nearby. Without this, a new test's order could be offered to a rider nobody controls and wait 30 s. Real orders have no batch and use pure distance. Riders outside the batch remain eligible.

**D7. A second accept of the same offer returns 409, not 200.** A race test counts successes, and exactly one is unambiguous. The body names the order, so a client that lost the first response can recover.

**D8. A silent rider who already holds an order keeps it.** Going offline stops new offers only. Taking an order away because of a tunnel would do more harm. Ops sees it as RIDER_SILENT.

**D9. Rate limits are per user, never per IP.** All judge traffic comes from one address.

**D10. A ping is one Lua script in Redis, not a plain pipeline.** The speed and the late ping check need the stored ping. A pipeline cannot act on what it reads, so it would need a second trip, and two pings of one rider could overwrite each other. Measured in E02. Cost: about 25 lines of Lua.

**D11. Failed dispatch jobs are not kept.** BullMQ ignores a new job while one with the same id is stored. A kept failure would block that order's later jobs. Failures go to the log, and the sweeper tries again.

**D12. Adding a job never fails a request.** The order is already committed, so the request waits at most 2 s for Redis and then answers. The sweeper finds the order in Postgres later.

**D13. Every 15 s the stream compares itself with Postgres.** Pub/sub forgets a message that nobody received, for example while Redis restarts. Without the comparison, a customer could look at an old status until they reload. Cost: one query per process every 15 s, for all watched orders together.

**D14. The sweeper's repairs wait behind new orders.** Before M08, up to 100 orders that nobody could serve went into the queue every 5 s, ahead of new ones. Their jobs now have a priority, and BullMQ runs jobs without one first. Cost: under constant heavy load a lost order waits longer for its repair.

**D15. A silent rider leaves the search set after 60 s, not 10 minutes.** Searches skipped silent riders anyway, but skipping thousands took about 12 ms each, and Redis does one thing at a time. The clean-up runs every 15 s. Cost: a rider who returns is added again by the next ping, which already happened before.

**D16. Stay on Render Free and make the app cheaper.** The author's decision, after M08 showed that the CPU is the limit. The app needs about 2 ms of CPU per request and the plan allows about 0.7 at the judges' rate. Experiments with a copy of the free server look for the savings, one tab per part. Cost: slow answers under the judges' load until the target is reached, and no reserve afterwards.

**D18. The process remembers verified tokens, and which riders have an open offer.** Both together save 38% of the CPU of a poll (F01). The offer list is read once a second and only says who must ask Postgres, so Postgres still decides. Cost: during a deploy, an offer made by the other process shows up about 1 s later. An account cannot be locked out before its token expires, which was already so.

**D17. The support model is `nvidia/nemotron-3.5-lightning:free`, with hidden reasoning off.** `openrouter/free` alone picks any free model, and all three local checks with it ran past the 5 s limit. Of five free models with tool support, tried once each, this one answered in 2.2 s for both calls. Three answered 429 and one hung for 20 s. Cost: free models change often, so the template must stay good enough alone.

**D19. A shared trip beats the nearest rider only when it saves 20%.** A rider qualifies with exactly one order, still at the restaurant, and the other pickup within 500 m. Saving means the straight-line trip through both pickups and drops, against pickup to drop for each order alone. The first customer may wait less than 6 minutes longer, and the second pickup counts as 2 of them. Cost: the second order can go to a rider who is further away. `BATCHING=false` switches it off.

**D20. Surge is waiting orders above 1.5 times the free slots within 3 km.** Then the first search is 8 km wide, pickups of one trip may be 1 km apart, and the 20 oldest waiting orders are tried before the sweeper's repairs. New orders still go first (D14). Prices never change, because the webhook compares the amount with the total. `SURGE=false` switches it off.

**D21. A rider who let an order pass is skipped until the 8 km search.** The final audit found that the 3 km search kept offering the order to the same rider, while a free rider 5 km away was never asked. Cost: if nobody else is free, the same rider is asked again, as before.

**D22. One customer may create 300 orders a minute, not 60.** The judges' run is 150 a minute, and we do not know how many customer accounts it uses. Cost: weaker protection against a single account that floods us. The other limits stay.
