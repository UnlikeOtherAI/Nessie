import { resolveAgentMailboxAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listOwnedCommsConnections } from '@nessie/team-admin'

import { viewerTeamIds } from './accounts/account-reads.js'
import type { AccountViewer } from './accounts/account-sources.js'
import type { RouteDeps } from '../routes/types.js'

/** Count only addresses visible through the selected team's existing account and agent authority. */
export const readSignatureAddresses = async (
  deps: Pick<RouteDeps, 'prisma' | 'uoaAssuranceResolver'>, actor: AuthorizedActionContext, viewer: AccountViewer,
) => {
  const { prisma } = deps
  const { organizationId, userId, teamId } = viewer
  const canReadTeam = (await viewerTeamIds(prisma, viewer)).includes(teamId)
  const [mailboxes, comms, agentMailboxes] = await Promise.all([
    prisma.mailboxConnection.findMany({ where: { organizationId, OR: [
      { ownerUserId: userId, teamId: null },
      ...(canReadTeam ? [{ ownerUserId: null, teamId }] : []),
    ] }, select: { id: true } }),
    listOwnedCommsConnections(prisma, { organizationId, teamId, userId }),
    canReadTeam ? prisma.agentMailbox.findMany({ where: { organizationId, teamId, retiredAt: null, deletedAt: null,
      OR: [{ principalUserId: null }, { principalUserId: userId }] },
    select: { id: true, agentId: true, principalUserId: true } }) : [],
  ])
  const readableAgentMailboxes = []
  for (const mailbox of agentMailboxes) {
    const authority = await resolveAgentMailboxAuthority(prisma, {
      agentId: mailbox.agentId, organizationId, teamId, userId, uoaIdentity: actor.actionContext.uoaIdentity,
    }, { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver })
    if (authority.canRead && authority.principalUserId === mailbox.principalUserId) readableAgentMailboxes.push(mailbox)
  }
  return [
    ...mailboxes.map(({ id }) => ({ kind: 'mailbox' as const, mailboxId: id })),
    ...comms.filter(({ connection }) => connection.provider === 'google' || connection.provider === 'microsoft')
      .map(({ connection }) => ({ kind: 'comms' as const, mailboxId: connection.id })),
    ...readableAgentMailboxes.map(({ id }) => ({ kind: 'agent' as const, mailboxId: id })),
  ]
}
