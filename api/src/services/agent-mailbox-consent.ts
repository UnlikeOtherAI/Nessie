import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { resolveAgentMailReadiness } from '@nessie/agent-mail'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { updateAgentMailbox } from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { agentMailboxViewer, ensureReadableMailboxForAgent } from './agent-mailbox.js'
import { emitAuditEvent } from './audit.js'

/**
 * The person whose consent turns an agent's mailbox on: their id and their
 * session's identity reference, revalidated before every provider call. One
 * statement of it, for the mailbox route and for every path that turns a
 * mailbox on for a person.
 */
export const mailboxConsentOrigin = (actor: AuthorizedActionContext): Prisma.InputJsonValue => ({
  consentId: randomUUID(),
  userId: actor.actor.actorId,
  ...(actor.actionContext.uoaIdentity ? { uoaIdentity: { ...actor.actionContext.uoaIdentity } } : {}),
})

export type AgentMailboxSendingDeps = {
  prisma: PrismaClient
  emailConfig: RouteDeps['config']['email']
  uoaAssuranceResolver?: RouteDeps['uoaAssuranceResolver']
}

/**
 * Turn the agent's own mailbox on to receive and send, as this person, the way
 * the Access tab's two switches do: allocated on first read, then enabled with
 * their consent. Answers false when the server has no email or the person may
 * not manage the mailbox; nothing is changed then.
 */
export const turnAgentMailboxSendingOn = async (
  deps: AgentMailboxSendingDeps,
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<boolean> => {
  const readiness = resolveAgentMailReadiness(deps.emailConfig)
  if (!readiness.ready) return false
  const authorityDeps = { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver }
  const read = await ensureReadableMailboxForAgent(deps.prisma, {
    ...agentMailboxViewer(actor, agentId), baseDomain: readiness.config.domain,
  }, authorityDeps)
  if (!read?.mailbox.canManage) return false
  if (read.mailbox.enabled && read.mailbox.canSend) return true
  const updated = await updateAgentMailbox(deps.prisma, {
    actorUserId: actor.actor.actorId, canSend: true, enabled: true, inferenceOrigin: mailboxConsentOrigin(actor),
    mailboxId: read.mailbox.id, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
  }, authorityDeps)
  if (!updated) return false
  await emitAuditEvent(deps.prisma, { action: 'email.mailbox.updated', actorContext: actor,
    metadata: { canSend: updated.canSend, enabled: updated.enabled, instructionsChanged: false },
    outcome: 'success', resourceId: updated.id, resourceType: 'agent_mailbox' })
  return true
}
