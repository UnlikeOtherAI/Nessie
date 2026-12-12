import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { extractTriggerEffectiveUserId, extractTriggerLaunchOrigin, isJsonRecord } from '@nessie/runtime'
import {
  COMMS_ENDPOINT_SYNC_TOPIC,
  mailAutomationTeamSettings, MailAutomationStoredSettingsSchema,
  resolveMailAutomationAction, resolveMailAutomationRecipients,
  parseOrganizationId, parseTeamId, parseUserId } from '@nessie/schemas'
import { PRIVATE_OUTBOX_PREFIX } from '@nessie/team-admin'

import { EMAIL_RECEIVED_EVENT_TYPE } from './comms-arrival-triggers.js'

export type MailboxArrival = {
  organizationId: string
  accountId: string
  source: 'mailbox'
  userId: string
  teamId: string | null
  receiptId: string
  uidFrom: number
  uidUntil: number
  uidValidity: number
  folder?: string
  automationExcluded?: boolean
}

/**
 * Saved incoming actions use exact-account triggers, including shared mailboxes. A private
 * account has no selected team of its own: each watcher names its captured team.
 * The dispatcher and every delivery retry recheck owner, live team access and
 * the captured readable destination before a run can read the provider-live mailbox.
 */
export const dispatchMailboxArrival = async (
  tx: Prisma.TransactionClient,
  input: MailboxArrival,
): Promise<void> => {
  const mailbox = await tx.mailboxConnection.findFirst({ where: {
    id: input.accountId, organizationId: input.organizationId,
    ownerUserId: input.teamId ? null : input.userId, teamId: input.teamId, status: 'active',
  }, select: { id: true, address: true, ownershipRevision: true, mailAutomationSettings: true } })
  if (!mailbox) return
  if (input.teamId) {
    const settings = mailAutomationTeamSettings(mailbox.mailAutomationSettings, input.teamId)
    const recipients = resolveMailAutomationRecipients(mailbox.mailAutomationSettings, input.teamId,
      [input.folder ?? 'INBOX'], { automationExcluded: input.automationExcluded })
    const authors = new Set<string>()
    for (const agentId of recipients) {
      const triggerId = settings?.routingTriggerIds[agentId]
      if (!triggerId) continue
      const trigger = await tx.agentTrigger.findFirst({ where: { id: triggerId, agentId, enabled: true, status: 'active' },
        select: { config: true } })
      const origin = extractTriggerLaunchOrigin(trigger?.config)
      if (origin?.organizationId === input.organizationId && origin.teamId === input.teamId) authors.add(origin.userId)
    }
    for (const userId of authors) {
      await enqueueMailboxArrival(tx, { ...input, userId }, input.teamId, mailbox.ownershipRevision)
    }
    return
  }
  const watchers = await tx.agentTrigger.findMany({ where: {
    enabled: true, status: 'active', type: 'event',
    config: { path: ['createdByUserId'], equals: input.userId },
    agent: { agentKind: 'personal_assistant', organizationId: input.organizationId },
  }, select: { config: true } })
  const teams = new Set<string>()
  const explicitWatcherTeams = new Set<string>()
  for (const watcher of watchers) {
    const config = watcher.config
    const origin = extractTriggerLaunchOrigin(config)
    if (!isJsonRecord(config) || !origin || origin.organizationId !== input.organizationId
      || origin.userId !== input.userId || extractTriggerEffectiveUserId(config) !== input.userId
      || !Array.isArray(config['events']) || !config['events'].includes(EMAIL_RECEIVED_EVENT_TYPE)
      || !isJsonRecord(config['filter']) || config['filter']['connectionId'] !== input.accountId) continue
    teams.add(origin.teamId)
    if (!isJsonRecord(config['mailboxRouting'])) explicitWatcherTeams.add(origin.teamId)
  }
  const stored = MailAutomationStoredSettingsSchema.safeParse(mailbox.mailAutomationSettings)
  if (stored.success) for (const teamId of Object.keys(stored.data.teams)) {
    const settings = mailAutomationTeamSettings(mailbox.mailAutomationSettings, teamId)
    if (settings && Object.keys(settings.routingTriggerIds).length > 0) teams.add(teamId)
  }
  const folder = input.folder ?? 'INBOX'
  for (const teamId of teams) {
    if (resolveMailAutomationAction(mailbox.mailAutomationSettings, teamId, [folder],
      { automationExcluded: input.automationExcluded }) === 'none'
      && (!explicitWatcherTeams.has(teamId) || input.automationExcluded)) continue
    await enqueueMailboxArrival(tx, input, teamId, mailbox.ownershipRevision)
  }
  const privateEndpoints = await tx.commsEndpoint.findMany({
    where: {
      organizationId: input.organizationId,
      provider: 'email',
      status: 'active',
      externalAccountId: { startsWith: PRIVATE_OUTBOX_PREFIX },
      personalOwnerUserId: input.userId,
      address: { equals: mailbox.address, mode: 'insensitive' },
      streams: { some: {} },
    },
    select: { id: true },
  })
  for (const endpoint of privateEndpoints) {
    await enqueueQueueJob(tx, {
      topic: COMMS_ENDPOINT_SYNC_TOPIC,
      payload: { endpointId: endpoint.id, reconcile: true },
      idempotencyKey: `comms-endpoint-sync:${endpoint.id}:arrival:${input.receiptId}`,
    })
  }
}

const enqueueMailboxArrival = async (
  tx: Prisma.TransactionClient, input: MailboxArrival, teamId: string, ownershipRevision: number,
): Promise<void> => {
  const folder = input.folder ?? 'INBOX'
  await enqueueQueueJob(tx, {

    topic: 'trigger.event.dispatch',
    idempotencyKey: `private-mail-arrival:${input.accountId}:${input.receiptId}:${teamId}${input.teamId ? `:${input.userId}` : ''}`,
    payload: {
      actorContext: {
        actor: { actorId: input.userId, actorType: 'user', roles: [] },
        actionContext: { effectiveUserId: parseUserId(input.userId),
          purpose: EMAIL_RECEIVED_EVENT_TYPE, requestId: input.receiptId },
        tenant: { organizationId: parseOrganizationId(input.organizationId), teamId: parseTeamId(teamId) },
      },
      dedupeKey: `private-mail-arrival:${input.accountId}:${input.receiptId}`,
      eventType: EMAIL_RECEIVED_EVENT_TYPE,
      payload: { connectionId: input.accountId, source: input.source, receiptId: input.receiptId,
        observedAt: new Date().toISOString(),
        uidFrom: input.uidFrom, uidUntil: input.uidUntil, uidValidity: input.uidValidity,
        ownershipRevision, folder, folderIds: [folder],
        automationExcluded: input.automationExcluded ?? false },
      source: 'mailbox.events',
    },
  })
}
