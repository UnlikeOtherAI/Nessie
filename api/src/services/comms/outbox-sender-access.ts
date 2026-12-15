import type { AuthorizedActionContext } from '@nessie/schemas'
import type { OutboxScope } from '@nessie/team-admin'

export const outboxPrivateSenders = (actor: AuthorizedActionContext,
  humanSession: boolean): OutboxScope['privateSenders'] => {
  // A paired program may choose the person's From address on a draft. The
  // mailbox's contents and delivery have their own admission checks.
  if (actor.actionContext.agentCredentialId) {
    return actor.actor.actorType === 'user' ? { kind: 'draft-owner' } : undefined
  }
  if (actor.actionContext.agentId) return { kind: 'agent', agentId: actor.actionContext.agentId }
  return humanSession ? { kind: 'owner' } : undefined
}
