/**
 * Where the local admin is. The dev loop resolves its ports in exactly one
 * place, `scripts/dev-ports.mjs` — the environment, then the repo root `.env`
 * that the API's dev script also loads, then 5455 — and the API reads the same
 * `NESSIE_ADMIN_PORT`, so a worktree that moved its admin is the admin local
 * mode trusts and sends people back to. Read at call time: nothing here is
 * fixed at import.
 *
 * It lives here because the worker needs it too: a newsletter's unsubscribe
 * link is the admin's address, and in local mode the worker sends it.
 */
export const DEFAULT_ADMIN_PORT = 5455

export const resolveAdminPort = (): number => {
  const raw = process.env.NESSIE_ADMIN_PORT?.trim()
  const parsed = raw ? Number(raw) : NaN
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_ADMIN_PORT
}

/** The local admin's address, for links and OAuth returns. */
export const localAdminOrigin = (): string => `http://localhost:${resolveAdminPort()}`

/** Both loopback spellings a browser on the local admin sends as its Origin. */
export const localAdminOrigins = (): string[] => [
  localAdminOrigin(),
  `http://127.0.0.1:${resolveAdminPort()}`,
]
