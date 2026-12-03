import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { isSelectedTeam, projectInTeamWhere } from '@nessie/db'
import { extractTriggerLaunchOrigin, isJsonRecord, resolveLiveEntitlementDecision,
  prepareUoaEntitlementRead, PreparedUoaReadExpired, soleReaderOfChannel,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import {
  EmailTriggerReplyScopeSchema,
  isAdminRole,
  resolveMailAutomationAction,
  type AuthorizedActionContext,
  type EmailTriggerAccountReference,
  type EmailTriggerReplyScope,
} from '@nessie/schemas'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { isOwnPersonalAssistantChannel } from './personal-assistant-triggers.js'
import { canModifyProject } from './resource-authority.js'
import { mailAutomationAgentAuthorized } from './mail-automation-authority.js'

/** A refusal reveals neither somebody else's mailbox nor their saved work. */
export class EmailTriggerReplyError extends Error {
  constructor() { super('This email trigger is not available to authorize automatic replies.') }
}
export class EmailTriggerReplyConflict extends Error {
  constructor(readonly triggerId: string) { super('Stop the existing automatic reply permission before allowing another.') }
}

const stableJson = (value: unknown): string => JSON.stringify(value, (_key, entry: unknown) =>
  isJsonRecord(entry) ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b))) : entry)

export const emailReplyScopeHash = (scope: EmailTriggerReplyScope): string =>
  createHash('sha256').update(stableJson(EmailTriggerReplyScopeSchema.parse(scope))).digest('hex')

export const requireEmailReplyOwner = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, deps?: ResolveLiveEntitlementsDeps,
) => {
  const organizationId = actor.tenant.organizationId
  const teamId = actor.tenant.teamId
  const userId = actor.actor.actorId
  if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) throw new EmailTriggerReplyError()
  const decision = await resolveLiveEntitlementDecision(prisma, {
    organizationId, userId, uoaIdentity: actor.actionContext.uoaIdentity,
  }, deps)
  if (decision.status === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
  if (decision.status !== 'allowed') throw new EmailTriggerReplyError()
  const live = decision.entitlements
  const member = live.kind === 'local' ? await prisma.organizationMember.findUnique({ where: {
    organizationId_userId: { organizationId, userId },
  }, select: { role: true, deactivatedAt: true } }) : null
  if (live.kind === 'uoa' ? !live.teamIds.includes(teamId!) : !member || member.deactivatedAt) {
    throw new EmailTriggerReplyError()
  }
  if (live.kind === 'local' && !isAdminRole(member!.role) && !await prisma.teamMember.count({ where: {
    teamId: teamId!, userId, team: { project: { organizationId } },
  } })) throw new EmailTriggerReplyError()
  return { organizationId, teamId: teamId!, userId,
    liveEntitlements: live,
    uoaIdentity: actor.actionContext.uoaIdentity,
    isOrganizationAdmin: isAdminRole(live.kind === 'uoa' ? live.organizationRole : member!.role) }
}
export type EmailReplyOwner = Awaited<ReturnType<typeof requireEmailReplyOwner>>

/** Refresh after lock contention outside the transaction, without replaying a provider write. */
export const withEmailReplyOwnerTransaction = async <T>(
  prisma: PrismaClient, actor: AuthorizedActionContext, lock: (tx: Prisma.TransactionClient) => Promise<void>,
  action: (tx: Prisma.TransactionClient, owner: EmailReplyOwner) => Promise<T>, deps?: ResolveLiveEntitlementsDeps,
): Promise<T> => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const preparedUoaRead = await prepareUoaEntitlementRead(prisma, {
      organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
      uoaIdentity: actor.actionContext.uoaIdentity,
    }, deps)
    let actionStarted = false
    try {
      return await prisma.$transaction(async tx => {
        await lock(tx)
        const owner = await requireEmailReplyOwner(tx as unknown as PrismaClient, actor, { ...deps, preparedUoaRead })
        actionStarted = true
        return action(tx, owner)
      }, { timeout: 30_000 })
    } catch (error) { if (actionStarted || !(error instanceof PreparedUoaReadExpired) || attempt === 2) throw error }
  }
  throw new EmailTriggerReplyError()
}

