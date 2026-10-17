import type { Prisma, PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision,
  NESSIE_PRODUCT_SLUG, type LiveEntitlementDecision, type PreparedUoaEntitlementRead,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'

import { findAgentChannelRole } from './comms-channel-responder.js'
import { authorizeCommsEndpointMonitor, authorizeCommsEndpointReader } from './comms-endpoint-monitor.js'

/** Email delegation stands on both the current manager and the named, live monitor. */
export const commsMailboxAgentAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { endpointId: string; agentId: string; sending?: boolean },
  resolveEntitlements: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
): Promise<'allowed' | 'denied' | 'unavailable'> => {
  const [endpoint, role, agent] = await Promise.all([
    prisma.commsEndpoint.findUnique({ where: { id: input.endpointId },
      select: { id: true, provider: true, organizationId: true, teamId: true, monitorUserId: true, status: true } }),
    findAgentChannelRole(prisma, input),
    prisma.agent.findUnique({ where: { id: input.agentId }, select: {
      organizationId: true, teamId: true, visibility: true, agentKind: true,
      systemManaged: true, deletedAt: true, executionMode: true,
    } }),
  ])
  if (!endpoint || endpoint.provider !== 'email' || !role || !agent || !endpoint.monitorUserId
    || (input.sending && endpoint.status !== 'active')
    || agent.organizationId !== endpoint.organizationId || agent.teamId !== endpoint.teamId
    || agent.visibility !== 'team' || agent.agentKind !== 'shared' || agent.systemManaged
    || agent.deletedAt || agent.executionMode === 'external_mcp') return 'denied'
  const [manager, monitor] = await Promise.all([
    authorizeCommsEndpointReader(prisma, endpoint.id, role.grantorUserId, resolveEntitlements),
    authorizeCommsEndpointMonitor(prisma, endpoint.id, endpoint.monitorUserId, resolveEntitlements),
  ])
  if (manager === 'unavailable' || monitor === 'unavailable') return 'unavailable'
  return manager === 'allowed' && monitor === 'allowed' ? 'allowed' : 'denied'
}


