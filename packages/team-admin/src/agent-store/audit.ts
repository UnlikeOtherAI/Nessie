import type { Prisma } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { AuditAction, AuthorizedActionContext } from '@nessie/schemas'

/** Store mutations and their audit entry commit together, regardless of caller. */
export const auditAgentStoreMutation = (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  action: AuditAction,
  resourceId: string,
  metadata: Prisma.InputJsonObject,
): Promise<void> => writeAuditEntryInTransaction(tx, {
  action,
  actorId: actor.actor.actorId,
  actorType: actor.actor.actorType,
  channelId: actor.actionContext.channelId ?? null,
  metadata: {
    ...metadata,
    ...(actor.actionContext.agentCredentialId
      ? { agentCredentialId: actor.actionContext.agentCredentialId, via: 'mcp_agent_credential' }
      : {}),
  },
  organizationId: actor.tenant.organizationId,
  outcome: 'success',
  projectId: actor.tenant.projectId ?? null,
  requestId: actor.actionContext.requestId,
  resourceId,
  resourceType: action === 'agent.created' ? 'agent' : 'agent_listing',
  teamId: actor.tenant.teamId ?? null,
})
