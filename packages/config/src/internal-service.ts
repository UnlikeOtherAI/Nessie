import { parseOriginAllowlist } from './origin-allowlist.js'

/**
 * The in-network channel between the worker and every API replica: where the
 * replicas are, and the shared secret both sides present. Only a deployment
 * that runs the worker as its own process sets these; the API's embedded
 * local-mode worker reaches the API in process and needs neither.
 *
 * - `NESSIE_API_INTERNAL_ORIGINS` — comma list of in-network API origins, one
 *   per replica (`http://api:5554`), parsed as strictly as every other origin
 *   list: an entry with a path or credentials refuses to start.
 * - `NESSIE_INTERNAL_SERVICE_SECRET` — at least 32 characters, never logged.
 *   Read verbatim, never coerced: a numeric-looking secret stays a string.
 */
export type InternalServiceConfig = {
  apiOrigins: string[]
  serviceSecret: string | null
}

const MIN_SECRET_LENGTH = 32

export const resolveInternalServiceConfig = (env: NodeJS.ProcessEnv = process.env): InternalServiceConfig => {
  const apiOrigins = parseOriginAllowlist(env.NESSIE_API_INTERNAL_ORIGINS, 'NESSIE_API_INTERNAL_ORIGINS')
  const secret = env.NESSIE_INTERNAL_SERVICE_SECRET
  const serviceSecret = secret === undefined || secret === '' ? null : secret
  if (serviceSecret !== null && serviceSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(`NESSIE_INTERNAL_SERVICE_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`)
  }
  if (apiOrigins.length > 0 && serviceSecret === null) {
    throw new Error('NESSIE_API_INTERNAL_ORIGINS is set without NESSIE_INTERNAL_SERVICE_SECRET.')
  }
  return { apiOrigins, serviceSecret }
}
