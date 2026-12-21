import assert from 'node:assert/strict'

type MailboxRow = {
  id: string
  organizationId: string
  status: string
  clientsOnly?: boolean
  ownerUserId: string | null
  teamId: string | null
}
type AgentArm = { systemManaged: boolean; agentKind?: string; delegationMode?: string;
  deletedAt?: null; OR?: Array<{ ownerUserId: string | null }> }
type AgentQuery = { where: { id: string; organizationId: string; deletedAt: null; OR: AgentArm[] };
  select: { systemManaged: true } }
type MailboxQuery = { orderBy: { createdAt: string }; where: {
  organizationId: string; status: string; clientsOnly: boolean; ownerUserId?: string | null; teamId?: null;
  OR?: Array<{ ownerUserId: string } | { team: { is: { guestSetups: { none: { userId: string } } } } }>
  agentAccess: { some: { agentId: string; grantedByUserId?: string | null } }
} }

/** Model both selector queries and the explicit grant rows, without opening provider credentials. */
export const createMailboxReachDelegates = <T extends MailboxRow>(input: {
  agent: { id: string; organizationId: string; systemManaged?: boolean; agentKind?: string;
    delegationMode?: string; ownerUserId?: string | null; deletedAt?: Date | null }
  connections: () => T[]
  grants: () => Array<{ connectionId: string; agentId: string; grantedByUserId: string }>
}) => {
  const agent = { systemManaged: false, agentKind: 'shared', delegationMode: 'act_as_self',
    ownerUserId: null, deletedAt: null, ...input.agent }
  let effectiveUserId: string | null = null
  const agentQueries: AgentQuery[] = []
  const mailboxQueries: MailboxQuery[] = []
  return {
    agentQueries,
    mailboxQueries,
    agent: { findFirst: async (query: AgentQuery) => {
      agentQueries.push(query)
      effectiveUserId = query.where.OR[1]?.OR?.[1]?.ownerUserId ?? null
      assert.deepEqual(query, {
        select: { systemManaged: true },
        where: { id: agent.id, organizationId: agent.organizationId, deletedAt: null,
          OR: [{ systemManaged: false }, ...(effectiveUserId ? [{
            agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user',
            deletedAt: null, OR: [{ ownerUserId: null }, { ownerUserId: effectiveUserId }],
          }] : [])] },
      }, 'agent lookup must enforce the live ordinary-agent or private owner PA predicate')
      const eligible = !agent.deletedAt && (!agent.systemManaged || (effectiveUserId
        && agent.agentKind === 'personal_assistant' && agent.delegationMode === 'act_as_requesting_user'
        && (agent.ownerUserId === null || agent.ownerUserId === effectiveUserId)))
      return eligible ? { systemManaged: agent.systemManaged } : null
    } },
    mailboxConnection: { findMany: async (query: MailboxQuery) => {
      mailboxQueries.push(query)
      const grant = { agentId: agent.id,
        ...(agent.systemManaged ? { grantedByUserId: effectiveUserId } : {}) }
      assert.deepEqual(query, {
        orderBy: { createdAt: 'asc' },
        where: { organizationId: agent.organizationId, status: 'active', clientsOnly: false,
          agentAccess: { some: grant },
          ...(effectiveUserId ? { OR: [
            { ownerUserId: effectiveUserId },
            { team: { is: { guestSetups: { none: { userId: effectiveUserId } } } } },
          ] } : {}),
          ...(agent.systemManaged ? { ownerUserId: effectiveUserId, teamId: null } : {}) },
      }, 'mailbox lookup must retain explicit grants and the private PA owner/issuer restriction')
      return input.connections().filter(row => row.organizationId === query.where.organizationId
        && row.status === query.where.status
        && (!query.where.OR || row.ownerUserId === effectiveUserId || row.teamId !== null)
        && (row.clientsOnly ?? false) === query.where.clientsOnly
        && (query.where.ownerUserId === undefined || row.ownerUserId === query.where.ownerUserId)
        && (query.where.teamId === undefined || row.teamId === query.where.teamId)
        && input.grants().some(access => access.connectionId === row.id && access.agentId === grant.agentId
          && (grant.grantedByUserId === undefined || access.grantedByUserId === grant.grantedByUserId)))
    } },
  }
}