export const isOwnEmailReplyTrigger = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, triggerId: string,
): Promise<boolean> => {
  try {
    await readEmailReplyTrigger(prisma, await requireEmailReplyOwner(prisma, actor), triggerId)
    return true
  } catch (error) { if (error instanceof EmailTriggerReplyError) return false; throw error }
}

export const readEmailReplyAccount = async (
  prisma: PrismaClient, owner: EmailReplyOwner, reference: EmailTriggerAccountReference, receiving: boolean,
) => {
  if (reference.kind === 'mailbox') {
    const row = await prisma.mailboxConnection.findFirst({ where: {
      id: reference.id, organizationId: owner.organizationId, status: 'active',
      OR: [{ ownerUserId: owner.userId, teamId: null },
        ...(receiving || !owner.isOrganizationAdmin ? [] : [{ ownerUserId: null, teamId: owner.teamId }])],
    }, select: { address: true, label: true, ownershipRevision: true, username: true,
      imapHost: true, imapPort: true, imapSecurity: true, smtpHost: true, smtpPort: true, smtpSecurity: true,
      mailAutomationSettings: true } })
    if (!row || receiving && await prisma.commsEndpoint.count({ where: { mailboxConnectionId: reference.id } })) {
      throw new EmailTriggerReplyError()
    }
    if (receiving && resolveMailAutomationAction(row.mailAutomationSettings, owner.teamId, ['INBOX']) !== 'none') {
      throw new EmailTriggerReplyError()
    }
    const route = { address: row.address, ownershipRevision: row.ownershipRevision, username: row.username,
      imapHost: row.imapHost, imapPort: row.imapPort, imapSecurity: row.imapSecurity,
      smtpHost: row.smtpHost, smtpPort: row.smtpPort, smtpSecurity: row.smtpSecurity }
    return { address: row.address.toLowerCase(), name: row.label || row.address, revision: row.ownershipRevision,
      definitionHash: createHash('sha256').update(stableJson(route)).digest('hex') }
  }
  const row = await prisma.commsConnection.findFirst({ where: {
    id: reference.id, organizationId: owner.organizationId, teamId: owner.teamId,
    ownerUserId: owner.userId, provider: receiving ? 'google' : { in: ['google', 'microsoft'] }, status: 'active',
  }, select: { externalUserId: true, externalTenantId: true, provider: true,
    grantedScopes: true, disabledCapabilities: true, mailAutomationSettings: true,
    sharedClientsEndpoint: { select: { id: true } } } })
  if (!row || receiving && row.sharedClientsEndpoint) throw new EmailTriggerReplyError()
  if (receiving && resolveMailAutomationAction(row.mailAutomationSettings, owner.teamId, ['INBOX']) !== 'none') {
    throw new EmailTriggerReplyError()
  }
  const scopes = Array.isArray(row.grantedScopes)
    ? row.grantedScopes.filter((value): value is string => typeof value === 'string') : []
  if (receiving && (['gmail.read', 'gmail.compose'] as const).some(capability =>
    !capabilityIsGranted(capability, scopes)
    || Array.isArray(row.disabledCapabilities) && row.disabledCapabilities.includes(capability))) {
    throw new EmailTriggerReplyError()
  }
  return { address: row.externalUserId.toLowerCase(), name: row.externalUserId, revision: null,
    definitionHash: createHash('sha256').update(stableJson({ provider: row.provider,
      externalUserId: row.externalUserId, externalTenantId: row.externalTenantId })).digest('hex') }
}

