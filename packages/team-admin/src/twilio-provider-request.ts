import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'

/** Provider errors carry only a fixed code, never a response containing credentials or messages. */
export class TwilioProviderError extends Error {
  constructor(readonly code: string, readonly uncertain = false) {
    super('Twilio provider operation unavailable')
    this.name = 'TwilioProviderError'
  }
}

type RequestBody = { fields?: Record<string, string>; multipart?: never; json?: never }
  | { multipart: FormData; fields?: never; json?: never }
  | { json: Record<string, unknown>; fields?: never; multipart?: never }

const services = ['api', 'routes', 'numbers', 'numbers-upload', 'pricing', 'messaging', 'lookups', 'voice']
const providerOrigins = new Set(services.flatMap(service => [
  `https://${service}.twilio.com`, `https://${service}.dublin.ie1.twilio.com`,
]))
providerOrigins.add('https://content.twilio.com')

/** Callers select the fixed service/region and path; no customer-provided origin is accepted. */
export const twilioProviderRequest = async (input: {
  origin: string
  path: string
  username: string
  password: string
  fetchImpl?: typeof safeFetch
  method?: 'GET' | 'POST' | 'DELETE'
  expectedStatus?: number
  signal?: AbortSignal
} & RequestBody): Promise<unknown> => {
  if (!providerOrigins.has(input.origin)
    || !input.path.startsWith('/') || input.path.startsWith('//') || /[\r\n#\\]/.test(input.path)) {
    throw new TwilioProviderError('REGION_ROUTE_INVALID')
  }
  const method = input.method ?? 'GET'
  const contentType = input.json ? 'application/json'
    : input.fields ? 'application/x-www-form-urlencoded' : null
  let response: Response
  try {
    response = await (input.fetchImpl ?? safeFetch)(`${input.origin}${input.path}`, {
      method, redirect: 'error', signal: input.signal
        ? AbortSignal.any([AbortSignal.timeout(30_000), input.signal]) : AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${input.username}:${input.password}`).toString('base64')}`,
        ...(contentType ? { 'Content-Type': contentType } : {}),
      },
      ...(input.multipart ? { body: input.multipart }
        : input.json ? { body: JSON.stringify(input.json) }
          : input.fields ? { body: new URLSearchParams(input.fields) } : {}),
    })
  } catch {
    throw new TwilioProviderError('TRANSPORT_UNAVAILABLE', method !== 'GET')
  }
  if (response.ok && input.expectedStatus !== undefined && response.status !== input.expectedStatus) {
    throw new TwilioProviderError('INVALID_RESPONSE', method !== 'GET')
  }
  if (response.status === 204) return null
  let body: unknown
  try { body = await response.json() } catch {
    throw new TwilioProviderError('INVALID_RESPONSE', method !== 'GET')
  }
  if (!response.ok) {
    const code = z.object({ code: z.number().int() }).safeParse(body)
    throw new TwilioProviderError(code.success ? `TWILIO_${code.data.code}` : 'PROVIDER_REFUSED',
      method !== 'GET' && response.status >= 500)
  }
  return body
}
