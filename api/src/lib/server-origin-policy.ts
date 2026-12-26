import type { FastifyCorsOptions } from '@fastify/cors'

import { PRODUCT_RESERVED_LABELS } from '../services/tenant-host-parser.js'
import { localAdminOrigins } from './local-admin.js'
import type { AppConfig } from './server-context.js'

const localWebOrigins = new Set([
  'http://127.0.0.1:3000',
  'http://localhost:3000',
])

/**
 * Local mode trusts its own admin wherever this worktree put it
 * (`local-admin.ts`), not a fixed 5455: a worktree on another port was refused
 * `ORIGIN_FORBIDDEN` on sign-in and renewal.
 */
const isLocalDevOrigin = (origin: string): boolean =>
  localWebOrigins.has(origin) || localAdminOrigins().includes(origin)

const desktopAppCorsOrigins = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
])

type OriginPolicy = {
  origin: string | undefined
  allowedOrigins: Set<string>
  mode: AppConfig['mode']
  /**
   * Base domain under which every team hostname lives, e.g. `nessie.works`.
   *
   * Team hosts are `<team>.<org>.<base>` and are created by people, not by
   * deployment config, so they cannot be enumerated in an allow-list the way
   * `app.nessie.works` can. Absent means the deployment does not route teams by
   * hostname and the exact-match list is the whole policy.
   */
  teamHostBaseDomain?: string | undefined
}

/**
 * Whether an origin is a tenant host under the configured base domain.
 *
 * ONE label in front of the base is an organisation's portal
 * (`acme.nessie.works`); TWO is a team inside it
 * (`design.acme.nessie.works`). Both are served by the same admin bundle and
 * both talk to the API cross-origin, so both must be admitted — an earlier
 * version required exactly two and silently blocked every org portal.
 *
 * Deliberately strict about shape rather than merely checking the suffix:
 * `https://evil-nessie.works` ends with `nessie.works` as a *string* and must
 * not be admitted, so the check is on labels — https, one or two legal DNS
 * labels in front of the base, and no explicit port.
 */
const isTeamHostOrigin = (origin: string, baseDomain: string | undefined): boolean => {
  if (!baseDomain) return false

  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.port) return false

  const base = baseDomain.trim().toLowerCase().replace(/^\.+|\.+$/g, '')
  const host = url.hostname.toLowerCase()
  if (!base || !host.endsWith(`.${base}`)) return false

  const prefix = host.slice(0, -(base.length + 1))
  const labels = prefix.split('.')
  if (labels.length !== 1 && labels.length !== 2) return false
  const orgLabel = labels[labels.length - 1]
  if (!orgLabel || PRODUCT_RESERVED_LABELS.has(orgLabel)) return false

  return labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
}

export const parseOriginList = (
  ...values: Array<string | undefined>
): Set<string> => {
  const origins = new Set<string>()
  for (const value of values) {
    for (const origin of value?.split(',') ?? []) {
      const trimmed = origin.trim().replace(/\/$/, '')
      if (trimmed) origins.add(trimmed)
    }
  }
  return origins
}

export const isOriginAllowed = (input: OriginPolicy): boolean => {
  if (!input.origin) return true
  const normalizedOrigin = input.origin.replace(/\/$/, '')
  return (
    input.allowedOrigins.has(normalizedOrigin)
    || desktopAppCorsOrigins.has(normalizedOrigin)
    || isTeamHostOrigin(normalizedOrigin, input.teamHostBaseDomain)
    || (input.mode === 'local' && isLocalDevOrigin(normalizedOrigin))
  )
}

export const createCorsOriginChecker = (input: {
  allowedOrigins: Set<string>
  mode: AppConfig['mode']
  teamHostBaseDomain?: string | undefined
}): NonNullable<FastifyCorsOptions['origin']> =>
  (origin, callback) => {
    callback(null, isOriginAllowed({
      origin: origin ?? undefined,
      allowedOrigins: input.allowedOrigins,
      mode: input.mode,
      teamHostBaseDomain: input.teamHostBaseDomain,
    }))
  }

/**
 * The API's one `@fastify/cors` registration. A route may answer with CORS of
 * its own (`config.cors`, which the plugin reads over these), and only the
 * public newsletter signup routes do; every other route answers this
 * allow-list.
 */
export const createApiCorsOptions = (input: {
  allowedOrigins: Set<string>
  mode: AppConfig['mode']
  teamHostBaseDomain?: string | undefined
}): FastifyCorsOptions => ({
  credentials: true,
  exposedHeaders: ['Retry-After', 'Content-Disposition'],
  // @fastify/cors v11 defaults `methods` to the CORS-safelist (GET,HEAD,POST),
  // which silently 405s every cross-origin PATCH/PUT/DELETE preflight. Pin the
  // full verb set the API actually serves.
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  origin: createCorsOriginChecker(input),
})

/**
 * CORS headers for a hijacked streaming response, which @fastify/cors never
 * sees. `teamHostBaseDomain` is required here (optional elsewhere) because
 * every stream route once omitted it: an admin served from a tenant host
 * (`acme.nessie.works`) passed REST CORS but had its SSE streams refused, so
 * that client never saw a thinking bubble or live reply while an
 * `app.nessie.works` client on the same thread did.
 */
export const buildStreamCorsHeaders = (
  input: OriginPolicy & { teamHostBaseDomain: string | undefined },
): Record<string, string> => {
  if (!input.origin || !isOriginAllowed(input)) return {}
  return {
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Origin': input.origin,
    Vary: 'Origin',
  }
}
