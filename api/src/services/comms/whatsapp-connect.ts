import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { parseWhatsAppConnection, serializeWhatsAppConnection } from '@nessie/db'
import { exchangeWhatsAppCode, MetaGraphError, registerWhatsAppPhone, subscribeWhatsAppAccount, verifyWhatsAppPhone } from '@nessie/comms-meta'
import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret } from '@nessie/comms-connect'
import { captureCommsSourceAuthority } from '@nessie/team-admin'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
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
  teamId: z.string().uuid(), expiresAt: z.number(), audience: z.enum(['personal', 'team']).optional() })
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

export const prepareWhatsAppAttempt = async (
  deps: RouteDeps, actor: AuthorizedActionContext, audience?: WhatsAppAudience,
) => {
  const scope = await membership(deps.prisma, actor)
  const attempt = { ...scope, id: randomUUID(), expiresAt: Date.now() + 15 * 60_000, audience }
  const sealed = sealSecret(deps.encryptionKeyRing, JSON.stringify(attempt), AT_REST_SECRET_PURPOSE.whatsAppSetupProof)
  return { attempt, sealed }
}

export const startWhatsApp = async (deps: RouteDeps, actor: AuthorizedActionContext) =>
  (await prepareWhatsAppAttempt(deps, actor)).sealed

export const readWhatsAppAttempt = async (deps: RouteDeps, actor: AuthorizedActionContext, value: string) => {
  const attempt = readProof(deps, value, Attempt.strict())
  assertScope(await membership(deps.prisma, actor), attempt)
  return attempt
}

export const previewWhatsApp = async (deps: RouteDeps, actor: AuthorizedActionContext, graph: Graph,
  input: { businessId: string; phoneId: string; code: string; attempt: string }) => {
  const attempt = await readWhatsAppAttempt(deps, actor, input.attempt)
  const token = await exchangeWhatsAppCode(graph, input.code)
  const phone = await verifyWhatsAppPhone(graph, { businessId: input.businessId, phoneId: input.phoneId, token })
  const proof = { ...attempt, token, phoneId: phone.id, businessId: input.businessId, address: phone.address }
  return { address: phone.address, needsRegistration: phone.needsRegistration,
    proof: sealSecret(deps.encryptionKeyRing, JSON.stringify(proof), AT_REST_SECRET_PURPOSE.whatsAppSetupProof) }
}

const findBinding = async (tx: Prisma.TransactionClient, phoneId: string) => {
  const endpoint = await tx.commsEndpoint.findUnique({
    where: { whatsappPhoneId: phoneId },
    select: {
      id: true,
      whatsappConnection: true,
      status: true,
      audience: true,
      monitorUserId: true,
      organizationId: true,
      teamId: true,
      syncHealthCode: true,
    },
  })
  const conn = parseWhatsAppConnection(endpoint?.whatsappConnection)
  if (!endpoint || !conn) return null
  return {
    endpointId: endpoint.id,
    businessId: conn.businessId,
    phoneId: conn.phoneId,
    tokenCiphertext: conn.tokenCiphertext,
    subscribedAt: conn.subscribedAt,
    setupClaimId: conn.setupClaimId,
    setupRetryAt: conn.setupRetryAt,
    endpoint: {
      status: endpoint.status,
      audience: endpoint.audience,
      monitorUserId: endpoint.monitorUserId,
      organizationId: endpoint.organizationId,
      teamId: endpoint.teamId,
      syncHealthCode: endpoint.syncHealthCode,
    },
  }
}

type Binding = NonNullable<Awaited<ReturnType<typeof findBinding>>>
type Choice = { id: string; businessId: string; audience: WhatsAppAudience }

/**
 * Whether this attempt may continue on a number already bound here, and whether it reconnects it. The
 * member who connected it finishes an unfinished setup. A disconnected number, or one whose token Meta
 * refused, is reconnected onto its own channel, keeping its team, audience and history. An
 * administrator of the team may finish or reconnect a Team number too, and watches it from then on. Any
 * other binding is somebody else's, and says only that the number is already connected.
 */
const reconnects = (existing: Binding, actor: AuthorizedActionContext,
  scope: Awaited<ReturnType<typeof membership>>, attempt: Choice) => {
  const { endpoint } = existing
  const lost = endpoint.status === 'disconnected' || endpoint.syncHealthCode === 'provider_needs_reauthorization'
  const takeover = endpoint.monitorUserId !== scope.userId
  const admin = endpoint.audience === 'team' && isAdminActor(actor) && (lost || !existing.subscribedAt)
  if (existing.businessId !== attempt.businessId || endpoint.teamId !== scope.teamId || (takeover && !admin)
    || endpoint.organizationId !== scope.organizationId || endpoint.audience !== attempt.audience
    || (!lost && existing.endpointId !== attempt.id && existing.subscribedAt)) throw new WhatsAppSetupError('NUMBER_IN_USE')
  return lost || takeover
}

