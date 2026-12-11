import { z } from 'zod'

import { LedgerVoiceError, postLedgerJson, type LedgerVoiceCallInput } from './ledger-client.js'

const FishCredential = z.object({
  sessionId: z.string().regex(/^pd_[a-f0-9]{32}$/),
  accessToken: z.string().regex(/^ek-fish-[A-Za-z0-9_-]+$/).max(2048),
  newSessionExpiresAt: z.string().datetime({ offset: true }),
})

export async function mintFishVoice(input: LedgerVoiceCallInput & {
  callId: string
  origin: string | undefined
  maxDurationMs: number
}) {
  if (!input.origin || input.maxDurationMs < 60_000) {
    throw new LedgerVoiceError('VOICE_FISH_UNAVAILABLE', 'Fish calling requires a browser origin and a one-minute call allowance.', 409)
  }
  const durationSeconds = Math.min(1800, Math.floor(input.maxDurationMs / 1000))
  const response = await postLedgerJson({
    ...input, path: '/v1/fish/live-token', systemComponent: 'voice-call',
    body: { callId: input.callId, origin: input.origin, durationSeconds },
  })
  const parsed = FishCredential.safeParse(response)
  const expiry = parsed.success ? Date.parse(parsed.data.newSessionExpiresAt) : 0
  const now = Date.now()
  if (!parsed.success || expiry <= now || expiry > now + 65_000) {
    throw new LedgerVoiceError('VOICE_LEDGER_RESPONSE_INVALID', 'Ledger returned an invalid Fish call credential.')
  }
  return { ...parsed.data, durationMs: durationSeconds * 1000 }
}

export async function fishCallingConfigured(input: LedgerVoiceCallInput, origin: string | undefined) {
  if (!origin || !input.ledgerIdentity || !input.actorContext.actionContext.uoaIdentity) return false
  try {
    const response = await postLedgerJson({
      ...input, path: '/v1/fish/call-availability', systemComponent: 'voice-call',
      body: { origin }, acceptedStatuses: [403, 404],
    })
    return z.object({ configured: z.boolean() }).parse(response).configured
  } catch (error) {
    // Ledger revisions predating Fish do not publish a readiness route.
    if (error instanceof LedgerVoiceError && [403, 404].includes(error.status)) return false
    throw error
  }
}
