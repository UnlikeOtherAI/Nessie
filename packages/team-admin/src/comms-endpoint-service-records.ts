import type { Prisma, PrismaClient } from '@prisma/client'
import {
  CommsServiceCapabilitySchema,
  CommsServiceFieldsSchema,
  CommsServiceLimitsSchema,
  isAdminRole,
  type CommsEndpointServiceRecord,
  type CommsEndpointServices,
  type CommsServiceLastFailure,
} from '@nessie/schemas'

import { CommsSourceAuthorityError, prepareCommsSourceAuthority,
  type CommsSourceAuthorityDeps } from './comms-source-authority.js'

/*
 * Reading a channel's services (docs/standards/clients-services.md): the rows
 * the Services section and `clients_service_configure` show, and the one
 * predicate every reader asks before a service runs on its saver's grant.
 */

const deny = async (_tx: Prisma.TransactionClient): Promise<boolean> => false

/**
 * Whether a service still stands on the authority of the person who saved it,
 * prepared before any lock and re-checked inside the caller's transaction —
 * the `prepareCommsAgentEndpointAuthority` shape. The saver must still be a
 * live member of the service's team, the service unchanged since it was
 * prepared (and at `revision`, when the caller pins one), the channel
 * connected, and the saver either the channel's `manager` or — for an `ask`
 * service, whose Approve is the authority for each run — an organisation
 * owner or admin. An `automatic` service always needs the `manager` grant, as
 * an `auto` reply does (`clients-send-gate.ts` rule 1).
 */
export const prepareCommsServiceGrantAuthority = async (
  prisma: PrismaClient,
  input: { organizationId: string; serviceId: string; revision?: number },
  deps: CommsSourceAuthorityDeps = {},
): Promise<(tx: Prisma.TransactionClient) => Promise<boolean>> => {
  const service = await prisma.commsEndpointService.findFirst({
    where: { id: input.serviceId, organizationId: input.organizationId },
    select: { teamId: true, grantedByUserId: true, authorizationOrigin: true },
  })
  if (!service) return deny
  let source: Awaited<ReturnType<typeof prepareCommsSourceAuthority>>
  try {
    source = await prepareCommsSourceAuthority(prisma, { organizationId: input.organizationId,
      teamId: service.teamId, userId: service.grantedByUserId }, service.authorizationOrigin, deps)
  } catch (error) {
    if (error instanceof CommsSourceAuthorityError && error.status === 'denied') return deny
    throw error
  }
  return async (tx) => {
    const current = await tx.commsEndpointService.findFirst({
      where: { id: input.serviceId, organizationId: input.organizationId },
      select: { endpointId: true, teamId: true, grantedByUserId: true, authorizationOrigin: true,
        approval: true, revision: true, endpoint: { select: { status: true } } },
    })
    if (!current || current.grantedByUserId !== service.grantedByUserId || current.teamId !== service.teamId
      || current.endpoint.status === 'disconnected'
      || (input.revision !== undefined && current.revision !== input.revision)) return false
    let decision
    try {
      decision = (await source(tx, current.authorizationOrigin)).decision
    } catch (error) {
      if (error instanceof CommsSourceAuthorityError && error.status === 'denied') return false
      throw error
    }
    const grant = await tx.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId: current.endpointId, userId: current.grantedByUserId } },
      select: { role: true },
    })
    let administrator: boolean
    if (decision.entitlements.kind === 'uoa') {
      if (!decision.entitlements.teamIds.includes(current.teamId)) return false
      administrator = isAdminRole(decision.entitlements.organizationRole)
    } else {
      const member = await tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: input.organizationId, userId: current.grantedByUserId } },
        select: { role: true, deactivatedAt: true },
      })
      if (!member || member.deactivatedAt) return false
      administrator = isAdminRole(member.role)
    }
    return grant?.role === 'manager' || (current.approval === 'ask' && administrator)
  }
}

