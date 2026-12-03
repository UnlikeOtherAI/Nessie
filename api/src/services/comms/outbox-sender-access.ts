import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { OutboxScope } from '@nessie/team-admin'
import { listGrantedMailboxes } from '../mcp-agent/mailbox-grants.js'

export const outboxPrivateSenders = async (db: PrismaClient, actor: AuthorizedActionContext,
  humanSession: boolean): Promise<OutboxScope['privateSenders']> => {
  if (actor.actionContext.agentCredentialId)
    return { kind: 'selected', accounts: await listGrantedMailboxes(db, actor) }
  if (actor.actionContext.agentId) return { kind: 'agent', agentId: actor.actionContext.agentId }
  return humanSession ? { kind: 'owner' } : undefined
}
