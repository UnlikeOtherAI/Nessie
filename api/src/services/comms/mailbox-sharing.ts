import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { MailboxShareRequest, Prisma, PrismaClient } from '@prisma/client'
import {
  buildOutboundMime, createAgentMailTransport, resolveAgentMailReadiness, searchMailbox, testMailboxConnection,
  type AgentMailConfig, type MailboxEndpoints,
} from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret, toEncryptionKeyRing } from '@nessie/comms-connect'
import { selectedTeamIdOf } from '@nessie/db'
import { captureSavedActorAuthority, consumeActorHumanAuthority } from '@nessie/runtime'
import { isAdminRole, MailAutomationStoredSettingsSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareCommsSourceAuthority } from '@nessie/team-admin'
import type { RouteDeps } from '../../routes/types.js'
import { enrollReadOnlyMailbox } from './enroll-mailbox.js'

type Db = Prisma.TransactionClient | PrismaClient
export type ShareSource = { id: string; kind: 'gmail' | 'mailbox' }
const scopeOf = (actor: AuthorizedActionContext) => ({
  organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId,
})
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const lifetime = 24 * 60 * 60 * 1000
const dial = { timeoutMs: 15_000 }
export class MailboxShareError extends Error {
  constructor(readonly code: 'SOURCE_UNAVAILABLE' | 'TEAM_ADMIN_REQUIRED' | 'ADDRESS_IN_USE' | 'SHARE_EXPIRED'
    | 'CHALLENGE_UNAVAILABLE' | 'SIGN_IN_FAILED' | 'MESSAGE_NOT_RECEIVED' | 'SHARE_PENDING') { super(code) }
}

export const mayApproveMailboxShare = async (db: Db, actor: AuthorizedActionContext) => {
  const scope = scopeOf(actor)
  const org = await db.organization.findUnique({ where: { id: scope.organizationId }, select: { externalOrgId: true } })
  if (!org || actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) return false
  if (org.externalOrgId) {
    const current = await consumeActorHumanAuthority(db, actor)
    if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
      || !current.entitlements.teamIds.includes(scope.teamId)) return false
    const externalTeam = actor.actionContext.uoaIdentity?.teamId
    return isAdminRole(current.entitlements.organizationRole)
      || Boolean(externalTeam && isAdminRole(current.entitlements.teamRoles[externalTeam]))
  }
  const member = await db.organizationMember.findUnique({ where: {
    organizationId_userId: { organizationId: scope.organizationId, userId: scope.userId },
  }, select: { role: true, deactivatedAt: true } })
  return Boolean(member && !member.deactivatedAt && isAdminRole(member.role)
    && await db.teamMember.count({ where: { teamId: scope.teamId, userId: scope.userId } }))
}

