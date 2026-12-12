import { learningSecretKey } from '@remember-ninja/learning'
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'

/**
 * This Nessie's connection to the memory service (remember.ninja).
 *
 * The two are services of one deployment and share one secret: Nessie signs
 * what it sends with it and verifies the memory service's source check with
 * it. Nothing else pairs them — no UnlikeOtherAI grant, no key exchange, and
 * nothing stored per person. These are instance-level operator settings, never
 * a request field: Nessie signs for whatever address this names, so a person
 * must never be able to point it elsewhere
 * (docs/standards/agent-memories.md → "Pairing").
 */
export type RememberConnection = {
  /** The secret Nessie and the memory service share. */
  key: Buffer
  /** Nessie's public API origin: the issuer the memory service verifies and calls back. */
  nessieIssuer: string
  /** The memory service's origin, also the audience of everything Nessie signs for it. */
  origin: string
  /** Development-only TLS trust and local Windows pipe, selected by the operator. */
  localPipe?: { path: string; ca: string }
}

/**
 * A memory service address is set and something it needs is missing or
 * malformed. Names the variable, never its value.
 */
export class RememberConfigurationError extends Error {
  constructor(
    readonly variable: 'NESSIE_REMEMBER_URL' | 'NESSIE_API_PUBLIC_URL' | 'NESSIE_REMEMBER_SECRET'
      | 'NESSIE_REMEMBER_LOCAL_PIPE' | 'NESSIE_REMEMBER_LOCAL_CA_FILE',
    reason: string,
  ) {
    super(`${variable} ${reason}`)
    this.name = 'RememberConfigurationError'
  }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

const envValue = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const value = env[name]?.trim()
  return value ? value : null
}

/**
 * An origin with nothing after it. HTTPS, or plain HTTP on a loopback host for
 * a local stand-in; the memory service itself only trusts HTTPS issuers.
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

/**
 * The connection this process's environment configures.
 *
 * `NESSIE_REMEMBER_URL` is the one switch. Unset, this Nessie has no memory
 * service and the answer is null: agents keep what they are asked to save and
 * learn nothing more. Set, the connection is whole or the process does not
 * start: a missing public API origin or secret throws, naming the variable,
 * so a half-configured deployment fails where an operator sees it rather than
 * reading as "not set up" to the people using it.
 */
export const loadRememberConnection = (env: NodeJS.ProcessEnv = process.env): RememberConnection | null => {
  const address = envValue(env, 'NESSIE_REMEMBER_URL')
  if (!address) return null
  const origin = parseServiceOrigin(address)
  if (!origin) throw new RememberConfigurationError('NESSIE_REMEMBER_URL', 'must be an HTTPS origin with no path.')
  const nessieIssuer = parseServiceOrigin(envValue(env, 'NESSIE_API_PUBLIC_URL'))
  if (!nessieIssuer) {
    throw new RememberConfigurationError('NESSIE_API_PUBLIC_URL',
      'must be this Nessie\'s public HTTPS API origin when a memory service is set.')
  }
  let key: Buffer
  try {
    key = learningSecretKey(envValue(env, 'NESSIE_REMEMBER_SECRET'))
  } catch {
    throw new RememberConfigurationError('NESSIE_REMEMBER_SECRET',
      'must hold the secret shared with the memory service, at least 32 characters.')
  }
  const suffix = envValue(env, 'NESSIE_REMEMBER_LOCAL_PIPE')
  const caFile = envValue(env, 'NESSIE_REMEMBER_LOCAL_CA_FILE')
  if (!suffix && !caFile) return { key, nessieIssuer, origin }
  if (env.NODE_ENV !== 'development' || process.platform !== 'win32' || !suffix || !/^[a-zA-Z0-9-]{1,64}$/.test(suffix)
    || !origin.startsWith('https://') || !nessieIssuer.startsWith('https://')) {
    throw new RememberConfigurationError('NESSIE_REMEMBER_LOCAL_PIPE',
      'requires Windows development mode, two HTTPS origins and a 1–64 character alphanumeric or hyphen suffix.')
  }
  if (!caFile || !/^[A-Za-z]:[\\/]/.test(caFile)) {
    throw new RememberConfigurationError('NESSIE_REMEMBER_LOCAL_CA_FILE', 'must be a local drive path to the Remember TLS CA.')
  }
  try {
    const ca = new X509Certificate(readFileSync(caFile)).toString()
    return { key, nessieIssuer, origin, localPipe: { path: `\\\\.\\pipe\\nessie-remember-${suffix}`, ca } }
  } catch {
    throw new RememberConfigurationError('NESSIE_REMEMBER_LOCAL_CA_FILE', 'must contain a readable X.509 CA certificate.')
  }
}
