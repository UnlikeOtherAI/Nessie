import { z } from 'zod'
import { attributionFromActorContext, safeFetch, type LedgerIdentityService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

const Name = z.string().min(1)
const OpenAiModel = z.object({ provider: z.literal('openai'), model: Name,
  voices: z.array(z.object({ provider: z.literal('openai'), voice: Name }).strict()),
  transport: z.literal('/v1/voice/openai/session'), protocolVersion: z.literal('2'),
  format: z.literal('audio/pcmu'), limits: z.object({ maxResponses: z.number().int().positive(),
    maxOutputTokens: z.number().int().positive(), maxDurationSeconds: z.number().int().positive() }).strict(),
}).strict()
/** xAI bills audio minutes, so it carries formats rather than an output-token cap. */
const XaiModel = z.object({ provider: z.literal('xai'), model: Name,
  voices: z.array(z.object({ provider: z.literal('xai'), voice: Name }).strict()),
  transport: z.literal('/v1/voice/xai/session'), protocolVersion: z.literal('2'),
  formats: z.array(z.enum(['audio/pcmu', 'audio/pcm'])).min(1),
  limits: z.object({ maxResponses: z.number().int().positive(),
    maxDurationSeconds: z.number().int().positive() }).strict(),
}).strict()
const VoiceModel = z.discriminatedUnion('provider', [OpenAiModel, XaiModel])
export type VoiceSessionModel = z.infer<typeof VoiceModel>
export type VoiceSessionProvider = VoiceSessionModel['provider']
export const VoiceSessionProviderSchema = z.enum(['openai', 'xai'])

const Unavailable = z.object({ provider: z.string().min(1), reason: z.string().min(1),
  blockers: z.array(z.string()).optional() }).strict()
const Envelope = z.object({ protocolVersion: z.literal('2'), models: z.array(z.unknown()),
  unavailable: z.array(z.unknown()) }).strict()
export type TelephoneModelDiscovery = { protocolVersion: '2'; models: VoiceSessionModel[]
  unavailable: Array<z.infer<typeof Unavailable>> }

/** A provider this release does not speak is skipped, never allowed to hide the ones it does. */
export const parseVoiceDiscovery = (raw: unknown): TelephoneModelDiscovery => {
  const envelope = Envelope.parse(raw)
  const keep = <T>(items: unknown[], schema: z.ZodType<T>) => items.flatMap(item => {
    const parsed = schema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
  return { protocolVersion: '2', models: keep(envelope.models, VoiceModel),
    unavailable: keep(envelope.unavailable, Unavailable) }
}

/** The Ledger socket for a provider's persistent protocol 2 session. */
export const voiceSessionTransport = (provider: VoiceSessionProvider) =>
  provider === 'xai' ? '/v1/voice/xai/session' : '/v1/voice/openai/session'

/** Ledger alone decides which realtime model and voice can be paid for by this member. */
export const discoverTelephoneModels = async (input: {
  actorContext: AuthorizedActionContext; ledgerIdentity: LedgerIdentityService | null
  env?: NodeJS.ProcessEnv; fetchImpl?: typeof safeFetch
}): Promise<TelephoneModelDiscovery> => {
  const env = input.env ?? process.env
  const raw = env.LEDGER_PUBLIC_URL?.trim()
  const token = env.LEDGER_PROXY_TOKEN?.trim()
  if (!raw || !token || !input.ledgerIdentity) throw new Error('Telephone models are unavailable')
  const origin = new URL(raw)
  if ((env.NODE_ENV === 'production' && origin.protocol !== 'https:')
    || !['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error('Invalid Ledger origin')
  }
  const identity = await input.ledgerIdentity.requestHeaders(
    attributionFromActorContext(input.actorContext, { systemComponent: 'telephone-models' }),
    { requireUoaIdentity: true },
  )
  const headers = new Headers({ Authorization: `Bearer ${token}`, Accept: 'application/json' })
  for (const [name, value] of Object.entries(identity)) {
    if (!['x-nessie-context', 'x-uoa-delegation'].includes(name.toLowerCase()) || !value.trim()) {
      throw new Error('Invalid Ledger identity headers')
    }
    headers.set(name, value)
  }
  const response = await (input.fetchImpl ?? safeFetch)(new URL('/v1/voice/models', origin), {
    method: 'GET', headers, signal: AbortSignal.timeout(15_000),
  }, { maxRedirects: 0 })
  if (!response.ok) throw new Error('Telephone models are unavailable')
  return parseVoiceDiscovery(await response.json())
}