const readSource = async (
  db: Db, scope: { organizationId: string; teamId: string; userId: string }, source: ShareSource,
) => {
  const where = { id: source.id, organizationId: scope.organizationId, ownerUserId: scope.userId, status: 'active' as const }
  if (source.kind === 'gmail') {
    const row = await db.commsConnection.findFirst({ where: { ...where, teamId: scope.teamId, provider: 'google',
      transferredAt: null, providerAccountId: { not: null } } })
    if (!row) throw new MailboxShareError('SOURCE_UNAVAILABLE')
    return { address: row.externalUserId, revision: row.authorizationRevision, username: row.externalUserId,
      imap: { host: 'imap.gmail.com', port: 993, security: 'tls' as const },
      smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' as const }, settings: row.mailAutomationSettings }
  }
  const row = await db.mailboxConnection.findFirst({ where: { ...where, teamId: null } })
  if (!row) throw new MailboxShareError('SOURCE_UNAVAILABLE')
  return { address: row.address, revision: row.ownershipRevision, username: row.username,
    imap: { host: row.imapHost, port: row.imapPort, security: row.imapSecurity },
    smtp: { host: row.smtpHost, port: row.smtpPort, security: row.smtpSecurity }, settings: row.mailAutomationSettings }
}

const scopedRequest = (actor: AuthorizedActionContext, id: string) => {
  const { organizationId, teamId } = scopeOf(actor)
  return { id, organizationId, teamId, expiresAt: { gt: new Date() } }
}

const sendVerification = async (config: AgentMailConfig, address: string, id: string, subject: string) => {
  const from = `mailbox-verification@${config.domain}`
  await createAgentMailTransport(config).sendRaw({ fromAddress: from, destinations: [address],
    rawMessage: buildOutboundMime({ fromAddress: from, to: [address], subject,
      messageId: `<${id}@${config.domain}>`, text: 'Nessie is checking delivery before enabling team mailbox access.' }) })
}

export const stageMailboxShare = async (
  deps: RouteDeps, actor: AuthorizedActionContext, source: ShareSource, password: string,
  provider = { testConnection: testMailboxConnection, sendVerification },
) => {
  const scope = scopeOf(actor)
  const row = await readSource(deps.prisma, scope, source)
  const ready = resolveAgentMailReadiness(deps.config.email)
  if (!ready.ready) throw new MailboxShareError('CHALLENGE_UNAVAILABLE')
  const existing = await deps.prisma.mailboxConnection.findFirst({ where: { teamId: scope.teamId,
    address: { equals: row.address, mode: 'insensitive' } }, select: { id: true } })
  if (existing) throw new MailboxShareError('ADDRESS_IN_USE')
  const endpoints: MailboxEndpoints = {
    address: row.address, username: row.username, imap: row.imap, smtp: row.smtp, password,
  }
  try { await provider.testConnection(endpoints, dial) } catch { throw new MailboxShareError('SIGN_IN_FAILED') }
  const id = randomUUID()
  const proof = randomBytes(24).toString('hex')
  const consent = await captureSavedActorAuthority(deps.prisma, scope, actor)
  if (consent.decision.status !== 'allowed' || !consent.origin) throw new MailboxShareError('SOURCE_UNAVAILABLE')
  await deps.prisma.mailboxShareRequest.deleteMany({ where: { teamId: scope.teamId, sourceId: source.id,
    sourceKind: source.kind, expiresAt: { lte: new Date() } } })
  const pending = await deps.prisma.mailboxShareRequest.createMany({ skipDuplicates: true, data: {
    id, teamId: scope.teamId, organizationId: scope.organizationId, sourceId: source.id, sourceKind: source.kind,
    sourceRevision: row.revision, ownerUserId: scope.userId, address: row.address, consentOrigin: consent.origin,
    challengeHash: digest(proof), expiresAt: new Date(Date.now() + lifetime),
    credentialEnvelope: sealSecret(
      deps.encryptionKeyRing, JSON.stringify(endpoints), AT_REST_SECRET_PURPOSE.mailboxShare,
    ),
  } })
  if (!pending.count) throw new MailboxShareError('SHARE_PENDING')
  // A trusted sender delivers the proof. Neither the SMTP login under test nor an IMAP search learns the nonce.
  try {
    await provider.sendVerification(ready.config, row.address, id, `Nessie mailbox verification ${proof}`)
  } catch {
    await deps.prisma.mailboxShareRequest.deleteMany({ where: { id } })
    throw new MailboxShareError('CHALLENGE_UNAVAILABLE')
  }
  return { id }
}

const openStaged = (deps: RouteDeps, row: MailboxShareRequest): MailboxEndpoints =>
  JSON.parse(openSecret(deps.encryptionKeyRing, row.credentialEnvelope, AT_REST_SECRET_PURPOSE.mailboxShare))

export const verifyMailboxShare = async (deps: RouteDeps, actor: AuthorizedActionContext, id: string,
  search: typeof searchMailbox = searchMailbox) => {
  const where = { ...scopedRequest(actor, id), ownerUserId: actor.actor.actorId }
  const row = await deps.prisma.mailboxShareRequest.findFirst({ where })
  if (!row) throw new MailboxShareError('SHARE_EXPIRED')
  if (row.verifiedAt) return
  const source = await readSource(deps.prisma, scopeOf(actor), { id: row.sourceId, kind: row.sourceKind as ShareSource['kind'] })
  if (source.revision !== row.sourceRevision || source.address !== row.address) throw new MailboxShareError('SHARE_EXPIRED')
  const messages = await search(openStaged(deps, row), { subject: 'Nessie mailbox verification', limit: 10 }, dial)
  const delivered = messages.items.some((item) => {
    const proof = /^Nessie mailbox verification ([a-f0-9]{48})$/.exec(item.subject)?.[1]
    return proof && digest(proof) === row.challengeHash
      && item.to.some((to) => to.toLowerCase() === row.address.toLowerCase())
  })
  if (!delivered) throw new MailboxShareError('MESSAGE_NOT_RECEIVED')
  const updated = await deps.prisma.mailboxShareRequest.updateMany({ where, data: { verifiedAt: new Date() } })
  if (!updated.count) throw new MailboxShareError('SHARE_EXPIRED')
}

export const approveMailboxShare = async (deps: RouteDeps, actor: AuthorizedActionContext, id: string) => {
  const where = { ...scopedRequest(actor, id), verifiedAt: { not: null } }
  if (!await mayApproveMailboxShare(deps.prisma, actor)) throw new MailboxShareError('TEAM_ADMIN_REQUIRED')
  const pending = await deps.prisma.mailboxShareRequest.findFirst({ where })
  if (!pending) throw new MailboxShareError('SHARE_EXPIRED')
  const owner = { organizationId: pending.organizationId, teamId: pending.teamId, userId: pending.ownerUserId }
  const consumeOwner = await prepareCommsSourceAuthority(deps.prisma, owner, pending.consentOrigin,
    { humanAuthority: deps.humanAuthority })
  const credential = openStaged(deps, pending)
  return deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM mailbox_share_requests WHERE id = ${id}::uuid FOR UPDATE`
    if (pending.sourceKind === 'gmail') {
      await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${pending.sourceId}::uuid FOR UPDATE`
    } else {
      await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${pending.sourceId}::uuid FOR UPDATE`
    }
    const current = await tx.mailboxShareRequest.findFirst({ where: { ...where, expiresAt: { gt: new Date() } } })
    if (!current) throw new MailboxShareError('SHARE_EXPIRED')
    const source = await readSource(tx, owner, { kind: current.sourceKind as ShareSource['kind'], id: current.sourceId })
    if (source.revision !== current.sourceRevision || source.address !== current.address
      || credential.username !== source.username || JSON.stringify(credential.imap) !== JSON.stringify(source.imap)
      || JSON.stringify(credential.smtp) !== JSON.stringify(source.smtp)) throw new MailboxShareError('SHARE_EXPIRED')
    await consumeOwner(tx, current.consentOrigin)
    if (!await mayApproveMailboxShare(tx, actor)) throw new MailboxShareError('TEAM_ADMIN_REQUIRED')
    const admin = await captureSavedActorAuthority(tx, scopeOf(actor), actor)
    if (admin.decision.status !== 'allowed' || !admin.origin) throw new MailboxShareError('TEAM_ADMIN_REQUIRED')
    const addressKey = `${owner.teamId}:${source.address.toLowerCase()}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${addressKey}, 0))`
    if (await tx.mailboxConnection.count({ where: { teamId: owner.teamId, address: {
      equals: source.address, mode: 'insensitive',
    } } })) throw new MailboxShareError('ADDRESS_IN_USE')
    const shared = await tx.mailboxConnection.create({ data: {
      organizationId: owner.organizationId, teamId: owner.teamId, ownerUserId: null, authorizationOrigin: admin.origin,
      createdByUserId: actor.actor.actorId, label: source.address, address: source.address, username: source.username,
      imapHost: source.imap.host, imapPort: source.imap.port, imapSecurity: source.imap.security,
      smtpHost: source.smtp.host, smtpPort: source.smtp.port, smtpSecurity: source.smtp.security,
      lastVerifiedAt: new Date(),
      credential: { create: { secretCiphertext: sealSecret(deps.encryptionKeyRing, credential.password,
        AT_REST_SECRET_PURPOSE.mailboxCredential),
        keyVersion: toEncryptionKeyRing(deps.encryptionKeyRing).activeVersion } },
    } })
    const settings = MailAutomationStoredSettingsSchema.safeParse(source.settings)
    const teamSettings = settings.success ? settings.data.teams[owner.teamId] : undefined
    if (settings.success && teamSettings) {
      const routingIds = Object.values(teamSettings.routingTriggerIds)
      if (routingIds.length) await tx.agentTrigger.updateMany({ where: { id: { in: routingIds },
        config: { path: ['createdByUserId'], equals: owner.userId } }, data: { enabled: false } })
      const teams = { ...settings.data.teams }
      delete teams[owner.teamId]
      const data = { mailAutomationSettings: { version: 1, teams } }
      if (current.sourceKind === 'gmail') await tx.commsConnection.update({ where: { id: current.sourceId }, data })
      else await tx.mailboxConnection.update({ where: { id: current.sourceId }, data })
    }
    const endpoint = await enrollReadOnlyMailbox(tx, actor, owner.teamId, shared)
    await tx.mailboxShareRequest.delete({ where: { id } })
    return { endpointId: endpoint.id }
  })
}
