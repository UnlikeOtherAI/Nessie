import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import type { MailboxActingMember } from '@nessie/team-admin'

/**
 * The role the API already re-resolved for this request. `requireActorContext`
 * re-reads the live membership rather than trusting a session claim, so this
 * is current — a demoted admin loses the shared-mailbox routes immediately.
 * One spelling for the routes, the grant write, the MCP tools and an agent's
 * management request, so each asks the mailbox's own question rather than a
 * copy of it.
 */
export const mailboxActingMember = (
  actorContext: AuthorizedActionContext,
): MailboxActingMember => ({
  sourceActor: actorContext,
  // `isAdminActor` is the shared contract for "manages team-wide settings"
  // (`@nessie/schemas`); spelling it inline here was one of four spellings of
  // one predicate (2026-09-05 review, FO1-3). Owner is still distinguished
  // because the record carries the role, not just the verdict.
  role: (actorContext.actor.roles ?? []).includes('owner')
    ? 'owner'
    : isAdminActor(actorContext) ? 'admin' : 'member',
  teamId: selectedTeamIdOf(actorContext.tenant),
  userId: actorContext.actor.actorId,
})
