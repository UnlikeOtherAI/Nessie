import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient, type CommsWhatsAppConnectSession } from '@prisma/client'
import type { AuthorizedActionContext, WhatsAppConnectInput, WhatsAppConnectView } from '@nessie/schemas'
import { MetaGraphError, type WhatsAppSignupVerifier } from '@nessie/comms-meta'
import { captureWhatsAppManager, WhatsAppConnectError, type WhatsAppConnectScope } from './whatsapp-connect-authority.js'

const TTL_MS = 15 * 60_000
export const whatsappCapabilityHash = (token: string) => createHash('sha256').update(token).digest('hex')
const newToken = () => randomBytes(32).toString('base64url')

export const whatsappConnectScope = (actor: AuthorizedActionContext): WhatsAppConnectScope => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) throw new WhatsAppConnectError('TEAM_REQUIRED', 403)
  return { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, userId: actor.actor.actorId }
}
const owner = (actor: AuthorizedActionContext, id: string) => ({ id, ...whatsappConnectScope(actor) })

export const readWhatsAppConnect = async (prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
  now = new Date()): Promise<WhatsAppConnectView> => {
  const row = await prisma.commsWhatsAppConnectSession.findFirst({ where: owner(actor, id),
    include: { sender: { include: { business: true } } } })
  if (!row) throw new WhatsAppConnectError('NOT_FOUND', 404)
  const sender = row.sender
  const failed = sender?.state === 'failed' || sender?.business.state === 'failed'
  const uncertain = sender?.state === 'uncertain' || sender?.business.state === 'uncertain'
  const state = row.state === 'registering'
    ? sender?.state === 'online' ? 'connected' : failed ? 'failed' : uncertain ? 'uncertain'
      : sender?.state === 'pending' ? 'pending' : 'registering'
    : row.expiresAt <= now && row.state !== 'cancelled' ? 'expired' : row.state as 'signup' | 'authorized' | 'cancelled'
  const code = sender?.failureCode ?? sender?.business.failureCode
  return { id: row.id, phoneNumber: row.phoneNumber, displayName: row.displayName, state,
    providerStatus: sender?.providerStatus ?? null, endpointId: sender?.endpointId ?? null,
    expiresAt: row.expiresAt.toISOString(), failureCode: code === 'AUTHORITY_REQUIRED' ? 'authority_required'
      : uncertain ? 'registration_unconfirmed' : failed ? 'provider_refused' : code ? 'provider_unavailable' : null }
}

/** A lost start response rotates the unconsumed handoff instead of creating another operation. */
export const beginWhatsAppConnect = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: WhatsAppConnectInput, signupOrigin: string, now = new Date()) => {
  const scope = whatsappConnectScope(actor)
  const token = newToken()
  const session = await prisma.$transaction(async tx => {
    const operation = `whatsapp-start:${scope.organizationId}:${scope.teamId}:${scope.userId}:${input.idempotencyKey}`
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${operation}, 0))::text`
    const authority = await captureWhatsAppManager(tx, scope, actor)
    const prior = await tx.commsWhatsAppConnectSession.findUnique({ where: {
      organizationId_teamId_userId_idempotencyKey: { ...scope, idempotencyKey: input.idempotencyKey },
    } })
    if (prior) {
      if (prior.phoneNumber !== input.phoneNumber || prior.displayName !== input.displayName
        || prior.locale !== input.locale) throw new WhatsAppConnectError('IDEMPOTENCY_CONFLICT')
      if (prior.state !== 'signup' || prior.expiresAt <= now) return prior
      return tx.commsWhatsAppConnectSession.update({ where: { id: prior.id }, data: {
        handoffHash: whatsappCapabilityHash(token), browserHash: null, authorizationOrigin: authority,
      } })
    }
    const existing = await tx.commsWhatsAppSender.findUnique({ where: { phoneNumber: input.phoneNumber } })
    if (existing) throw new WhatsAppConnectError('NUMBER_ALREADY_CONNECTING')
    return tx.commsWhatsAppConnectSession.create({ data: { id: randomUUID(), ...scope,
      idempotencyKey: input.idempotencyKey, phoneNumber: input.phoneNumber, displayName: input.displayName,
      locale: input.locale, handoffHash: whatsappCapabilityHash(token), expiresAt: new Date(now.getTime() + TTL_MS),
      authorizationOrigin: authority,
    } })
  })
  const view = await readWhatsAppConnect(prisma, actor, session.id, now)
  return { session: view, launchUrl: view.state === 'signup'
    ? `${signupOrigin}/api/comms/whatsapp/signup#${new URLSearchParams({ id: session.id, token, locale: input.locale })}` : null }
}

