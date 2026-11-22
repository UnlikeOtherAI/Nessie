import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { captureCommsSourceAuthority } from '@nessie/team-admin'

export const enrollMailbox = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  teamId: string, mailbox: { id: string; label: string; address: string },
  { sending = 'read_only', grantRequired = false }: { sending?: 'active' | 'read_only'; grantRequired?: boolean } = {}) => {
  const created = await tx.commsEndpoint.create({ data: {
    organizationId: actor.tenant.organizationId,
    teamId,
    provider: 'email',
    grantRequired,
    ...(sending === 'active' ? { audience: 'team' as const, sharedAt: new Date() } : {}),
    externalAccountId: mailbox.id,
    mailboxConnectionId: mailbox.id,
    label: mailbox.label,
    address: mailbox.address,
    monitorUserId: actor.actor.actorId,
    monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, {
      organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    }, actor),
    status: sending,
    ...(sending === 'active' ? { senderActivatedAt: new Date(), senderActivatedByUserId: actor.actor.actorId } : {}),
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
