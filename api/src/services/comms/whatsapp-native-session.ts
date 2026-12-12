import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret, toEncryptionKeyRing } from '@nessie/comms-connect'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import { z } from 'zod'
import type { RouteDeps } from '../../routes/types.js'
import { prepareWhatsAppAttempt, readWhatsAppAttempt, WhatsAppSetupError, type WhatsAppAudience } from './whatsapp-connect.js'

export const WHATSAPP_NATIVE_STATE_PREFIX = 'whatsapp:'
const stateToken = (state: string) => WHATSAPP_NATIVE_STATE_PREFIX + state
const purpose = AT_REST_SECRET_PURPOSE.commsMetaDiscovery
export const WhatsAppSignupResult = z.object({
  businessId: z.string().regex(/^\d{1,32}$/),
  phoneId: z.string().regex(/^\d{1,32}$/),
  code: z.string().min(1).max(8192),
}).strict()
const StoredResult = WhatsAppSignupResult.extend({ receipt: z.string().uuid() })

export const startNativeWhatsApp = async (
  deps: RouteDeps, actor: AuthorizedActionContext,
  input: { app: 'nessie' | 'family'; state: string; audience: WhatsAppAudience },
) => {
  const { attempt, sealed } = await prepareWhatsAppAttempt(deps, actor, input.audience)
  // The existing Meta session sweep expires abandoned browser results too.
  const redirectUri = nativeConsentCallbackUrl(input.app)
  await deps.prisma.ephemeralAuthToken.create({ data: {
    kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
    lookupKey: stateToken(input.state),
    subjectId: attempt.id,
    organizationId: attempt.organizationId,
    userId: attempt.userId,
    keyVersion: 'legacy',
    expiresAt: new Date(attempt.expiresAt),
    payload: {
      id: attempt.id,
      redirectUri,
      status: 'pending',
      failureCode: null,
      updatedAt: new Date().toISOString(),
    },
  } })
  return sealed
}

export const pendingNativeWhatsApp = async (deps: RouteDeps, state: string) => {
  const row = await deps.prisma.ephemeralAuthToken.findFirst({
    where: {
      kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
      lookupKey: stateToken(state),
      expiresAt: { gt: new Date() },
      payload: { path: ['status'], equals: 'pending' },
    },
    select: { payload: true },
  })
  if (!row) return null
  const payload = (row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload))
    ? row.payload as Record<string, unknown>
    : {}
  return typeof payload.redirectUri === 'string' ? { redirectUri: payload.redirectUri } : null
}

export const saveNativeWhatsAppResult = async (
  deps: RouteDeps, state: string, result: z.infer<typeof WhatsAppSignupResult>,
) => {
  const receipt = randomUUID()
  const ring = toEncryptionKeyRing(deps.encryptionKeyRing)
  const existing = await deps.prisma.ephemeralAuthToken.findUnique({
    where: {
      kind_lookupKey: {
        kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
        lookupKey: stateToken(state),
      },
    },
    select: { payload: true },
  })
  const prevPayload = (existing?.payload && typeof existing.payload === 'object' && !Array.isArray(existing.payload))
    ? existing.payload as Record<string, unknown>
    : {}
  const saved = await deps.prisma.ephemeralAuthToken.updateMany({
    where: {
      kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
      lookupKey: stateToken(state),
      expiresAt: { gt: new Date() },
      payload: { path: ['status'], equals: 'pending' },
    },
    data: {
      secretCiphertext: sealSecret(ring, JSON.stringify({ ...result, receipt }), purpose),
      keyVersion: ring.activeVersion,
      payload: { ...prevPayload, status: 'authorized', updatedAt: new Date().toISOString() } as Prisma.InputJsonValue,
    },
  })
  return saved.count === 1 ? receipt : null
}

export const claimNativeWhatsAppResult = async (
  deps: RouteDeps, actor: AuthorizedActionContext, input: { attempt: string; state: string; receipt: string },
) => {
  const attempt = await readWhatsAppAttempt(deps, actor, input.attempt)
  const where = {
    kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
    lookupKey: stateToken(input.state),
    subjectId: attempt.id,
    organizationId: attempt.organizationId,
    userId: attempt.userId,
    consumedAt: null,
    expiresAt: { gt: new Date() },
    payload: { path: ['status'], equals: 'authorized' },
  }
  const session = await deps.prisma.ephemeralAuthToken.findFirst({
    where, select: { secretCiphertext: true, payload: true },
  })
  if (!session?.secretCiphertext) throw new WhatsAppSetupError('SETUP_EXPIRED')
  const plaintext = openSecret(deps.encryptionKeyRing, session.secretCiphertext, purpose)
  const result = StoredResult.parse(JSON.parse(plaintext))
  if (result.receipt !== input.receipt) throw new WhatsAppSetupError('SETUP_EXPIRED')
  const prevPayload = (session.payload && typeof session.payload === 'object' && !Array.isArray(session.payload))
    ? session.payload as Record<string, unknown>
    : {}
  const now = new Date()
  const claimed = await deps.prisma.ephemeralAuthToken.updateMany({
    where,
    data: {
      consumedAt: now,
      secretCiphertext: null,
      payload: { ...prevPayload, status: 'completed', updatedAt: now.toISOString() } as Prisma.InputJsonValue,
    },
  })
  if (claimed.count !== 1) throw new WhatsAppSetupError('SETUP_EXPIRED')
  return { code: result.code, businessId: result.businessId, phoneId: result.phoneId }
}
