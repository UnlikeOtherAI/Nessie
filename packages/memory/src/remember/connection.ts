import {
  loadUoaDelegatedIdentitySettings,
  type UoaDelegatedIdentitySettings,
} from '@nessie/runtime'

/**
 * This Nessie's connection to the memory service (remember.ninja).
 *
 * Instance-level operator settings, never a request field — the same trust as
 * `NESSIE_DEEPCRM_MCP_URL`: Nessie signs a memory context with its UOA config
 * key for whatever address this names, so a person must never be able to
 * point it elsewhere. Pairing itself is not stored here: an operator grants
 * Remember `memory.read` and `memory.write` among UOA's confidential
 * delegations for this Nessie, and each person's own sign-in is delegated per
 * request (docs/standards/agent-memories.md → "Pairing").
 */
export type RememberConnection = {
  /** Subject Remember expects on maintenance (fence) tokens. */
  maintenanceSubject: string
  /** Nessie's public API origin: the issuer Remember verifies and calls back. */
  nessieIssuer: string
  /** The memory service's origin, also the audience of everything Nessie signs for it. */
  origin: string
  /** Nessie's UOA signer and token-exchange settings. */
  signing: UoaDelegatedIdentitySettings
}

const DEFAULT_MAINTENANCE_SUBJECT = 'nessie-memory-maintenance'
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

const envValue = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const value = env[name]?.trim()
  return value ? value : null
}

/**
 * An origin with nothing after it. HTTPS, or plain HTTP on a loopback host for
 * a local stand-in; Remember itself only trusts HTTPS issuers.
 */
export const parseServiceOrigin = (value: string | null): string | null => {
  if (!value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const loopbackHttp = url.protocol === 'http:' && LOOPBACK.has(url.hostname)
  if ((url.protocol !== 'https:' && !loopbackHttp) || url.username || url.password
    || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return null
  return url.origin
}

/** The configured memory service's origin, or null when it is not set (or not an origin). */
export const rememberServiceOrigin = (env: NodeJS.ProcessEnv = process.env): string | null =>
  parseServiceOrigin(envValue(env, 'NESSIE_REMEMBER_URL'))

/**
 * The whole connection, or null when any part is missing: the service address,
 * Nessie's public API origin, or the UOA signer. A partial configuration is
 * "not set up", never a half-working one.
 */
export const loadRememberConnection = (env: NodeJS.ProcessEnv = process.env): RememberConnection | null => {
  const origin = rememberServiceOrigin(env)
  const nessieIssuer = parseServiceOrigin(envValue(env, 'NESSIE_API_PUBLIC_URL'))
  const signing = loadUoaDelegatedIdentitySettings(env)
  if (!origin || !nessieIssuer || !signing) return null
  return {
    maintenanceSubject: envValue(env, 'NESSIE_REMEMBER_MAINTENANCE_SUBJECT') ?? DEFAULT_MAINTENANCE_SUBJECT,
    nessieIssuer,
    origin,
    signing,
  }
}