const FAILURE_STATUSES = ['not_possible', 'needs_person', 'failed', 'expired'] as const

const startOfUtcDay = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

/**
 * Whether the team's browser session holds a sign-in its signer shared with
 * the team. Nessie records sign-ins per session, not per site — which sites
 * hold cookies is read from the live browser only — so this is the one fact
 * that says an origin certainly has no team sign-in yet.
 */
const teamSessionSignedIn = async (prisma: PrismaClient, scope: { organizationId: string; teamId: string }) =>
  await prisma.agentBrowser.count({ where: {
    organizationId: scope.organizationId, teamId: scope.teamId, kind: 'team', status: 'active',
    logins: { some: { teamShareConfirmedAt: { not: null } } },
  } }) > 0

/**
 * A channel's services as the Services section shows them, oldest first, each
 * with today's request count (UTC), its newest unsuccessful request, whether
 * it still stands on its saver's authority, and — for a browser service —
 * the origins known to have no team sign-in yet. The caller has already
 * decided the reader may see the channel (`findCommsServiceEndpoint`).
 */
export const listCommsEndpointServices = async (
  prisma: PrismaClient,
  endpoint: { id: string; organizationId: string; teamId: string },
  deps: CommsSourceAuthorityDeps = {},
  options: { serviceId?: string; now?: Date } = {},
): Promise<CommsEndpointServices> => {
  const rows = await prisma.commsEndpointService.findMany({
    where: { endpointId: endpoint.id, organizationId: endpoint.organizationId,
      ...(options.serviceId ? { id: options.serviceId } : {}) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  if (rows.length === 0) return { services: [] }
  const ids = rows.map((row) => row.id)
  const [counts, failures] = await Promise.all([
    prisma.commsServiceRequest.groupBy({
      by: ['serviceId'], _count: { _all: true },
      where: { serviceId: { in: ids }, createdAt: { gte: startOfUtcDay(options.now ?? new Date()) } },
    }),
    Promise.all(ids.map((serviceId) => prisma.commsServiceRequest.findFirst({
      where: { serviceId, status: { in: [...FAILURE_STATUSES] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, status: true, failureReason: true, settledAt: true, createdAt: true },
    }))),
  ])
  const capabilities = rows.map((row) => CommsServiceCapabilitySchema.parse(row.capability))
  const signedIn = capabilities.some((capability) => capability.kind === 'team_browser')
    ? await teamSessionSignedIn(prisma, endpoint) : true
  const services = await Promise.all(rows.map(async (row, index): Promise<CommsEndpointServiceRecord> => {
    const capability = capabilities[index]!
    const failure = failures[index]
    const lastFailure: CommsServiceLastFailure | null = failure ? {
      requestId: failure.id,
      status: failure.status as CommsServiceLastFailure['status'],
      reason: failure.failureReason,
      at: (failure.settledAt ?? failure.createdAt).toISOString(),
    } : null
    const authority = await prepareCommsServiceGrantAuthority(prisma, {
      organizationId: endpoint.organizationId, serviceId: row.id,
    }, deps)
    return {
      id: row.id,
      name: row.name,
      procedure: row.procedure,
      fields: CommsServiceFieldsSchema.parse(row.fields),
      capability,
      effect: row.effect,
      identity: row.identity,
      approval: row.approval,
      limits: CommsServiceLimitsSchema.parse(row.limits),
      revision: row.revision,
      pausedAt: row.pausedAt?.toISOString() ?? null,
      healthReason: row.healthReason,
      authorized: await authority(prisma as unknown as Prisma.TransactionClient),
      originsWithoutTeamSignIn: capability.kind === 'team_browser' && !signedIn ? capability.origins : [],
      todayCount: counts.find((count) => count.serviceId === row.id)?._count._all ?? 0,
      lastFailure,
      updatedAt: row.updatedAt.toISOString(),
    }
  }))
  return { services }
}