/** Public handoff redemption is one-use and returns a separate, ephemeral browser capability. */
export const exchangeWhatsAppHandoff = async (prisma: PrismaClient, id: string, token: string, now = new Date()) => {
  const browserToken = newToken()
  const claimed = await prisma.commsWhatsAppConnectSession.updateMany({
    where: { id, state: 'signup', handoffHash: whatsappCapabilityHash(token), expiresAt: { gt: now } },
    data: { handoffHash: null, browserHash: whatsappCapabilityHash(browserToken) },
  })
  if (claimed.count !== 1) throw new WhatsAppConnectError('SIGNUP_UNAVAILABLE', 403)
  const session = await prisma.commsWhatsAppConnectSession.findUniqueOrThrow({ where: { id } })
  return { browserToken, phoneNumber: session.phoneNumber, displayName: session.displayName, locale: session.locale }
}

/** Meta proves the exact frozen number before browser metadata can authorize provider registration. */
export const recordWhatsAppSignup = async (prisma: PrismaClient, input: {
  id: string; browserToken: string; wabaId: string; phoneNumberId: string; code: string
}, verifier: WhatsAppSignupVerifier, now = new Date()): Promise<void> => {
  const hash = whatsappCapabilityHash(input.browserToken)
  const metaProofHash = whatsappCapabilityHash(`${verifier.appId}:${input.code}`)
  const authorized = () => prisma.commsWhatsAppConnectSession.findFirst({ where: { id: input.id,
    browserHash: hash, expiresAt: { gt: now }, state: 'authorized', metaProofHash: { not: null },
    wabaId: input.wabaId, phoneNumberId: input.phoneNumberId } })
  const session = await prisma.commsWhatsAppConnectSession.findFirst({ where: { id: input.id,
    browserHash: hash, expiresAt: { gt: now }, state: { in: ['signup', 'authorized'] } } })
  if (!session) throw new WhatsAppConnectError('SIGNUP_UNAVAILABLE', 403)
  if (session.state === 'authorized') {
    if (await authorized()) return
    throw new WhatsAppConnectError('SIGNUP_BINDING_CONFLICT')
  }
  const used = await prisma.commsWhatsAppConnectSession.findUnique({ where: { metaProofHash }, select: { id: true } })
  if (used && used.id !== session.id) throw new WhatsAppConnectError('SIGNUP_BINDING_CONFLICT')
  let verified: { displayName: string }
  try {
    verified = await verifier.verify({ code: input.code, wabaId: input.wabaId,
      phoneNumberId: input.phoneNumberId, phoneNumber: session.phoneNumber })
  } catch (error) {
    // A concurrent identical request may have consumed the one-use Meta code and saved its proof.
    if (await authorized()) return
    if (error instanceof MetaGraphError) {
      throw new WhatsAppConnectError(error.uncertain ? 'SIGNUP_PROVIDER_UNAVAILABLE' : 'SIGNUP_NOT_AUTHORIZED',
        error.uncertain ? 503 : 403)
    }
    throw error
  }
  await prisma.$transaction(async tx => {
    const row = await tx.commsWhatsAppConnectSession.findFirst({ where: { id: input.id,
      browserHash: hash, expiresAt: { gt: now }, state: { in: ['signup', 'authorized'] } } })
    if (!row) throw new WhatsAppConnectError('SIGNUP_UNAVAILABLE', 403)
    if (row.metaProofHash) {
      if (row.wabaId === input.wabaId && row.phoneNumberId === input.phoneNumberId) return
      throw new WhatsAppConnectError('SIGNUP_BINDING_CONFLICT')
    }
    const updated = await tx.commsWhatsAppConnectSession.updateMany({ where: { id: row.id,
      state: row.state, metaProofHash: row.metaProofHash, browserHash: hash },
    data: { wabaId: input.wabaId, phoneNumberId: input.phoneNumberId, metaProofHash,
      metaDisplayName: verified.displayName, state: 'authorized' } })
    if (updated.count !== 1) {
      const same = await tx.commsWhatsAppConnectSession.findFirst({ where: { id: row.id, browserHash: hash,
        state: 'authorized', metaProofHash: { not: null }, wabaId: input.wabaId, phoneNumberId: input.phoneNumberId } })
      if (!same) throw new WhatsAppConnectError('SIGNUP_BINDING_CONFLICT')
    }
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new WhatsAppConnectError('SIGNUP_BINDING_CONFLICT')
    }
    throw error
  })
}

