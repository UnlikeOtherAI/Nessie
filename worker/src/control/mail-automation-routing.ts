import type { PrismaClient } from '@prisma/client'
import { mailAutomationTeamSettings, resolveMailAutomationAction } from '@nessie/schemas'
import { mailAutomationAgentAuthorized } from '@nessie/team-admin'
import { isJsonRecord } from '@nessie/runtime'
import { readNativeMailArrivalPlacement } from './comms-mail-automation.js'

/** Current placement, settings and grants are re-read on fan-out and every run retry. */
export const readMailArrivalRouting = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; ownerUserId: string; payload: Record<string, unknown> },
): Promise<{ action: string; triggerId?: string }> => {
  const id = input.payload['connectionId']
  if (typeof id !== 'string') return { action: 'none' }
  const mailbox = input.payload['source'] === 'mailbox'
  const row = mailbox
    ? await prisma.mailboxConnection.findFirst({ where: { id, organizationId: input.organizationId,
      OR: [{ ownerUserId: input.ownerUserId, teamId: null }, { ownerUserId: null, teamId: input.teamId }], status: 'active',
      ownershipRevision: typeof input.payload['ownershipRevision'] === 'number' ? input.payload['ownershipRevision'] : -1 },
    select: { mailAutomationSettings: true } })
    : await prisma.commsConnection.findFirst({ where: { id, organizationId: input.organizationId,
      ownerUserId: input.ownerUserId, teamId: input.teamId, status: 'active' }, select: { mailAutomationSettings: true } })
  if (!row) return { action: 'none' }
  const placement = mailbox ? { folderIds: [typeof input.payload['folder'] === 'string' ? input.payload['folder'] : 'INBOX'],
    automationExcluded: input.payload['automationExcluded'] === true }
    : await readNativeMailArrivalPlacement(prisma, input.payload)
  if (!placement) return { action: 'none' }
  const action = resolveMailAutomationAction(row.mailAutomationSettings, input.teamId, placement.folderIds, placement)
  if (action === 'none') return { action }
  if (!await mailAutomationAgentAuthorized(prisma, { accountId: id, source: mailbox ? 'mailbox' : 'provider',
    organizationId: input.organizationId, teamId: input.teamId, ownerUserId: input.ownerUserId, agentId: action })) return { action: 'none' }
  const triggerId = mailAutomationTeamSettings(row.mailAutomationSettings, input.teamId)?.routingTriggerIds[action]
  return triggerId ? { action, triggerId } : { action: 'none' }
}

export const mailArrivalRoutingAllowsTrigger = (
  route: { action: string; triggerId?: string }, trigger: { id: string; agentId: string | null; config: unknown },
): boolean => {
  if (!trigger.agentId || route.action === 'none' || route.action === 'inherit') return false
  const dedicated = isJsonRecord(trigger.config) && isJsonRecord(trigger.config['mailboxRouting'])
  return route.triggerId === trigger.id && route.action === trigger.agentId && dedicated
}
