import { z } from 'zod'
import { BILLING_VOICE_PATHS, type BillingVoiceClaimRequestV1,
  type BillingVoiceQuoteRequestV1, type BillingVoiceReadRequestV1,
  type BillingVoiceReceiptRequestV1, type BillingVoiceReleaseRequestV1,
  type BillingVoiceReserveRequestV1, type BillingVoiceStreamRequestV1 }
  from '@unlikeotherai/billing-statement-protocol'
import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import { invalidUoaBillingResponse, readUoaBillingJson, UoaBillingError,
  uoaBillingRefusal } from '../../uoa-billing-errors.js'

const Id = z.string().min(1).max(160)
const E164 = z.string().regex(/^\+[1-9][0-9]{6,14}$/)
const Credits = z.string().regex(/^\d+(?:\.\d+)?$/)
const StreamTariff = z.object({ currency: z.literal('USD'), price_per_minute: Credits,
  customer_price_per_minute: Credits, rounding_seconds: z.literal(60),
  max_streams: z.literal(1), disclosure_version: Id,
  basis: z.literal('nessie_duration_rounded_minute') }).strict()
const Quote = z.object({ id: Id, grant_id: Id, from: E164, to: E164,
  direction: z.enum(['inbound', 'outbound']), max_duration_seconds: z.number().int().min(1).max(14400),
  reserved_credits: Credits, expires_at: z.string().datetime(),
  stream_tariff: StreamTariff.nullable() }).strict()
const Reservation = z.object({ reservation_id: Id, dispatch_id: Id,
  state: z.enum(['reserved', 'dispatching', 'uncertain', 'settled', 'released', 'reconciliation']),
  dispatch_token: Id.nullable(), reserved_credits: Credits, consumed_credits: Credits.nullable(),
  call_sid: z.string().regex(/^CA[a-fA-F0-9]{32}$/).nullable(),
  max_duration_seconds: z.number().int().min(1).max(14400),
  claim_expires_at: z.string().datetime() }).strict()
const BillingOrigin = z.object({ subject: Id, token_version: z.number().int().min(0),
  organisation_id: Id, team_id: Id, expires_at: z.string().datetime() }).strict()
export const VoiceGrantSchema = z.object({ id: Id, number_id: Id, allocation_id: Id, delegate_id: Id,
  direction: z.enum(['inbound', 'outbound']), purpose: z.enum(['agent_call', 'human_transfer']),
  max_duration_seconds: z.number().int().min(1).max(14400),
  max_concurrent_calls: z.number().int().min(1).max(20),
  destinations: z.array(E164).max(100), state: z.enum(['active', 'revoked']),
  billing_origin: BillingOrigin.nullable() }).strict()

type RuntimePath = Exclude<typeof BILLING_VOICE_PATHS[keyof typeof BILLING_VOICE_PATHS],
  typeof BILLING_VOICE_PATHS.grant>
type Deps = { env?: NodeJS.ProcessEnv; fetchImpl?: PinnedFetch; resolveHost?: ResolveHost }