export const confirmWhatsAppConnect = async (prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
  parentAccountSid: string, now = new Date()) => {
  const scope = whatsappConnectScope(actor)
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM comms_whatsapp_connect_sessions WHERE id = ${id}::uuid
      AND organization_id = ${scope.organizationId}::uuid AND team_id = ${scope.teamId}::uuid
      AND user_id = ${scope.userId}::uuid FOR UPDATE`
    const session = await tx.commsWhatsAppConnectSession.findFirst({ where: owner(actor, id) })
    if (!session) throw new WhatsAppConnectError('NOT_FOUND', 404)
    const authority = await captureWhatsAppManager(tx, scope, actor)
    if (session.state === 'registering') return
    if (session.state !== 'authorized' || !session.metaProofHash
      || !session.wabaId || !session.phoneNumberId || session.expiresAt <= now) {
      throw new WhatsAppConnectError('SIGNUP_UNAVAILABLE')
    }
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`whatsapp-waba:${session.wabaId}`}, 0))::text`
    let business = await tx.commsWhatsAppBusiness.findUnique({ where: { wabaId: session.wabaId } })
    if (business && (business.organizationId !== scope.organizationId || business.teamId !== scope.teamId
      || business.parentAccountSid !== parentAccountSid)) {
      throw new WhatsAppConnectError('BUSINESS_CONNECTED_ELSEWHERE', 403)
    }
    business ??= await tx.commsWhatsAppBusiness.create({ data: { id: randomUUID(),
      organizationId: scope.organizationId, teamId: scope.teamId, wabaId: session.wabaId, parentAccountSid,
    } })
    const prior = await tx.commsWhatsAppSender.findUnique({ where: { phoneNumber: session.phoneNumber } })
    if (prior) throw new WhatsAppConnectError('NUMBER_ALREADY_CONNECTING')
    await tx.commsWhatsAppSender.create({ data: { id: randomUUID(), businessId: business.id,
      sessionId: session.id, organizationId: scope.organizationId, teamId: scope.teamId,
      phoneNumber: session.phoneNumber,
    } })
    await tx.commsWhatsAppConnectSession.update({ where: { id: session.id }, data: {
      state: 'registering', authorizationOrigin: authority, browserHash: null, handoffHash: null,
    } })
  })
  return readWhatsAppConnect(prisma, actor, id, now)
}

export const cancelWhatsAppConnect = async (prisma: PrismaClient, actor: AuthorizedActionContext, id: string) => {
  const scope = whatsappConnectScope(actor)
  await prisma.$transaction(async tx => {
    await captureWhatsAppManager(tx, scope, actor)
    const result = await tx.commsWhatsAppConnectSession.updateMany({ where: { ...owner(actor, id),
      state: { in: ['signup', 'authorized', 'cancelled'] } },
    data: { state: 'cancelled', handoffHash: null, browserHash: null } })
    if (result.count !== 1) throw new WhatsAppConnectError('REGISTRATION_ALREADY_STARTED')
  })
  return readWhatsAppConnect(prisma, actor, id)
}

export const relaunchWhatsAppConnect = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  id: string, signupOrigin: string) => {
  const session = await prisma.commsWhatsAppConnectSession.findFirst({ where: owner(actor, id) })
  if (!session) throw new WhatsAppConnectError('NOT_FOUND', 404)
  return beginWhatsAppConnect(prisma, actor, { idempotencyKey: session.idempotencyKey,
    phoneNumber: session.phoneNumber, displayName: session.displayName,
    locale: session.locale as WhatsAppConnectInput['locale'] }, signupOrigin)
}

export const listWhatsAppConnect = async (prisma: PrismaClient, actor: AuthorizedActionContext, cursor?: string) => {
  const scope = whatsappConnectScope(actor)
  if (cursor && !await prisma.commsWhatsAppConnectSession.findFirst({ where: { id: cursor, ...scope } })) {
    throw new WhatsAppConnectError('NOT_FOUND', 404)
  }
  const rows = await prisma.commsWhatsAppConnectSession.findMany({ where: { ...scope, OR: [
    { state: { in: ['signup', 'authorized'] }, expiresAt: { gt: new Date() } },
    { state: 'registering', sender: { is: { state: { not: 'online' } } } },
  ] }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 26, select: { id: true } })
  return { sessions: await Promise.all(rows.slice(0, 25).map(row => readWhatsAppConnect(prisma, actor, row.id))),
    nextCursor: rows.length > 25 ? rows[24]!.id : null }
}

export const whatsappSessionScope = (session: CommsWhatsAppConnectSession): WhatsAppConnectScope => ({
  organizationId: session.organizationId, teamId: session.teamId, userId: session.userId,
})

