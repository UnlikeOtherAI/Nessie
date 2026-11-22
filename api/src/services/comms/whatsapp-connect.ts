import { randomUUID } from 'node:crypto'
import { exchangeWhatsAppCode, MetaGraphError, registerWhatsAppPhone, subscribeWhatsAppAccount, verifyWhatsAppPhone } from '@nessie/comms-meta'
import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret } from '@nessie/comms-connect'
import { captureCommsSourceAuthority } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import type { RouteDeps } from '../../routes/types.js'
import { canShareMailboxInTeam } from './mailbox-sharing.js'

type Graph = Parameters<typeof verifyWhatsAppPhone>[0]
export type WhatsAppAudience = 'personal' | 'team'
export class WhatsAppSetupError extends Error {
  constructor(readonly code: 'SEND_IN_PROGRESS' | 'NUMBER_IN_USE' | 'SETUP_EXPIRED' | 'PIN_REQUIRED' | 'PIN_MISMATCH' | 'TRY_LATER'
    | 'SETUP_PENDING' | 'NUMBER_UNAVAILABLE' | 'MEMBER_REQUIRED') { super(code) }
}
const Attempt = z.object({ id: z.string().uuid(), userId: z.string().uuid(), organizationId: z.string().uuid(),
  teamId: z.string().uuid(), expiresAt: z.number() })
const Proof = Attempt.extend({ phoneId: z.string().regex(/^\d+$/), businessId: z.string().regex(/^\d+$/),
  token: z.string().min(1), address: z.string().min(1) })
const membership = async (db: Parameters<typeof canShareMailboxInTeam>[0], actor: AuthorizedActionContext) => {
  if (!actor.tenant.teamId || !await canShareMailboxInTeam(db, actor)) throw new WhatsAppSetupError('MEMBER_REQUIRED')
  return { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, userId: actor.actor.actorId }
}
const readProof = <T extends z.ZodType>(deps: RouteDeps, value: string, schema: T): z.infer<T> => {
  try {
    return schema.parse(JSON.parse(openSecret(deps.encryptionKeyRing, value,
      AT_REST_SECRET_PURPOSE.whatsAppSetupProof)))
  } catch { throw new WhatsAppSetupError('SETUP_EXPIRED') }
}

const assertScope = (scope: Awaited<ReturnType<typeof membership>>, proof: z.infer<typeof Attempt>) => {
  if (scope.organizationId !== proof.organizationId || scope.teamId !== proof.teamId || scope.userId !== proof.userId
    || Date.now() >= proof.expiresAt) throw new WhatsAppSetupError('SETUP_EXPIRED')
}

export const startWhatsApp = async (deps: RouteDeps, actor: AuthorizedActionContext) => {
  const scope = await membership(deps.prisma, actor)
  const attempt = { ...scope, id: randomUUID(), expiresAt: Date.now() + 15 * 60_000 }
  return sealSecret(deps.encryptionKeyRing, JSON.stringify(attempt), AT_REST_SECRET_PURPOSE.whatsAppSetupProof)
}

export const previewWhatsApp = async (deps: RouteDeps, actor: AuthorizedActionContext, graph: Graph,
  input: { businessId: string; phoneId: string; code: string; attempt: string }) => {
  const attempt = readProof(deps, input.attempt, Attempt.strict())
  assertScope(await membership(deps.prisma, actor), attempt)
  const token = await exchangeWhatsAppCode(graph, input.code)
  const phone = await verifyWhatsAppPhone(graph, { businessId: input.businessId, phoneId: input.phoneId, token })
  const proof = { ...attempt, token, phoneId: phone.id, businessId: input.businessId, address: phone.address }
  return { address: phone.address, needsRegistration: phone.needsRegistration,
    proof: sealSecret(deps.encryptionKeyRing, JSON.stringify(proof), AT_REST_SECRET_PURPOSE.whatsAppSetupProof) }
}

