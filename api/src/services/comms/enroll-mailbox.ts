import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { captureCommsSourceAuthority } from '@nessie/team-admin'

export const enrollReadOnlyMailbox = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  teamId: string, mailbox: { id: string; label: string; address: string }, { grantRequired = false } = {}) => {
  const created = await tx.commsEndpoint.create({ data: {
    organizationId: actor.tenant.organizationId,
    teamId,
    provider: 'email',
    grantRequired,
    externalAccountId: mailbox.id,
    mailboxConnectionId: mailbox.id,
    label: mailbox.label,
    address: mailbox.address,
    monitorUserId: actor.actor.actorId,
    monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, {
      organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    }, actor),
    // Enrollment starts with read-only history. Sending authority is a
    // separate account cutover, after its prior sender is stopped.
    status: 'read_only',
    grants: { create: {
      userId: actor.actor.actorId,
      role: 'manager',
      grantedByUserId: actor.actor.actorId,
    } },
  } })
  await tx.commsActivity.create({ data: {
    organizationId: actor.tenant.organizationId,
    endpointId: created.id,
    actorUserId: actor.actor.actorId,
    kind: 'endpoint_enrolled',
    detail: { mailboxConnectionId: mailbox.id },
  } })
  return created
}
