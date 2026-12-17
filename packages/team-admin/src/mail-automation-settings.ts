import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere, writeAuditEntryInTransaction } from '@nessie/db'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import { MailAutomationStoredSettingsSchema, mailAutomationTeamSettings,
  type AuthorizedActionContext, type MailAutomationSettings, type MailAutomationAction } from '@nessie/schemas'
import { findChannelResponder } from './comms-channel-responder.js'
import { captureScheduledLaunchOrigin } from './trigger-launch-origin.js'
import { mailAutomationAgentAuthorized } from './mail-automation-authority.js'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'
import type { EmailTriggerSource, TriggerConversationChoice } from '@nessie/schemas'
import { prepareEmailTriggerAuthority } from './email-trigger-authority.js'
import { mailboxPersonalAssistantWhere } from './mailbox-agent-access.js'
import { mergeMailboxFolderBaselines } from './mailbox-folder-baselines.js'


import { readMailAutomationFolders } from './mail-automation-folders.js'
import { teamMailboxVisibleTo } from './mail-connection-settings-access.js'
import { ensureMailRoutingTrigger } from './mail-automation-triggers.js'
import { capturedMailAutomationMailboxWhere, prepareMailAutomationFolderBaselines } from './mail-automation-baselines.js'
import { announceConversationPlaces, triggerConversationPlace } from './agent-conversation-announce.js'

export type MailAutomationDependencies = {
  prisma: PrismaClient
  encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput
  /**
   * Where an agent DM's list hears that a routing trigger was placed or
   * retargeted (docs/plans/2026-12-17-agent-conversation-organisation.md →
   * Doors, "Realtime"). Without it nothing is announced.
   */
  realtime?: Parameters<typeof announceConversationPlaces>[0]
}
export type MailAutomationViewer = {
  organizationId: string; teamId: string; userId: string; isManager: boolean; uoaMembershipVerified?: boolean
}

