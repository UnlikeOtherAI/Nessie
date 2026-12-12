import { z } from 'zod'
import { attributionFromActorContext, safeFetch, type LedgerIdentityService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

const VoiceModel = z.object({ provider: z.literal('openai'), model: z.string().min(1),
  voices: z.array(z.object({ provider: z.literal('openai'), voice: z.string().min(1) }).strict()),
  transport: z.literal('/v1/voice/openai/session'), protocolVersion: z.literal('2'),
  format: z.literal('audio/pcmu'), limits: z.object({ maxResponses: z.number().int().positive(),
    maxOutputTokens: z.number().int().positive(), maxDurationSeconds: z.number().int().positive() }).strict(),
}).strict()
const Discovery = z.object({ protocolVersion: z.literal('2'), models: z.array(VoiceModel),
  unavailable: z.array(z.object({ provider: z.enum(['gemini', 'inception']),
    reason: z.string().min(1), blockers: z.array(z.string()).optional() }).strict()),
}).strict()
export type TelephoneModelDiscovery = z.infer<typeof Discovery>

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
  return Discovery.parse(await response.json())
}
