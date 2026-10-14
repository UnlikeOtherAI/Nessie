import type { AppConfig } from './server-context.js'
import { localAdminOrigin } from './local-admin.js'
import { toPublicOrigin } from './public-origin.js'

const ADMIN_ORIGIN_PATTERN = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i

/**
 * The one window this page is allowed to talk to.
 *
 * Resolved from operator configuration ONLY — `NESSIE_ADMIN_PUBLIC_URL` /
 * `NESSIE_ADMIN_ORIGIN` (the same pair `routes/comms-connections.ts` already
 * reads), or this worktree's local-dev admin. Never from the request, never
 * from a query parameter, and never `'*'`: a wildcard target hands the message
 * — and with it the fact that this person just linked a named provider — to
 * whatever page managed to open this one.
 *
 * Unresolvable (a hosted deployment that has not declared its admin origin)
 * returns null and the page ships with no script at all. The opener resolves
 * the flow by polling connection status on focus either way, so degrading is
 * honest; guessing an origin would not be.
 */
export const resolveAdminOrigin = (
  config: Pick<AppConfig, 'mode'>,
): string | null => {
  const configured =
    process.env.NESSIE_ADMIN_PUBLIC_URL
    ?? process.env.NESSIE_ADMIN_ORIGIN
    ?? (config.mode === 'local' ? localAdminOrigin() : undefined)
  if (!configured) return null
  const origin = toPublicOrigin(configured)
  return origin && ADMIN_ORIGIN_PATTERN.test(origin) ? origin : null
}

