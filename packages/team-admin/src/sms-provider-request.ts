import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'

export type SmsProviderConfig = {
  accountSid: string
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
export type SmsProviderHost = 'api' | 'numbers' | 'numbers-upload' | 'pricing' | 'messaging' | 'lookups'

/** Fixed provider origins; redirects must never carry the account credential elsewhere. */
export const smsProviderRequest = async (
  context: SmsProviderContext,
  host: SmsProviderHost,
  path: string,
  input: { method?: 'GET' | 'POST' | 'DELETE'; fields?: Record<string, string>; multipart?: FormData;
    expectedStatus?: number } = {},
): Promise<unknown> => {
  const method = input.method ?? 'GET'
  let response: Response
  try {
    response = await context.fetchImpl(`https://${host}.twilio.com${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: 'Basic ' + Buffer.from(
          `${context.config.apiKeySid}:${context.config.apiKeySecret}`,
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
export const smsSid = (prefix: string) => z.string().regex(new RegExp(`^${prefix}[a-fA-F0-9]{32}$`))

/** A successful mutation with an unreadable receipt may already have acted. */
export const parseSmsMutation = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new SmsProviderError('INVALID_RESPONSE', true)
  return parsed.data
}
