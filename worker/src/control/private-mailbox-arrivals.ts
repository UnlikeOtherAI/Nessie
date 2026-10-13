import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { extractTriggerEffectiveUserId, extractTriggerLaunchOrigin, isJsonRecord } from '@nessie/runtime'
import { mailAutomationTeamSettings, MailAutomationStoredSettingsSchema, resolveMailAutomationAction,
  parseOrganizationId, parseTeamId, parseUserId } from '@nessie/schemas'

import { EMAIL_RECEIVED_EVENT_TYPE } from './comms-arrival-triggers.js'

export type PrivateMailboxArrival = {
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
 * Opt-in private mailbox notifications reuse saved PA event triggers. A private
 * account has no selected team of its own: each watcher names its captured team.
 * The dispatcher and every delivery retry recheck owner, live team access and
 * the owner's private home before a run can read the provider-live mailbox.
 */
export const dispatchPrivateMailboxArrival = async (
  tx: Prisma.TransactionClient,
  input: PrivateMailboxArrival,
): Promise<void> => {
  if (input.teamId !== null) return
  const mailbox = await tx.mailboxConnection.findFirst({ where: {
    id: input.accountId, organizationId: input.organizationId,
    ownerUserId: input.userId, teamId: null, status: 'active',
  }, select: { id: true, ownershipRevision: true, mailAutomationSettings: true } })
  if (!mailbox) return
  const watchers = await tx.agentTrigger.findMany({ where: {
    enabled: true, status: 'active', type: 'event',
    config: { path: ['createdByUserId'], equals: input.userId },
    agent: { agentKind: 'personal_assistant', organizationId: input.organizationId },
  }, select: { config: true } })
  const teams = new Set<string>()
  for (const watcher of watchers) {
    const config = watcher.config
    const origin = extractTriggerLaunchOrigin(config)
    if (!isJsonRecord(config) || !origin || origin.organizationId !== input.organizationId
      || origin.userId !== input.userId || extractTriggerEffectiveUserId(config) !== input.userId
      || !Array.isArray(config['events']) || !config['events'].includes(EMAIL_RECEIVED_EVENT_TYPE)
      || !isJsonRecord(config['filter']) || config['filter']['connectionId'] !== input.accountId) continue
    teams.add(origin.teamId)
  }
  const stored = MailAutomationStoredSettingsSchema.safeParse(mailbox.mailAutomationSettings)
  if (stored.success) for (const teamId of Object.keys(stored.data.teams)) {
    const settings = mailAutomationTeamSettings(mailbox.mailAutomationSettings, teamId)
    if (settings && Object.keys(settings.routingTriggerIds).length > 0) teams.add(teamId)
  }
  const folder = input.folder ?? 'INBOX'
  for (const teamId of teams) {
    if (resolveMailAutomationAction(mailbox.mailAutomationSettings, teamId, [folder],
      { automationExcluded: input.automationExcluded }) === 'none') continue
    await enqueueQueueJob(tx, {
    topic: 'trigger.event.dispatch',
    idempotencyKey: `private-mail-arrival:${input.accountId}:${input.receiptId}:${teamId}`,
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
        uidFrom: input.uidFrom, uidUntil: input.uidUntil, uidValidity: input.uidValidity,
        ownershipRevision: mailbox.ownershipRevision, folder, folderIds: [folder],
        automationExcluded: input.automationExcluded ?? false },
      source: 'mailbox.events',
    },
    })
  }
}
