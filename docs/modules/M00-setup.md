# M00 Setup

**Goal:** the machine, the repo and the accounts are ready, so later tabs never stop for them.

**Read:** docs/DEPLOY.md (table and "Human steps M00"), .env.example

## Steps
1. If `.git` is missing: `git init -b main`. If `node_modules` is missing: `npm ci`.
2. `git config core.hooksPath kit/githooks`.
3. If `.env` is missing, create it from `.env.example` with a node one-liner that also puts a random 32-byte hex value into JWT_SECRET. Do not print the file.
4. `docker compose up -d`, then `node kit/doctor.mjs`.
5. Send the user **one** message with everything only they can do: GitHub repo and remote, Supabase project, Render Key Value, and Docker if it is not running. Give exact clicks from DEPLOY.md. Ask them never to paste passwords or connection strings into the chat.
6. Docker not possible on this machine? They can put a second Supabase project's string in `.env` as DATABASE_URL and use any reachable Redis. Record it in the log.

## Done when
Doctor prints "Ready." and the first commit (this kit) is pushed. Keep the kit in the repo: it is the honest record of how AI was used.