/** Only the final explicit choice creates a binding. Provider registration is claimed before the network call. */
export const completeWhatsApp = async (deps: RouteDeps, actor: AuthorizedActionContext, graph: Graph,
  input: { proof: string; audience: WhatsAppAudience; pin?: string }) => {
  const proof = readProof(deps, input.proof, Proof.strict())
  const scope = await membership(deps.prisma, actor)
  assertScope(scope, proof)
  const claimed = randomUUID()
  const pending = await deps.prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'whatsapp:' + proof.phoneId}, 0))`
    assertScope(await membership(tx, actor), proof)
    const existing = await tx.commsWhatsAppConnection.findUnique({ where: { phoneId: proof.phoneId },
      select: { endpointId: true, businessId: true, subscribedAt: true, setupRetryAt: true,
        endpoint: { select: { status: true, audience: true, monitorUserId: true, organizationId: true,
          teamId: true } } } })
    if (existing) {
      if (existing.businessId !== proof.businessId || existing.endpoint.teamId !== scope.teamId
        || existing.endpoint.organizationId !== scope.organizationId || existing.endpoint.monitorUserId !== scope.userId
        || existing.endpoint.audience !== input.audience || existing.endpoint.status === 'disconnected'
        || (existing.endpointId !== proof.id && existing.subscribedAt)) throw new WhatsAppSetupError('NUMBER_IN_USE')
      if (existing.subscribedAt) return { id: existing.endpointId, active: true }
      if (existing.setupRetryAt && existing.setupRetryAt > new Date()) throw new WhatsAppSetupError('TRY_LATER')
    }
    if (!existing && await tx.commsEndpoint.count({ where: { provider: 'whatsapp', externalAccountId: proof.phoneId,
      status: { not: 'disconnected' } } })) throw new WhatsAppSetupError('NUMBER_IN_USE')
    const id = existing?.endpointId ?? proof.id
    const lease = { setupClaimId: claimed, setupRetryAt: new Date(Date.now() + 120_000) }
    const credential = sealSecret(deps.encryptionKeyRing, proof.token, AT_REST_SECRET_PURPOSE.whatsAppCredential)
    if (existing) {
      await tx.commsWhatsAppConnection.update({ where: { endpointId: id }, data: { ...lease,
        tokenCiphertext: credential } })
    } else {
      await tx.commsEndpoint.create({ data: { id, organizationId: scope.organizationId, teamId: scope.teamId,
        provider: 'whatsapp', externalAccountId: proof.phoneId, address: proof.address, label: proof.address, status: 'read_only',
        audience: input.audience, grantRequired: input.audience === 'personal',
        personalOwnerUserId: input.audience === 'personal' ? scope.userId : null, monitorUserId: scope.userId,
        monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, scope, actor), syncHealthCode: 'catching_up',
        grants: { create: { role: 'manager', userId: scope.userId, grantedByUserId: scope.userId } },
        whatsAppConnection: { create: { ...lease, businessId: proof.businessId, phoneId: proof.phoneId,
          tokenCiphertext: credential } },
      } })
    }
    return { id, active: false }
  })
  if (pending.active) return { endpointId: pending.id }
  try {
    const fresh = await verifyWhatsAppPhone(graph, proof)
    assertScope(await membership(deps.prisma, actor), proof)
    if (fresh.address !== proof.address) throw new WhatsAppSetupError('NUMBER_UNAVAILABLE')
    if (fresh.needsRegistration) {
      if (!input.pin) throw new WhatsAppSetupError('PIN_REQUIRED')
      await registerWhatsAppPhone(graph, proof.phoneId, proof.token, input.pin)
    }
    assertScope(await membership(deps.prisma, actor), proof)
    await subscribeWhatsAppAccount(graph, proof.businessId, proof.token)
    await deps.prisma.$transaction(async tx => {
      assertScope(await membership(tx, actor), proof)
      const result = await tx.commsWhatsAppConnection.updateMany({ where: { endpointId: pending.id,
        setupClaimId: claimed,
        endpoint: { status: 'read_only', audience: input.audience, monitorUserId: scope.userId } },
        data: { subscribedAt: new Date(), setupRetryAt: null, setupClaimId: null } })
      if (!result.count) throw new WhatsAppSetupError('SETUP_EXPIRED')
      await tx.commsEndpoint.update({ where: { id: pending.id }, data: { status: 'active', syncHealthCode: 'healthy',
        senderActivatedAt: new Date(), senderActivatedByUserId: scope.userId } })
    })
    return { endpointId: pending.id }
  } catch (error) {
    const limited = error instanceof MetaGraphError && error.graphCode === 133016
    const uncertain = error instanceof MetaGraphError && error.code === 'DELIVERY_UNKNOWN'
    await deps.prisma.commsWhatsAppConnection.updateMany({ where: { endpointId: pending.id, setupClaimId: claimed },
      data: { setupClaimId: null, setupRetryAt: limited ? new Date(Date.now() + 24 * 3600_000)
        : uncertain ? new Date(Date.now() + 120_000) : null } })
    if (limited) throw new WhatsAppSetupError('TRY_LATER')
    if (error instanceof MetaGraphError && error.graphCode === 133005) throw new WhatsAppSetupError('PIN_MISMATCH')
    if (error instanceof MetaGraphError) throw new WhatsAppSetupError('SETUP_PENDING')
    throw error
  }
}