/** UI and delegated tools call this one service with the live selected-team member. */
export const mailAutomationSettings = async (
  deps: MailAutomationDependencies, viewer: MailAutomationViewer, actor: AuthorizedActionContext,
  target: { id: string; kind: string },
  write?: {
    defaultAction: MailAutomationAction
    folderActions: Record<string, MailAutomationAction>
    inboxAgentIds?: string[]
  },
  readFolders: typeof readMailAutomationFolders = readMailAutomationFolders,
  prepareBaselines: typeof prepareMailAutomationFolderBaselines = prepareMailAutomationFolderBaselines,
  readerSetup?: { agentId: string; name: string; prompt: string; source: EmailTriggerSource;
    targetChannelId?: string; targetThreadId?: string; conversation?: TriggerConversationChoice },
): Promise<MailAutomationSettings | 'forbidden' | 'invalid' | null> => {
  if (target.kind !== 'mailbox' && target.kind !== 'comms') return null
  const connection = target.kind === 'mailbox'
    ? await deps.prisma.mailboxConnection.findFirst({ where: { id: target.id, organizationId: viewer.organizationId,
      OR: [{ ownerUserId: viewer.userId, teamId: null }, teamMailboxVisibleTo(viewer.teamId, viewer.userId)] },
      select: { ownerUserId: true } })
    : await deps.prisma.commsConnection.findFirst({ where: { id: target.id, organizationId: viewer.organizationId,
      ownerUserId: viewer.userId, teamId: viewer.teamId, provider: { in: ['google', 'microsoft'] } },
      select: { ownerUserId: true } })
  if (!connection) return null
  const shared = connection.ownerUserId === null
  const canManage = shared ? viewer.isManager : true
  if (write && !canManage) return 'forbidden'
  const commsWhere: Prisma.CommsConnectionWhereInput = {
    id: target.id, organizationId: viewer.organizationId, ownerUserId: viewer.userId, teamId: viewer.teamId,
  }
  const mailboxWhere: Prisma.MailboxConnectionWhereInput = {
    id: target.id, organizationId: viewer.organizationId,
    ...(shared ? { ownerUserId: null, teamId: viewer.teamId }
      : { ownerUserId: viewer.userId, teamId: null }),
  }
  const folders = await readFolders(deps, { id: target.id, kind: target.kind })
  const candidates = await deps.prisma.agent.findMany({ where: { AND: [
    { organizationId: viewer.organizationId, deletedAt: null }, { OR: [
      buildVisibleAgentWhere(viewer),
      mailboxPersonalAssistantWhere(viewer.userId),
    ] },
  ] }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  const source = target.kind === 'comms' ? 'provider' as const : 'mailbox' as const
  const agents: MailAutomationSettings['agents'] = []
  for (const agent of candidates) if (await mailAutomationAgentAuthorized(deps.prisma, {
    accountId: target.id, source, organizationId: viewer.organizationId,
    teamId: viewer.teamId, ownerUserId: viewer.userId, agentId: agent.id,
    uoaMembershipVerified: viewer.uoaMembershipVerified,
  })) agents.push(agent)
  const allowed = new Set(agents.map((agent) => agent.id))
  const folderSet = new Set(folders.map((folder) => folder.id))
  if (write && (write.defaultAction === 'inherit' || Object.keys(write.folderActions).some((id) => !folderSet.has(id))
    || (target.kind === 'comms' && new Set(Object.values(write.folderActions)
      .filter((action) => action !== 'inherit' && action !== 'none')).size > 1))) return 'invalid'
  const capture = write ? captureScheduledLaunchOrigin({ actorContext: actor,
    ledgerSigningConfigured: loadLedgerIdentitySettings() !== null }) : null
  if (write && capture?.kind !== 'captured') return 'forbidden'
  const capturedMailbox = write && target.kind === 'mailbox'
    ? await deps.prisma.mailboxConnection.findFirst({ where: mailboxWhere }) : null
  if (write && target.kind === 'mailbox' && !capturedMailbox) return null
  const baselines = capturedMailbox ? await prepareBaselines(deps, capturedMailbox, folders) : {}
  const setupAuthority = readerSetup ? await prepareEmailTriggerAuthority(deps.prisma, viewer, actor) : null
  // Where the write's routing triggers reported before it, announced with their places once it commits. Read
  // before the transaction opens: the read swallows its own failure, and a statement that failed inside the
  // transaction would abort it, so the save would fail on its next write.
  const routedBefore = write && deps.realtime ? await (target.kind === 'comms'
    ? deps.prisma.commsConnection.findFirst({ where: commsWhere, select: { mailAutomationSettings: true } })
    : deps.prisma.mailboxConnection.findFirst({
      where: capturedMailbox ? capturedMailAutomationMailboxWhere(capturedMailbox) : mailboxWhere,
      select: { mailAutomationSettings: true } })) : null
  const placesBefore = await Promise.all(Object.values(mailAutomationTeamSettings(routedBefore?.mailAutomationSettings,
    viewer.teamId)?.routingTriggerIds ?? {}).map((id) => triggerConversationPlace(deps.prisma, id)))
  const touchedTriggerIds = new Set<string>()
  const result = await deps.prisma.$transaction(async (tx) => {
    if (target.kind === 'comms') {
      await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${target.id}::uuid FOR UPDATE`
    }
    else await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${target.id}::uuid FOR UPDATE`
    if (setupAuthority) {
      const currentViewer = await setupAuthority.viewer(tx as unknown as PrismaClient)
      if (!currentViewer || (shared && !currentViewer.isManager)) return 'forbidden'
      viewer = currentViewer
    }
    const row = target.kind === 'comms'
      ? await tx.commsConnection.findFirst({ where: commsWhere, select: { mailAutomationSettings: true } })
      : await tx.mailboxConnection.findFirst({
        where: capturedMailbox ? capturedMailAutomationMailboxWhere(capturedMailbox) : mailboxWhere,
        select: { mailAutomationSettings: true, mailFolderStatus: true, ownershipRevision: true } })
    if (!row) return null
    const current = mailAutomationTeamSettings(row.mailAutomationSettings, viewer.teamId)
    // The common trigger builder changes only the root reader. Explicit folder
    // decisions and their existing wakes belong to their own saved settings.
    if (readerSetup && current?.defaultAction && current.defaultAction !== 'none'
      && current.defaultAction !== readerSetup.agentId) {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_READER_CONFLICT',
        'This mailbox already has another incoming reader. Change that decision in its mailbox settings first.')
    }
    const inboxId = folders.find(folder => folder.inbox ?? folder.id.toUpperCase() === 'INBOX')?.id
      ?? current?.inboxFolderId ?? 'INBOX'
    const inboxOverride = current?.folderActions[inboxId]
    if (readerSetup && inboxOverride && inboxOverride !== 'inherit' && inboxOverride !== readerSetup.agentId) {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_INBOX_OVERRIDE',
        'Inbox has an explicit action. Change Incoming mail actions before choosing this email trigger reader.')
    }
    if (readerSetup && current?.inboxAgentIds?.length) {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_READER_CONFLICT',
        'This inbox already has standing readers. Change Incoming mail actions first.')
    }
    const effectiveWrite = write && readerSetup
      ? { ...write, folderActions: current?.folderActions ?? {} } : write
    const settings = effectiveWrite
      ? { ...effectiveWrite, inboxAgentIds: [...new Set(effectiveWrite.inboxAgentIds ?? current?.inboxAgentIds ?? [])] }
      : current ?? { defaultAction: 'none' as const, folderActions: {}, inboxAgentIds: [] }
    const savedSelections = new Set([settings.defaultAction, ...Object.values(settings.folderActions),
      ...(settings.inboxAgentIds ?? [])])
    const routingTriggerIds: Record<string, string> = {}
    if (write) {
      for (const id of Object.values(current?.routingTriggerIds ?? {})) touchedTriggerIds.add(id)
      const previousSelections = new Set([current?.defaultAction, ...Object.values(current?.folderActions ?? {}),
        ...(current?.inboxAgentIds ?? [])])
      const newAgentIds = []
      for (const agentId of savedSelections) {
        if (agentId === 'inherit' || agentId === 'none') continue
        const previousId = current?.routingTriggerIds[agentId]
        if (previousSelections.has(agentId) && readerSetup?.agentId !== agentId) {
          if (previousId) routingTriggerIds[agentId] = previousId
          continue
        }
        if (!allowed.has(agentId) || !await mailAutomationAgentAuthorized(tx as unknown as PrismaClient, {
          accountId: target.id, source,
          organizationId: viewer.organizationId, teamId: viewer.teamId, ownerUserId: viewer.userId, agentId,
          uoaMembershipVerified: viewer.uoaMembershipVerified })) return 'invalid'
        newAgentIds.push(agentId)
      }
      for (const agentId of newAgentIds) {
        if (capture?.kind === 'captured') routingTriggerIds[agentId] = await ensureMailRoutingTrigger(tx, {
          accountId: target.id, source, agentId, launchOrigin: capture.launchOrigin, actorContext: actor,
          ...(readerSetup?.agentId === agentId ? { explicitExistingId: current?.routingTriggerIds[agentId] } : {}),
          ...(readerSetup && agentId === readerSetup.agentId
            && (readerSetup.targetChannelId || readerSetup.targetThreadId)
            ? { destination: { targetChannelId: readerSetup.targetChannelId,
              targetThreadId: readerSetup.targetThreadId } } : {}),
          ...(readerSetup?.agentId === agentId && readerSetup.conversation
            ? { conversation: readerSetup.conversation } : {}),
        })
      }
      if (readerSetup) {
        const id = routingTriggerIds[readerSetup.agentId]
        const trigger = id ? await tx.agentTrigger.findUnique({ where: { id }, select: { config: true } }) : null
        if (!id || !trigger) throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'The email trigger could not be saved.')
        await tx.agentTrigger.update({ where: { id }, data: { name: readerSetup.name, config: {
          ...(trigger.config as Record<string, Prisma.InputJsonValue>), prompt: readerSetup.prompt,
          emailSource: readerSetup.source as unknown as Prisma.InputJsonValue, emailReplyBehavior: 'review',
        } } })
      }
      const parsed = MailAutomationStoredSettingsSchema.safeParse(row.mailAutomationSettings)
      const stored = { version: 1, teams: { ...(parsed.success ? parsed.data.teams : {}),
        [viewer.teamId]: { ...settings, inboxFolderId: inboxId, routingTriggerIds } } }
      const data = { mailAutomationSettings: stored as unknown as Prisma.InputJsonValue }
      if (target.kind === 'comms') await tx.commsConnection.update({ where: { id: target.id }, data })
      else {
        const currentMailbox = await tx.mailboxConnection.findUniqueOrThrow({ where: { id: target.id },
          select: { mailFolderStatus: true, ownershipRevision: true } })
        await tx.mailboxConnection.update({ where: { id: target.id }, data: { ...data,
          mailFolderStatus: mergeMailboxFolderBaselines(currentMailbox.mailFolderStatus,
            baselines, currentMailbox.ownershipRevision) } })
      }
      for (const oldId of Object.values(current?.routingTriggerIds ?? {})) {
        if (Object.values(routingTriggerIds).includes(oldId)) continue
        await tx.agentTrigger.updateMany({ where: { id: oldId, config: { path: ['mailboxRouting', 'accountId'], equals: target.id } },
          data: { enabled: false } })
      }
      for (const id of Object.values(routingTriggerIds)) touchedTriggerIds.add(id)
      await writeAuditEntryInTransaction(tx, { organizationId: viewer.organizationId, teamId: viewer.teamId,
        actorType: 'user', actorId: viewer.userId, action: 'mail.automation.settings.updated',
        resourceType: `${target.kind}_connection`, resourceId: target.id, outcome: 'success',
        requestId: actor.actionContext.requestId,
        metadata: { folderCount: Object.keys(settings.folderActions).length } })
    } else Object.assign(routingTriggerIds, current?.routingTriggerIds)
    const readerStates: NonNullable<MailAutomationSettings['readerStates']> = {}
    const visibleReaders = candidates.filter(candidate => savedSelections.has(candidate.id))
    if (visibleReaders.length) {
      const ruleIds = visibleReaders.flatMap(({ id }) => routingTriggerIds[id] ? [routingTriggerIds[id]] : [])
      const rules = ruleIds.length ? await tx.agentTrigger.findMany({ where: {
        id: { in: ruleIds },
        AND: [{ config: { path: ['mailboxRouting', 'accountId'], equals: target.id } },
          { config: { path: ['mailboxRouting', 'teamId'], equals: viewer.teamId } }],
      }, select: { id: true, agentId: true, enabled: true, status: true, retiredAt: true } }) : []
      for (const { id, name } of visibleReaders) {
        const triggerId = routingTriggerIds[id]
        const rule = rules.find(rule => rule.id === triggerId && rule.agentId === id)
        const status = !triggerId ? 'needs_reauthorization' : !rule || rule.retiredAt ? 'removed'
          : !allowed.has(id) ? 'needs_reauthorization'
          : rule.status !== 'active' ? rule.status : rule.enabled ? 'active' : 'paused'
        readerStates[id] = { name, status, ...(rule ? { triggerId: rule.id } : {}) }
      }
    }
    const endpoint = shared ? await tx.commsEndpoint.findFirst({ where: { mailboxConnectionId: target.id,
      organizationId: viewer.organizationId, teamId: viewer.teamId, provider: 'email', status: { not: 'disconnected' } },
      select: { id: true } }) : null
    const responder = endpoint ? await findChannelResponder(tx, endpoint.id) : null
    const responderAgent = responder ? await tx.agent.findFirst({ where: { id: responder.agentId,
      organizationId: viewer.organizationId, teamId: viewer.teamId }, select: { name: true } }) : null
    const clientsResponder = endpoint && responder && responderAgent
      ? { agentId: responder.agentId, name: responderAgent.name, mode: responder.mode as 'draft' | 'auto',
        settingsUrl: `/comms/accounts/${endpoint.id}` } : undefined
    return { defaultAction: settings.defaultAction, folderActions: settings.folderActions,
      inboxAgentIds: settings.inboxAgentIds, inboxFolderId: inboxId, readerStates, folders, agents, canManage,
      ...(clientsResponder ? { clientsResponder } : {}) }
  })
  if (deps.realtime && typeof result === 'object' && result !== null && touchedTriggerIds.size > 0) {
    const placesAfter = await Promise.all([...touchedTriggerIds].map((id) => triggerConversationPlace(deps.prisma, id)))
    await announceConversationPlaces(deps.realtime, [...placesBefore, ...placesAfter])
  }
  return result
}
