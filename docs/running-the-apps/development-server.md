# Worktree ports and hot reload

## Ports

- **Defaults: API `5454`, admin `5455`.** A checkout that sets nothing binds
  these, and UI verification is then `http://localhost:5455`.
- **A worktree may take its own pair, and should whenever the defaults are
  busy.** Set `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT` — in the environment,
  or as `KEY=VALUE` lines in the repo root `.env`, which is the same file the
  API's dev script loads. Both are resolved in exactly one place,
  [`scripts/dev-ports.mjs`](../../scripts/dev-ports.mjs), which the `predev` guard,
  the Vite dev/preview server, the `/api` proxy, the executor's pairing origin
  and the browser harnesses all read; the API reads the same
  `NESSIE_ADMIN_PORT` for the admin origin local mode trusts and returns
  people to (`api/src/lib/local-admin.ts`). Move the pair there and the whole
  worktree moves with it; never hardcode a port beside that resolver.
- **Within one worktree the pair is fixed.** Do not restart either service on a
  different port than the one it came up on — the admin proxies `/api` to the
  API port resolved at startup, so a mid-session move points the browser at one
  instance and its data at another.
- **Never take a port another worktree is on.** `predev` probes first and
  refuses rather than killing anything: it names the holding process (`lsof`,
  or `netstat`/`tasklist` on Windows) and the variable to set instead. Killing
  the holder destroys a parallel session's dev loop, and adopting its server
  means verifying a change against a checkout that does not contain it.
- Defaults moved from 5554/5555 on 2026-06-11 because an Android emulator
  (`gpteen_api34`) squats on 5554/5555 — see the emulator-port-conflict memory.
- **Production is unchanged:** the API container's internal port stays `5554`, pinned via `NESSIE_API_PORT` in `infrastructure/compose/docker-compose.prod.yml` (behind the shared Caddy proxy). Only local dev moved.

## Dev mode (hot reload)

- `pnpm dev` (repo root) = `turbo run dev --parallel`: API (nodemon) + admin
  (Vite HMR), on this worktree's resolved ports — 5454/5455 unless
  `NESSIE_API_PORT` / `NESSIE_ADMIN_PORT` say otherwise. Polling watchers are
  mandatory and must stay — see [the workflow](../../AGENTS.md#workflow) for why (fsevents is
  dead on this volume).
- After starting/restarting a dev server, verify it: hit `GET /health` on the
  API port and `GET /` on the admin port, and confirm `@vite/client` is present in the served
  admin HTML.