export const resolveCommsMailboxAgentAuthority = async (
  prisma: PrismaClient,
  input: Parameters<typeof commsMailboxAgentAuthority>[1],
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<'allowed' | 'denied' | 'unavailable'> => await commsMailboxAgentAuthority(prisma, input,
  (client, principal) => resolveLiveEntitlementDecision(client, principal, deps))

export const authorizeCommsMailboxAgent = async (
  prisma: PrismaClient,
  input: Parameters<typeof commsMailboxAgentAuthority>[1],
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<boolean> => await resolveCommsMailboxAgentAuthority(prisma, input, deps) === 'allowed'

export type PreparedCommsMailboxAgentAuthorityRead = {
  /** Consume canonical entitlement reads at transaction entry, before Clients locks. */
  consume: (tx: Prisma.TransactionClient) => Promise<'allowed' | 'denied' | 'unavailable'>
  /** Recheck current mailbox, agent, manager and monitor rows using only this transaction's decisions. */
  recheck: (tx: Prisma.TransactionClient) => Promise<'allowed' | 'denied' | 'unavailable'>
  /** For a read path without an intervening lock wait. */
  authorize: (tx: Prisma.TransactionClient) => Promise<'allowed' | 'denied' | 'unavailable'>
}

type BindingSnapshot = { status: string; uoaSub: string | null; uoaTokenVersion: number | null }
type PreparedMailboxRead = { receipt: PreparedUoaEntitlementRead | null; binding: BindingSnapshot | null }

const readBindingSnapshot = async (
  client: PrismaClient | Prisma.TransactionClient, organizationId: string, userId: string,
): Promise<BindingSnapshot | null> => client.productAccountLink.findUnique({
  where: { organizationId_userId_productSlug: { organizationId, userId, productSlug: NESSIE_PRODUCT_SLUG } },
  select: { status: true, uoaSub: true, uoaTokenVersion: true },
})

const sameBinding = (left: BindingSnapshot | null, right: BindingSnapshot | null): boolean =>
  left?.status === right?.status && left?.uoaSub === right?.uoaSub
    && left?.uoaTokenVersion === right?.uoaTokenVersion

/** Prepare scoped grantor/monitor reads before a transaction; consume them before local lock waits. */
export const prepareCommsMailboxAgentAuthorityRead = async (
  prisma: PrismaClient, input: Parameters<typeof commsMailboxAgentAuthority>[1],
  deps: ResolveLiveEntitlementsDeps = {},
) => {
  const [endpoint, role] = await Promise.all([
    prisma.commsEndpoint.findUnique({ where: { id: input.endpointId }, select: {
      organizationId: true, monitorUserId: true,
    } }),
    findAgentChannelRole(prisma, input),
  ])
  const organizationBinding = endpoint
    ? await prisma.organization.findUnique({ where: { id: endpoint.organizationId }, select: { externalOrgId: true } })
    : null
  const reads = new Map<string, PreparedMailboxRead>()
  if (endpoint && role && endpoint.monitorUserId) {
    const prepared = await Promise.all([...new Set([role.grantorUserId, endpoint.monitorUserId])].map(async userId =>
      {
        const receipt = await prepareUoaEntitlementRead(prisma, {
          organizationId: endpoint.organizationId, userId, allowStoredIdentity: true,
        }, deps)
        const binding = await readBindingSnapshot(prisma, endpoint.organizationId, userId)
        return [userId, { receipt, binding }] as const
      }))
    for (const [userId, read] of prepared) reads.set(userId, read)
  }
  const consumed = new WeakMap<Prisma.TransactionClient, {
    decisions: Map<string, LiveEntitlementDecision>
    bindings: Map<string, BindingSnapshot | null>
  }>()
  let consumedBy: Prisma.TransactionClient | undefined
  const current = async (tx: Prisma.TransactionClient, state: {
    decisions: Map<string, LiveEntitlementDecision>
    bindings: Map<string, BindingSnapshot | null>
  }) => {
    const currentOrganizationBinding = endpoint
      ? await tx.organization.findUnique({ where: { id: endpoint.organizationId }, select: { externalOrgId: true } })
      : null
    if (!organizationBinding || currentOrganizationBinding?.externalOrgId !== organizationBinding.externalOrgId) {
      return 'denied' as const
    }
    for (const [userId, expected] of state.bindings) {
      const actual = await readBindingSnapshot(tx, endpoint!.organizationId, userId)
      if (!sameBinding(actual, expected)) return 'denied' as const
    }
    const resolve: typeof resolveLiveEntitlementDecision = (_client, principal) => {
      if (!endpoint || principal.organizationId !== endpoint.organizationId) {
        return Promise.resolve({ status: 'denied' })
      }
      return Promise.resolve(state.decisions.get(principal.userId) ?? { status: 'denied' })
    }
    return commsMailboxAgentAuthority(tx, input, resolve)
  }
  const consume = async (tx: Prisma.TransactionClient) => {
    if (consumedBy && consumedBy !== tx) return 'denied' as const
    const prior = consumed.get(tx)
    if (prior) return current(tx, prior)
    consumedBy = tx
    const decisions = new Map<string, LiveEntitlementDecision>()
    const bindings = new Map<string, BindingSnapshot | null>()
    for (const [userId, read] of reads) {
      const decision = await resolveLiveEntitlementDecision(tx, {
        organizationId: endpoint!.organizationId, userId, allowStoredIdentity: true,
      }, { ...deps, preparedUoaRead: read.receipt })
      decisions.set(userId, decision)
      bindings.set(userId, read.binding)
    }
    const state = { decisions, bindings }
    consumed.set(tx, state)
    return current(tx, state)
  }
  const recheck = async (tx: Prisma.TransactionClient) => {
    const state = consumed.get(tx)
    return state ? current(tx, state) : 'denied' as const
  }
  const authorize = async (tx: Prisma.TransactionClient) => {
    const initial = await consume(tx)
    return initial === 'allowed' ? recheck(tx) : initial
  }
  return {
    consume,
    recheck,
    authorize,
  } satisfies PreparedCommsMailboxAgentAuthorityRead
}

/** Compatibility callback for callers that need one current decision, not a later locked recheck. */
export const prepareCommsMailboxAgentAuthority = async (
  prisma: PrismaClient, input: Parameters<typeof commsMailboxAgentAuthority>[1],
  deps: ResolveLiveEntitlementsDeps = {},
) => {
  const read = await prepareCommsMailboxAgentAuthorityRead(prisma, input, deps)
  return (tx: Prisma.TransactionClient) => read.consume(tx)
}