/** Current email event + captured authorizer + exact private destination, never arbitrary run metadata. */
export const readEmailReplyTrigger = async (prisma: PrismaClient, owner: EmailReplyOwner, triggerId: string) => {
  const row = await prisma.agentTrigger.findFirst({ where: {
    id: triggerId, type: 'event', agent: { organizationId: owner.organizationId,
      agentKind: 'personal_assistant', systemManaged: true, deletedAt: null },
  }, include: { agent: { select: { name: true } } } })
  const config = row?.config
  const origin = extractTriggerLaunchOrigin(config)
  const source = isJsonRecord(config) && isJsonRecord(config['emailSource']) ? config['emailSource'] : null
  if (!row?.agentId || !row.targetChannelId || !row.targetThreadId || !isJsonRecord(config)
    || !origin || origin.userId !== owner.userId || origin.organizationId !== owner.organizationId
    || origin.teamId !== owner.teamId || config['createdByUserId'] !== owner.userId
    || stableJson(origin.uoaIdentity ?? null) !== stableJson(owner.uoaIdentity ?? null)
    || !Array.isArray(config['events']) || config['events'].length !== 1
    || config['events'][0] !== 'comms.email.received' || !isJsonRecord(config['filter'])
    || typeof config['filter']['connectionId'] !== 'string'
    || !source || source['version'] !== 1 || !isJsonRecord(source['account'])
    || source['account']['id'] !== config['filter']['connectionId']
    || !['mailbox', 'provider'].includes(String(source['account']['kind']))
    || typeof config['prompt'] !== 'string' || !config['prompt'].trim()
    || !await isOwnPersonalAssistantChannel(prisma, { ...owner, channelId: row.targetChannelId })
    || !await prisma.thread.count({ where: { id: row.targetThreadId, channelId: row.targetChannelId } })) {
    throw new EmailTriggerReplyError()
  }
  const account: EmailTriggerAccountReference = {
    id: config['filter']['connectionId'], kind: source['account']['kind'] as 'mailbox' | 'provider',
  }
  const destination = await prisma.channel.findFirst({ where: { id: row.targetChannelId,
    organizationId: owner.organizationId, deletedAt: null }, select: {
    organizationId: true, systemChannelType: true, dmKey: true, members: { select: { userId: true }, take: 2 },
  } })
  if (!destination || soleReaderOfChannel(destination) !== owner.userId) throw new EmailTriggerReplyError()
  return { row, origin, account, source, instructions: config['prompt'],
    watchDefinitionHash: createHash('sha256').update(stableJson(config)).digest('hex') }
}

export const resolveEmailReplyScope = async (
  prisma: PrismaClient, owner: EmailReplyOwner, triggerId: string,
  input: { senderAccount: EmailTriggerAccountReference; projectId?: string },
): Promise<{ scope: EmailTriggerReplyScope; accountName: string; senderName: string; projectName: string | null }> => {
  const { row, origin, account, source, instructions, watchDefinitionHash } =
    await readEmailReplyTrigger(prisma, owner, triggerId)
  if (!isJsonRecord(row.config) || row.config['emailReplyBehavior'] !== 'automatic') {
    throw new EmailTriggerReplyError()
  }
  if (!isJsonRecord(source['senderAccount']) || source['senderAccount']['kind'] !== input.senderAccount.kind
    || source['senderAccount']['id'] !== input.senderAccount.id) throw new EmailTriggerReplyError()
  const receiving = await readEmailReplyAccount(prisma, owner, account, true)
  if (!await mailAutomationAgentAuthorized(prisma, { accountId: account.id, source: account.kind,
    organizationId: owner.organizationId, teamId: owner.teamId, ownerUserId: owner.userId,
    agentId: row.agentId! })) throw new EmailTriggerReplyError()
  const sender = await readEmailReplyAccount(prisma, owner, input.senderAccount, false)
  if (sender.address === receiving.address) throw new EmailTriggerReplyError()
  if (input.projectId && !await canModifyProject(prisma, owner, input.projectId)) throw new EmailTriggerReplyError()
  const project = input.projectId ? await prisma.project.findFirst({ where: {
    id: input.projectId, organizationId: owner.organizationId, ...projectInTeamWhere(owner.teamId), deletedAt: null,
  }, select: { name: true } }) : null
  if (input.projectId && !project) throw new EmailTriggerReplyError()
  return { accountName: receiving.name, senderName: sender.name, projectName: project?.name ?? null,
    scope: EmailTriggerReplyScopeSchema.parse({ version: 1, agentId: row.agentId,
      account, accountAddress: receiving.address, accountRevision: receiving.revision,
      accountDefinitionHash: receiving.definitionHash,
      senderAccount: input.senderAccount, senderAddress: sender.address, senderRevision: sender.revision,
      senderDefinitionHash: sender.definitionHash,
      targetChannelId: row.targetChannelId, targetThreadId: row.targetThreadId, launchOrigin: origin,
      instructions, watchDefinitionHash,
      ...(input.projectId ? { projectId: input.projectId } : {}) }) }
}
