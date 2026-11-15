import { createPrivateKey, type KeyObject } from 'node:crypto'
import type { BillingActorSettings } from './actor.js'
import { UoaBillingError } from './errors.js'

export const NESSIE_UOA_BILLING_APP_KEY_ENV =
  'UOA_BILLING_APP_KEY_NESSIE'
export const NESSIE_UOA_BILLING_ACTOR_KEY_ENV =
  'UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE'

const DEFAULT_UOA_BASE_URL = 'https://authentication.unlikeotherai.com'

type PrivateActorJwk = {
  alg?: string
  d: string
  e: string
  kid: string
  kty: 'RSA'
  n: string
  use?: string
}

export type BillingSettings = BillingActorSettings & {
  appKey: string
  baseUrl: string
}

export const envValue = (
  env: NodeJS.ProcessEnv,
  name: string,
): string | null => env[name]?.trim() || null

const normalizeOrigin = (
  value: string,
  name: string,
  allowHttp: boolean,
): string => {
  try {
    const url = new URL(value)
    if (
      (!allowHttp && url.protocol !== 'https:')
      || (allowHttp && !['http:', 'https:'].includes(url.protocol))
      || url.username
      || url.password
      || url.pathname !== '/'
      || url.search
      || url.hash
    ) {
      throw new Error('invalid')
    }
    return url.toString().replace(/\/$/, '')
  } catch {
    throw new UoaBillingError(
      'UOA_BILLING_UNCONFIGURED',
      `${name} must be a credential-free ${allowHttp ? 'HTTP(S)' : 'HTTPS'} origin.`,
      503,
    )
  }
}

const parsePrivateActorKey = (value: string): {
  key: KeyObject
  keyId: string
} => {
  try {
    const parsed = JSON.parse(value) as PrivateActorJwk
    if (
      parsed.kty !== 'RSA'
      || !parsed.kid
      || !parsed.n
      || !parsed.e
      || !parsed.d
      || (parsed.alg && parsed.alg !== 'RS256')
      || (parsed.use && parsed.use !== 'sig')
    ) {
      throw new Error('invalid')
    }
    return {
      key: createPrivateKey({ format: 'jwk', key: parsed }),
      keyId: parsed.kid,
    }
  } catch {
    throw new UoaBillingError(
      'UOA_BILLING_UNCONFIGURED',
      `${NESSIE_UOA_BILLING_ACTOR_KEY_ENV} must be a private RS256 JWK with a kid.`,
      503,
    )
  }
}

export const loadBillingTransportSettings = (
  env: NodeJS.ProcessEnv,
  realm: 'billing' | 'customer_lifecycle' | 'browser' = 'billing',
): Pick<BillingSettings, 'appKey' | 'baseUrl'> => {
  const keyName = realm === 'browser' ? 'UOA_BROWSER_RUNTIME_APP_KEY_NESSIE' : realm === 'customer_lifecycle'
    ? 'UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE' : NESSIE_UOA_BILLING_APP_KEY_ENV
  const appKey = envValue(env, keyName)
  if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey)) throw new UoaBillingError(
    'UOA_BILLING_UNCONFIGURED', `Billing requires ${keyName}.`, 503)
  return { appKey, baseUrl: normalizeOrigin(envValue(env, 'UOA_BASE_URL') ?? DEFAULT_UOA_BASE_URL,
    'UOA_BASE_URL', envValue(env, 'NODE_ENV') !== 'production') }
}

export const uoaBillingAdministrationUrl = (env: NodeJS.ProcessEnv = process.env): string =>
  `${normalizeOrigin(envValue(env, 'UOA_BASE_URL') ?? DEFAULT_UOA_BASE_URL,
    'UOA_BASE_URL', envValue(env, 'NODE_ENV') !== 'production')}/admin/billing`

export const loadBillingSettings = (
  env: NodeJS.ProcessEnv,
  realm: 'billing' | 'customer_lifecycle' | 'browser' = 'billing',
): BillingSettings => {
  const transport = loadBillingTransportSettings(env, realm)
  const privateJwk = envValue(env, NESSIE_UOA_BILLING_ACTOR_KEY_ENV)
  if (!privateJwk) throw new UoaBillingError('UOA_BILLING_UNCONFIGURED',
    `Billing requires ${NESSIE_UOA_BILLING_ACTOR_KEY_ENV}.`, 503)
  const actorIssuer = normalizeOrigin(
    envValue(env, 'NESSIE_API_PUBLIC_URL') ?? 'http://localhost:5454',
    'NESSIE_API_PUBLIC_URL', envValue(env, 'NODE_ENV') !== 'production')
  const actor = parsePrivateActorKey(privateJwk)
  return { ...transport, actorIssuer, clientDomain: envValue(env, 'UOA_DOMAIN') ?? undefined,
    actorKey: actor.key, actorKeyId: actor.keyId }
}
