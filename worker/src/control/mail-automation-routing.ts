import type { PrismaClient } from '@prisma/client'
import { mailAutomationTeamSettings, resolveMailAutomationRecipients, EmailTriggerSourceSchema } from '@nessie/schemas'
import { mailAutomationAgentAuthorized } from '@nessie/team-admin'
import { isJsonRecord } from '@nessie/runtime'
import { readNativeMailArrivalPlacement } from './comms-mail-automation.js'

type MailArrivalRouting = { action: string; triggerId?: string; recipients?: Record<string, string>;
  ownerWatchers?: { accountId: string; agentIds: string[]; payload: Record<string, unknown> } }

/** Current placement, settings and grants are re-read on fan-out and every run retry. */
export const readMailArrivalRouting = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; ownerUserId: string; payload: Record<string, unknown> },
): Promise<MailArrivalRouting> => {
  const id = input.payload['connectionId']
  if (typeof id !== 'string') return { action: 'none' }
  const mailbox = input.payload['source'] === 'mailbox'
  const row = mailbox
    ? await prisma.mailboxConnection.findFirst({ where: { id, organizationId: input.organizationId, clientsOnly: false,
      OR: [{ ownerUserId: input.ownerUserId, teamId: null }, { ownerUserId: null, teamId: input.teamId }], status: 'active',
      ownershipRevision: typeof input.payload['ownershipRevision'] === 'number' ? input.payload['ownershipRevision'] : -1 },
    select: { mailAutomationSettings: true, ownerUserId: true } })
    : await prisma.commsConnection.findFirst({ where: { id, organizationId: input.organizationId,
      ownerUserId: input.ownerUserId, teamId: input.teamId, status: 'active' }, select: { mailAutomationSettings: true, ownerUserId: true } })
  if (!row) return { action: 'none' }
  const placement = mailbox ? { folderIds: [typeof input.payload['folder'] === 'string' ? input.payload['folder'] : 'INBOX'],
    automationExcluded: input.payload['automationExcluded'] === true }
    : await readNativeMailArrivalPlacement(prisma, input.payload)
  if (!placement) return { action: 'none' }
  const selected = resolveMailAutomationRecipients(
    row.mailAutomationSettings, input.teamId, placement.folderIds, placement,
  )
  // Standalone notifications are already explicit saved author-owned work,
  // independent of the generic reader default. Only the owner's currently
  // authorized PA may use this existing exact-account event path.
  const ownerWatchers: MailArrivalRouting['ownerWatchers'] = row.ownerUserId
    && !placement.automationExcluded
    ? { accountId: id, agentIds: [], payload: input.payload } : undefined
  if (ownerWatchers) {
    const assistants = await prisma.agent.findMany({ where: { organizationId: input.organizationId,
      agentKind: 'personal_assistant', deletedAt: null }, select: { id: true } })
    for (const assistant of assistants) if (await mailAutomationAgentAuthorized(prisma, {
      accountId: id, source: mailbox ? 'mailbox' : 'provider', organizationId: input.organizationId,
      teamId: input.teamId, ownerUserId: input.ownerUserId, agentId: assistant.id,
    })) ownerWatchers.agentIds.push(assistant.id)
  }
  const independent = ownerWatchers?.agentIds.length ? { ownerWatchers } : {}
  const configured = mailAutomationTeamSettings(row.mailAutomationSettings, input.teamId)?.routingTriggerIds
  const recipients: Record<string, string> = {}
  for (const agentId of selected) {
    const triggerId = configured?.[agentId]
    if (triggerId && await mailAutomationAgentAuthorized(prisma, {
      accountId: id, source: mailbox ? 'mailbox' : 'provider', organizationId: input.organizationId,
      teamId: input.teamId, ownerUserId: input.ownerUserId, agentId,
    })) recipients[agentId] = triggerId
  }
  const action = Object.keys(recipients)[0] ?? 'none'
  return { action, triggerId: recipients[action], recipients, ...independent }
}

export const mailArrivalRoutingAllowsTrigger = (
  route: MailArrivalRouting, trigger: { id: string; agentId: string | null; config: unknown },
): boolean => {
  if (!trigger.agentId || !isJsonRecord(trigger.config)) return false
  const config = trigger.config
  const dedicated = isJsonRecord(config['mailboxRouting'])
  if (dedicated) return route.recipients ? route.recipients[trigger.agentId] === trigger.id
    : route.triggerId === trigger.id && route.action === trigger.agentId
  const source = EmailTriggerSourceSchema.safeParse(config['emailSource'])
  if (source.success) {
    const scoped = route.ownerWatchers
    return Boolean((source.data.senderAccount || !route.recipients?.[trigger.agentId]) && scoped
      && scoped.agentIds.includes(trigger.agentId) && source.data.account.id === scoped.accountId
      && (source.data.account.kind === 'mailbox') === (scoped.payload['source'] === 'mailbox'))
  }
  const watchers = route.ownerWatchers
  const filter = isJsonRecord(config['filter']) ? config['filter'] : null
  const alreadyHasReader = route.recipients?.[trigger.agentId]
    ?? (route.action === trigger.agentId ? route.triggerId : undefined)
  return Boolean(!alreadyHasReader && watchers && filter && watchers.agentIds.includes(trigger.agentId)
    && Array.isArray(config['events']) && config['events'].includes('comms.email.received')
    && filter['connectionId'] === watchers.accountId
    && Object.entries(filter).every(([key, value]) => watchers.payload[key] === value))
}