/** The machine credential only reaches UOA's Voice runtime routes; grant creation uses a live human actor. */
export const uoaVoiceBilling = (deps: Deps = {}) => {
  const env = deps.env ?? process.env
  const key = env.NESSIE_UOA_VOICE_RUNTIME_APP_KEY?.trim()
  if (!key || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(key)) {
    throw new UoaBillingError('UOA_BILLING_UNCONFIGURED',
      'A Nessie voice runtime app key is required.', 503)
  }
  let base: URL
  try {
    base = new URL(env.UOA_BASE_URL?.trim() || 'https://authentication.unlikeotherai.com')
  } catch {
    throw new UoaBillingError('UOA_BILLING_UNCONFIGURED', 'Invalid UOA origin.', 503)
  }
  if (base.username || base.password || base.pathname !== '/' || base.search || base.hash
    || (env.NODE_ENV === 'production' && base.protocol !== 'https:')
    || !['http:', 'https:'].includes(base.protocol)) {
    throw new UoaBillingError('UOA_BILLING_UNCONFIGURED', 'Invalid UOA origin.', 503)
  }
  const post = async (path: RuntimePath, body: object) => {
    const url = new URL(path, base)
    if (url.origin !== base.origin || url.pathname !== path || url.search || url.hash) {
      throw new UoaBillingError('UOA_BILLING_ACTION_INVALID', 'Invalid Voice billing path.', 502)
    }
    let response: Response
    try {
      response = await safeFetch(url, { method: 'POST', headers: {
        Accept: 'application/json', 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
        'X-UOA-App-Key': key,
      }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) }, {
        fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, maxRedirects: 0,
      })
    } catch {
      throw new UoaBillingError('UOA_BILLING_UPSTREAM_REJECTED',
        'Voice billing is temporarily unavailable.', 503)
    }
    if (!response.ok) throw await uoaBillingRefusal(response, path)
    return readUoaBillingJson(response)
  }
  const reservation = async (path: RuntimePath, body: BillingVoiceReadRequestV1) => {
    const parsed = Reservation.safeParse(await post(path, body))
    if (!parsed.success || parsed.data.dispatch_id !== body.dispatch_id) {
      return invalidUoaBillingResponse('a mismatched Voice reservation')
    }
    return parsed.data
  }
  return {
    grantRead: async (body: { product: string; grant_id: string }) => {
      const parsed = VoiceGrantSchema.safeParse(await post(BILLING_VOICE_PATHS.grantRead, body))
      if (!parsed.success || parsed.data.id !== body.grant_id) {
        return invalidUoaBillingResponse('a mismatched Voice grant')
      }
      const origin = parsed.data.billing_origin
      if (parsed.data.state === 'active' && (!origin || Date.parse(origin.expires_at) <= Date.now()
        || Date.parse(origin.expires_at) > Date.now() + 60_000)) {
        return invalidUoaBillingResponse('an expired or missing Voice billing origin')
      }
      if (parsed.data.state === 'revoked' && origin) {
        return invalidUoaBillingResponse('a revoked Voice grant with billing authority')
      }
      return parsed.data
    },
    grantRevoke: async (body: { product: string; grant_id: string }) => {
      const parsed = VoiceGrantSchema.safeParse(await post(BILLING_VOICE_PATHS.grantRevoke, body))
      if (!parsed.success || parsed.data.id !== body.grant_id || parsed.data.state !== 'revoked'
        || parsed.data.billing_origin) {
        return invalidUoaBillingResponse('an invalid Voice grant revocation')
      }
      return parsed.data
    },
    quote: async (body: BillingVoiceQuoteRequestV1) => {
      const parsed = Quote.safeParse(await post(BILLING_VOICE_PATHS.quote, body))
      if (!parsed.success || parsed.data.grant_id !== body.grant_id
        || parsed.data.from !== body.from || parsed.data.to !== body.to
        || parsed.data.max_duration_seconds !== body.max_duration_seconds
        || (body.media_stream === true && !parsed.data.stream_tariff)
        || (body.media_stream !== true && parsed.data.stream_tariff !== null)
        || Date.parse(parsed.data.expires_at) <= Date.now()) {
        return invalidUoaBillingResponse('a mismatched Voice quote')
      }
      return parsed.data
    },
    reserve: async (body: BillingVoiceReserveRequestV1) =>
      reservation(BILLING_VOICE_PATHS.reserve, body),
    read: async (body: BillingVoiceReadRequestV1) =>
      reservation(BILLING_VOICE_PATHS.read, body),
    claim: async (body: BillingVoiceClaimRequestV1) =>
      reservation(BILLING_VOICE_PATHS.claim, body),
    receipt: async (body: BillingVoiceReceiptRequestV1) =>
      reservation(BILLING_VOICE_PATHS.receipt, body),
    stream: async (body: BillingVoiceStreamRequestV1) => {
      const parsed = Reservation.safeParse(await post(BILLING_VOICE_PATHS.stream, body))
      if (!parsed.success || parsed.data.dispatch_id !== body.dispatch_id
        || parsed.data.call_sid !== body.call_sid) {
        return invalidUoaBillingResponse('a mismatched Voice stream reservation')
      }
      return parsed.data
    },
    release: async (body: BillingVoiceReleaseRequestV1) =>
      reservation(BILLING_VOICE_PATHS.release, body),
  }
}
