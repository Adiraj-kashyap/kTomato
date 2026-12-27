# F08: is it the server or our internet?

**Question:** the judges' load against the live app, sent from the laptop, has a good median and a very slow tail. Which side is slow?

`probe.js` runs beside the load. Each second it times the live `/healthz` and an unrelated host, 1.1.1.1. Every 10 s it reads the server's CPU time from `/api/ops/metrics`.

**Answer (27 Dec, 20:40 IST, `run-1.txt`):** our internet. The live app needed more than 600 ms in 92 printed seconds. In 90 of them the unrelated host was slow too, by more than 400 ms. The slowest answers were 9 to 10 s on both. In quiet seconds under the same load the app answered in about 165 ms, and the unrelated host in about 80.

The server used 3 to 14% of a core. All 300 orders were delivered, with no failed request.

`probe.js` prints a second only when something is slow, or every 15 s. So the file has no share of all seconds.

**With a steady line (21:00 IST, `run-2.txt`)** the same load passed: 300 of 300 orders, the slowest p95 was 368 ms, and the server used 10 to 13% of a core.

**What this does not show:** whether our own load makes the line slow, and how the app does from another network. Without the load, 25 pings to 1.1.1.1 took 66 to 136 ms.
