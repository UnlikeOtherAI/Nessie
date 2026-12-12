import type { PrismaClient } from '@prisma/client'
import { isLiveCommsTeamMember } from '@nessie/runtime'
import type { ConnectedMailAccountRecord, ConnectedMailSource, MicrosoftCapabilityId } from '@nessie/schemas'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'

import type { Actor } from './connected-mail-core.js'
import { allowedGmailConnectionIdsForAgent } from './mailbox-agent-access.js'

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

type Grant = { grantedScopes: unknown; disabledCapabilities: unknown }

const gmailUsable = (row: Grant, capability: 'gmail.read' | 'gmail.compose'): boolean =>
  capabilityIsGranted(capability, strings(row.grantedScopes))
  && !strings(row.disabledCapabilities).includes(capability)

const microsoftUsable = (row: Grant, capability: MicrosoftCapabilityId): boolean =>
  microsoftCapabilityIsGranted(capability, strings(row.grantedScopes))
  && !strings(row.disabledCapabilities).includes(capability)

const accountIdFilter = (ids: string[] | undefined) => {
  if (!ids) return {}
  return { id: ids.length === 1 ? ids[0]! : { in: ids } }
}

const commsStatus = (status: string): ConnectedMailAccountRecord['status'] =>
  status === 'active' ? 'active' : 'needs_reauthorization'

/** Every account this person can read now; stale team membership drops out live. */
export const listConnectedMailAccounts = async (
  prisma: PrismaClient,
  actor: Actor,
  selection?: { id: string; source: ConnectedMailSource } | { id: string; source: ConnectedMailSource }[],
): Promise<Array<ConnectedMailAccountRecord & { providerLabel?: string }>> => {
  const selected = Array.isArray(selection) ? selection : selection && [selection]
  const idsFor = (source: ConnectedMailSource) =>
    selected?.filter(account => account.source === source).map(account => account.id)
  const mailboxIds = idsFor('mailbox')
  const canReadTeam = mailboxIds?.length !== 0 && await isLiveCommsTeamMember(prisma, actor)
  const allowedAgentIds = actor.gmailAgentId
    ? await allowedGmailConnectionIdsForAgent(prisma, { agentId: actor.gmailAgentId, ownerUserId: actor.userId })
    : null
  const comms = (provider: 'google' | 'microsoft', ids: string[] | undefined) => {
    const effectiveIds = allowedAgentIds === null
      ? ids
      : ids
        ? ids.filter((id) => allowedAgentIds.includes(id))
        : allowedAgentIds
    if (effectiveIds?.length === 0) return []
    return prisma.commsConnection.findMany({
      where: {
        ...accountIdFilter(effectiveIds),
        organizationId: actor.organizationId,
        ownerUserId: actor.userId,
        teamId: actor.teamId,
        provider,
        status: { not: 'disconnected' },
      },
      select: {
        disabledCapabilities: true,
        externalUserId: true,
        grantedScopes: true,
        id: true,
        status: true,
      },
    })
  }
  const [gmail, microsoft, mailboxes] = await Promise.all([
    comms('google', idsFor('gmail')),
    comms('microsoft', idsFor('microsoft')),
    mailboxIds?.length === 0 ? [] : prisma.mailboxConnection.findMany({
      where: {
        ...accountIdFilter(mailboxIds),
        organizationId: actor.organizationId,
        OR: [
          { ownerUserId: actor.userId, teamId: null },
          ...(canReadTeam ? [{ ownerUserId: null, teamId: actor.teamId, clientsOnly: false }] : []),
        ],
      },
    }),
  ])
  return [
    ...gmail.map((connection) => ({
      address: connection.externalUserId,
      canCompose: connection.status === 'active' && gmailUsable(connection, 'gmail.compose'),
      canRead: connection.status === 'active' && gmailUsable(connection, 'gmail.read'),
      canSend: connection.status === 'active' && gmailUsable(connection, 'gmail.compose'),
      id: connection.id,
      label: connection.externalUserId,
      scope: 'personal' as const,
      source: 'gmail' as const,
      status: commsStatus(connection.status),
    })),
    // A Microsoft connection made for the calendar or Teams alone has no mail to list.
    ...microsoft
      .filter((connection) => (['mail.read', 'mail.write', 'mail.send'] as const)
        .some((capability) => microsoftCapabilityIsGranted(capability, strings(connection.grantedScopes))))
      .map((connection) => ({
        address: connection.externalUserId,
        canCompose: connection.status === 'active' && microsoftUsable(connection, 'mail.write'),
        canRead: connection.status === 'active' && microsoftUsable(connection, 'mail.read'),
        canSend: connection.status === 'active' && microsoftUsable(connection, 'mail.send'),
        id: connection.id,
        label: connection.externalUserId,
        providerLabel: 'Microsoft 365',
        scope: 'personal' as const,
        source: 'microsoft' as const,
        status: commsStatus(connection.status),
      })),
    ...mailboxes.map((connection) => ({
      address: connection.address,
      canCompose: connection.status === 'active',
      canRead: connection.status === 'active',
      canSend: connection.status === 'active',
      id: connection.id,
      label: connection.label,
      scope: connection.ownerUserId ? 'personal' as const : 'shared' as const,
      source: 'mailbox' as const,
      status: connection.status === 'active'
        ? 'active' as const
        : connection.status === 'needs_reauthorization'
          ? 'needs_reauthorization' as const
          : 'disabled' as const,
    })),
  ]
}
