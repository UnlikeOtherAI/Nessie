import { Prisma, type PrismaClient } from '@prisma/client'
import type { MailboxConnectionRecord } from '@nessie/schemas'

import { captureCommsSourceAuthority } from './comms-source-authority.js'
import { isLiveCommsTeamMember } from './comms-team-membership.js'
import { grantOwnerAssistantMailboxAccess } from './mailbox-agent-access.js'
import { MailboxConnectionError, presentMailboxConnection, type ActingMember } from './mailbox-connections.js'

/**
 * Take an address a member connected for Clients only as that member's private
 * mailbox too.
 *
 * Before Add channel offered Personal and Team, a member's own address in
 * Clients was a team-owned, Clients-only mailbox. It is theirs in every way a
 * person means, and yet it was never the private mailbox their assistant works
 * in: connecting it privately asked for its password again and made a second,
 * unrelated account. This writes the private mailbox from what is already
 * stored, so nothing is typed and nothing is dialled.
 *
 * **The Clients channel is left exactly as it is.** Its history, audience,
 * grants and agents belong to a team channel, and turning the team's row into a
 * person's would move them. The private mailbox is a second row on the same
 * address, as a private connect of it has always been, with the same sealed
 * password on the same servers it was proved on. It is an ordinary private
 * mailbox from then on: its owner's assistant starts allowed, and it is edited
 * and disconnected on its own.
 *
 * Only the member who connected the address may do this, while they still
 * manage its channel (or it has none) and are a live member of the team. It is
 * a decision about who holds a mailbox, so the route takes a person's own
 * session and no program's credential.
 */
export const adoptClientsMailboxAsPrivate = async (
  prisma: PrismaClient,
  input: { organizationId: string; actor: ActingMember; connectionId: string },
): Promise<MailboxConnectionRecord> => {
  const { actor } = input
  const gone = () => new MailboxConnectionError('connection_not_found', 'That mailbox connection is gone.')
  const source = await prisma.mailboxConnection.findFirst({
    include: {
      commsEndpoint: { select: { grants: { select: { id: true }, where: { role: 'manager', userId: actor.userId } } } },
      credential: { select: { keyVersion: true, secretCiphertext: true } },
    },
    where: {
      id: input.connectionId, organizationId: input.organizationId, clientsOnly: true, createdByUserId: actor.userId,
      ownerUserId: null, status: { not: 'disabled' }, teamId: actor.teamId,
    },
  })
  if (!source?.credential || (source.commsEndpoint && source.commsEndpoint.grants.length === 0)) throw gone()
  if (!await isLiveCommsTeamMember(prisma, {
    organizationId: input.organizationId, teamId: actor.teamId,
    uoaTeamRoles: actor.sourceActor?.actionContext.uoaTeamRoles, userId: actor.userId,
  })) throw gone()
  const { credential } = source
  try {
    const created = await prisma.$transaction(async (tx) => {
      const connection = await tx.mailboxConnection.create({ data: {
        address: source.address,
        authorizationOrigin: await captureCommsSourceAuthority(tx, {
          organizationId: input.organizationId, teamId: actor.teamId, userId: actor.userId,
        }, actor.sourceActor),
        createdByUserId: actor.userId,
        imapHost: source.imapHost, imapPort: source.imapPort, imapSecurity: source.imapSecurity,
        label: source.label,
        lastVerifiedAt: source.lastVerifiedAt,
        organizationId: input.organizationId,
        ownerUserId: actor.userId,
        smtpHost: source.smtpHost, smtpPort: source.smtpPort, smtpSecurity: source.smtpSecurity,
        status: source.status, statusReason: source.statusReason,
        username: source.username,
      } })
      // The same sealed password: it is bound to its purpose, not to a row, and goes nowhere new.
      await tx.mailboxConnectionCredential.create({ data: {
        connectionId: connection.id, keyVersion: credential.keyVersion, secretCiphertext: credential.secretCiphertext,
      } })
      const agentIds = await grantOwnerAssistantMailboxAccess(tx, {
        connectionId: connection.id, organizationId: input.organizationId, ownerUserId: actor.userId,
        source: 'mailbox',
      })
      return { ...connection, agentAccess: agentIds.map((agentId) => ({ agentId })) }
    })
    return presentMailboxConnection(created)
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new MailboxConnectionError('address_taken', 'You already have this address as a private mailbox.')
    }
    throw error
  }
}

/** The Clients-only address this member connected and may take as their own, for discovery to offer. */
export const adoptableClientsMailbox = (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; userId: string; address: string
}): Promise<{ id: string } | null> => prisma.mailboxConnection.findFirst({
  select: { id: true },
  where: {
    address: input.address, organizationId: input.organizationId, clientsOnly: true, createdByUserId: input.userId,
    ownerUserId: null, status: { not: 'disabled' }, teamId: input.teamId, credential: { isNot: null },
    OR: [{ commsEndpoint: null }, { commsEndpoint: { grants: { some: { role: 'manager', userId: input.userId } } } }],
  },
})