/** Only the final explicit choice creates a binding. Provider registration is claimed before the network call. */
export const completeWhatsApp = async (deps: RouteDeps, actor: AuthorizedActionContext, graph: Graph,
  input: { proof: string; audience: WhatsAppAudience; pin?: string }) => {
  const proof = readProof(deps, input.proof, Proof.strict())
  const scope = await membership(deps.prisma, actor)
  assertScope(scope, proof)
  if (proof.audience && proof.audience !== input.audience) throw new WhatsAppSetupError('SETUP_EXPIRED')
  const claimed = randomUUID()
  const pending = await deps.prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'whatsapp:' + proof.phoneId}, 0))`
    assertScope(await membership(tx, actor), proof)
    const existing = await findBinding(tx, proof.phoneId)
    if (existing) await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${existing.endpointId}::uuid FOR UPDATE`
    const reconnecting = existing ? reconnects(existing, actor, scope, { ...proof, audience: input.audience }) : false
    if (existing?.subscribedAt && !reconnecting) return { id: existing.endpointId, active: true }
    if (existing?.setupRetryAt && existing.setupRetryAt > new Date()) throw new WhatsAppSetupError('TRY_LATER')
    if (!existing && await tx.commsEndpoint.count({ where: { provider: 'whatsapp', externalAccountId: proof.phoneId,
      status: { not: 'disconnected' } } })) throw new WhatsAppSetupError('NUMBER_IN_USE')
    const id = existing?.endpointId ?? proof.id
    const lease = { setupClaimId: claimed, setupRetryAt: new Date(Date.now() + 120_000) }
    const credential = sealSecret(deps.encryptionKeyRing, proof.token, AT_REST_SECRET_PURPOSE.whatsAppCredential)
    if (existing) {
      await tx.commsEndpoint.update({
        where: { id },
        data: {
          whatsappConnection: serializeWhatsAppConnection({
            businessId: existing.businessId,
            phoneId: existing.phoneId,
            tokenCiphertext: credential,
            subscribedAt: reconnecting ? null : existing.subscribedAt,
            setupClaimId: lease.setupClaimId,
            setupRetryAt: lease.setupRetryAt,
          }),
        },
      })
    }
    if (existing && reconnecting) {
      // A fresh decision by whoever reconnects; replies and agents wait for Meta to confirm the number again.
      await tx.commsEndpoint.update({ where: { id }, data: {
        ...(existing.endpoint.status === 'disconnected' ? { status: 'read_only' as const } : {}),
        monitorUserId: scope.userId, monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, scope, actor),
        monitorAuthorityRevision: { increment: 1 },
      } })
      await tx.commsEndpointGrant.upsert({ where: { endpointId_userId: { endpointId: id, userId: scope.userId } },
        create: { endpointId: id, role: 'manager', userId: scope.userId, grantedByUserId: scope.userId },
        update: { role: 'manager' } })
    } else if (!existing) {
      await tx.commsEndpoint.create({ data: { id, organizationId: scope.organizationId, teamId: scope.teamId,
        provider: 'whatsapp', externalAccountId: proof.phoneId, address: proof.address, label: proof.address, status: 'read_only',
        audience: input.audience, grantRequired: input.audience === 'personal',
        personalOwnerUserId: input.audience === 'personal' ? scope.userId : null, monitorUserId: scope.userId,
        monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, scope, actor), syncHealthCode: 'catching_up',
        whatsappPhoneId: proof.phoneId,
        whatsappConnection: serializeWhatsAppConnection({
          businessId: proof.businessId,
          phoneId: proof.phoneId,
          tokenCiphertext: credential,
          subscribedAt: null,
          setupClaimId: lease.setupClaimId,
          setupRetryAt: lease.setupRetryAt,
        }),
        grants: { create: { role: 'manager', userId: scope.userId, grantedByUserId: scope.userId } },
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
      // The number's lock orders this against a disconnect of the same number; the channel's row is locked
      // before its connection's, in the order a refused send's health claim takes them.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'whatsapp:' + proof.phoneId}, 0))`
      await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${pending.id}::uuid FOR UPDATE`
      assertScope(await membership(tx, actor), proof)
      // A number Meta stopped accepting keeps receiving while it is reconnected, so it may still be active.
      const ep = await tx.commsEndpoint.findFirst({
        where: {
          id: pending.id,
          status: { in: ['read_only', 'active'] },
          audience: input.audience,
          monitorUserId: scope.userId,
        },
        select: { whatsappConnection: true },
      })
      const conn = parseWhatsAppConnection(ep?.whatsappConnection)
      if (!conn || conn.setupClaimId !== claimed) throw new WhatsAppSetupError('SETUP_EXPIRED')
      await tx.commsEndpoint.update({
        where: { id: pending.id },
        data: {
          status: 'active',
          syncHealthCode: 'healthy',
          senderActivatedAt: new Date(),
          senderActivatedByUserId: scope.userId,
          whatsappConnection: serializeWhatsAppConnection({
            ...conn,
            subscribedAt: new Date(),
            setupRetryAt: null,
            setupClaimId: null,
          }),
        },
      })
    })
    return { endpointId: pending.id }
  } catch (error) {
    const limited = error instanceof MetaGraphError && error.graphCode === 133016
    const uncertain = error instanceof MetaGraphError && error.code === 'DELIVERY_UNKNOWN'
    const retryAt = limited ? new Date(Date.now() + 24 * 3600_000)
      : uncertain ? new Date(Date.now() + 120_000) : null
    await deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${pending.id}::uuid FOR UPDATE`
      const ep = await tx.commsEndpoint.findUnique({ where: { id: pending.id }, select: { whatsappConnection: true } })
      const conn = parseWhatsAppConnection(ep?.whatsappConnection)
      if (!conn || conn.setupClaimId !== claimed) return
      await tx.commsEndpoint.update({
        where: { id: pending.id },
        data: {
          whatsappConnection: serializeWhatsAppConnection({
            ...conn,
            setupClaimId: null,
            setupRetryAt: retryAt,
          }),
        },
      })
    })
    if (limited) throw new WhatsAppSetupError('TRY_LATER')
    if (error instanceof MetaGraphError && error.graphCode === 133005) throw new WhatsAppSetupError('PIN_MISMATCH')
    if (error instanceof MetaGraphError) throw new WhatsAppSetupError('SETUP_PENDING')
    throw error
  }
}
