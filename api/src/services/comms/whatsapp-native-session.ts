import { randomUUID } from 'node:crypto'
import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret, toEncryptionKeyRing } from '@nessie/comms-connect'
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
  await deps.prisma.commsMetaConnectSession.create({ data: {
    id: attempt.id, organizationId: attempt.organizationId, userId: attempt.userId,
    stateToken: stateToken(input.state), expiresAt: new Date(attempt.expiresAt),
    redirectUri: nativeConsentCallbackUrl(input.app),
  } })
  return sealed
}

export const pendingNativeWhatsApp = (deps: RouteDeps, state: string) =>
  deps.prisma.commsMetaConnectSession.findFirst({
    where: { stateToken: stateToken(state), status: 'pending', expiresAt: { gt: new Date() } },
    select: { redirectUri: true },
  })

export const saveNativeWhatsAppResult = async (
  deps: RouteDeps, state: string, result: z.infer<typeof WhatsAppSignupResult>,
) => {
  const receipt = randomUUID()
  const ring = toEncryptionKeyRing(deps.encryptionKeyRing)
  const saved = await deps.prisma.commsMetaConnectSession.updateMany({
    where: { stateToken: stateToken(state), status: 'pending', expiresAt: { gt: new Date() } },
    data: { status: 'authorized', discoveryCiphertext: sealSecret(ring, JSON.stringify({ ...result, receipt }), purpose),
      keyVersion: ring.activeVersion },
  })
  return saved.count === 1 ? receipt : null
}

export const claimNativeWhatsAppResult = async (
  deps: RouteDeps, actor: AuthorizedActionContext, input: { attempt: string; state: string; receipt: string },
) => {
  const attempt = await readWhatsAppAttempt(deps, actor, input.attempt)
  const where = {
    id: attempt.id, organizationId: attempt.organizationId, userId: attempt.userId,
    stateToken: stateToken(input.state), status: 'authorized' as const, expiresAt: { gt: new Date() },
  }
  const session = await deps.prisma.commsMetaConnectSession.findFirst({
    where, select: { discoveryCiphertext: true },
  })
  if (!session?.discoveryCiphertext) throw new WhatsAppSetupError('SETUP_EXPIRED')
  const plaintext = openSecret(deps.encryptionKeyRing, session.discoveryCiphertext, purpose)
  const result = StoredResult.parse(JSON.parse(plaintext))
  if (result.receipt !== input.receipt) throw new WhatsAppSetupError('SETUP_EXPIRED')
  const claimed = await deps.prisma.commsMetaConnectSession.updateMany({
    where, data: { status: 'completed', discoveryCiphertext: null },
  })
  if (claimed.count !== 1) throw new WhatsAppSetupError('SETUP_EXPIRED')
  return { code: result.code, businessId: result.businessId, phoneId: result.phoneId }
}
