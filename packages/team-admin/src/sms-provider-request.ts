import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'

export type SmsProviderConfig = {
  accountSid: string
  region?: 'us1' | 'ie1'
  us1?: { apiKeySid: string; apiKeySecret: string; webhookAuthToken: string }
  apiKeySid: string
  apiKeySecret: string
  webhookAuthToken: string
}

export class SmsProviderError extends Error {
  constructor(readonly code: string, readonly uncertain = false) {
    super('SMS provider operation unavailable')
    this.name = 'SmsProviderError'
  }
}

export type SmsProviderTransport = typeof safeFetch
export type SmsProviderContext = {
  config: SmsProviderConfig
  fetchImpl: SmsProviderTransport
}
export type SmsProviderHost = 'api' | 'api-messaging' | 'api-voice' | 'routes' | 'numbers'
  | 'numbers-upload' | 'pricing' | 'messaging' | 'lookups' | 'voice'

/** Fixed provider origins; redirects must never carry the account credential elsewhere. */
export const smsProviderRequest = async (
  context: SmsProviderContext,
  host: SmsProviderHost,
  path: string,
  input: { method?: 'GET' | 'POST' | 'DELETE'; fields?: Record<string, string>; multipart?: FormData;
    expectedStatus?: number } = {},
): Promise<unknown> => {
  const method = input.method ?? 'GET'
  const regional = host === 'api-messaging' || host === 'api-voice'
    || host === 'messaging' || host === 'lookups'
  const region = context.config.region ?? 'us1'
  if (region !== 'us1' && region !== 'ie1') throw new SmsProviderError('REGION_UNSUPPORTED')
  const credentials = region === 'ie1' && !regional ? context.config.us1 : context.config
  if (!credentials) throw new SmsProviderError('US1_CONTROL_PLANE_UNCONFIGURED')
  if (region === 'ie1' && !regional && credentials.apiKeySid === context.config.apiKeySid) {
    throw new SmsProviderError('REGIONAL_CREDENTIALS_REUSED')
  }
  const service = host === 'api-messaging' || host === 'api-voice' ? 'api' : host
  if (host === 'api-voice' && !(
    /^\/2010-04-01\/Accounts\/AC[a-fA-F0-9]{32}\/Calls(?:\/CA[a-fA-F0-9]{32})?\.json$/.test(path)
    || (method === 'GET' && /^\/2010-04-01\/Accounts\/AC[a-fA-F0-9]{32}\/Calls\.json\?ParentCallSid=CA[a-fA-F0-9]{32}&PageSize=20$/.test(path))
    || /^\/2010-04-01\/Accounts\/AC[a-fA-F0-9]{32}\/IncomingPhoneNumbers\/PN[a-fA-F0-9]{32}\.json$/.test(path)
  )) {
    throw new SmsProviderError('REGION_ROUTE_INVALID')
  }
  if (host === 'voice' && !(
    (method === 'GET' && /^\/v1\/DialingPermissions\/Countries\/[A-Z]{2}$/.test(path))
    || (method === 'POST' && path === '/v1/DialingPermissions/BulkCountryUpdates')
  )) throw new SmsProviderError('REGION_ROUTE_INVALID')
  const origin = regional && region === 'ie1' ? `https://${service}.dublin.ie1.twilio.com`
    : `https://${service}.twilio.com`
  // A global operation must never accidentally send an SMS payload to US1.
  if (!regional && /\/Messages(?:[/.?]|$)/.test(path)) throw new SmsProviderError('REGION_ROUTE_INVALID')
  let response: Response
  try {
    response = await context.fetchImpl(`${origin}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: 'Basic ' + Buffer.from(
          `${credentials.apiKeySid}:${credentials.apiKeySecret}`,
        ).toString('base64'),
        ...(!input.multipart && input.fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(input.multipart ? { body: input.multipart }
        : input.fields ? { body: new URLSearchParams(input.fields) } : {}),
    })
  } catch {
    throw new SmsProviderError('TRANSPORT_UNAVAILABLE', method !== 'GET')
  }
  if (response.ok && input.expectedStatus !== undefined && response.status !== input.expectedStatus) {
    throw new SmsProviderError('INVALID_RESPONSE', method !== 'GET')
  }
  if (response.status === 204) return null
  let body: unknown
  try { body = await response.json() } catch {
    throw new SmsProviderError('INVALID_RESPONSE', method !== 'GET')
  }
  if (!response.ok) {
    const code = z.object({ code: z.number().int() }).safeParse(body)
    throw new SmsProviderError(code.success ? `TWILIO_${code.data.code}` : 'PROVIDER_REFUSED',
      method !== 'GET' && response.status >= 500)
  }
  return body
}

export const SmsCountryCode = z.string().regex(/^[A-Z]{2}$/)
export const SmsE164 = z.string().regex(/^\+[1-9]\d{6,14}$/)
/** Twilio can deliver texts from phone numbers, short codes, or one-way branded sender names. */
export const SmsInboundSender = z.union([SmsE164, z.string().regex(/^\d{3,8}$/),
  z.string().min(1).max(11).regex(/^(?=.*[A-Za-z])[A-Za-z0-9 +_&.-]+$/)])
export const smsSid = (prefix: string) => z.string().regex(new RegExp(`^${prefix}[a-fA-F0-9]{32}$`))

/** A successful mutation with an unreadable receipt may already have acted. */
export const parseSmsMutation = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new SmsProviderError('INVALID_RESPONSE', true)
  return parsed.data
}
