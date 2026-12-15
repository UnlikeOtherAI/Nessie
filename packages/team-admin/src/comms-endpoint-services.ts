import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  COMMS_SERVICE_LIMITS,
  CommsEndpointServiceInputSchema,
  type AuthorizedActionContext,
  type CommsEndpointServiceInputBody,
  type CommsServiceCapability,
} from '@nessie/schemas'

import { sharedClientsEndpointWhere } from './personal-sms-scope.js'
import { captureCommsSourceAuthority } from './comms-source-authority.js'

/*
 * What a customer may ask a Clients channel to do (docs/standards/clients-services.md).
 * A service is the channel's, and this module is its one writer: the route
 * `PUT /api/v1/comms/endpoints/:id/services/:serviceId` and the PA/Designer tool
 * `clients_service_configure` call the same functions, under the endpoint's
 * advisory lock — the same lock the channel's agent writer takes.
 */

type Client = PrismaClient | Prisma.TransactionClient

export type CommsEndpointServiceErrorCode =
  | 'NOT_FOUND' | 'SERVICES_UNAVAILABLE' | 'NAME_TAKEN' | 'SERVICE_LIMIT' | 'AUTOMATIC_NEEDS_MANAGER'
  | 'SENDER_ON_WEBSITE' | 'NO_TEAM_BROWSER' | 'CAPABILITY_UNAVAILABLE' | 'OPEN_REQUESTS'

export class CommsEndpointServiceError extends Error {
  readonly status: number

  constructor(readonly code: CommsEndpointServiceErrorCode, message: string) {
    super(message)
    this.name = 'CommsEndpointServiceError'
    this.status = code === 'NOT_FOUND' ? 404 : 409
  }
}

const notFound = () => new CommsEndpointServiceError('NOT_FOUND', 'Channel or service not found')

/**
 * The person saving. `organizationAdmin` is their live owner/admin standing,
 * resolved by the caller from the request's or the run's current entitlements
 * (`isAdminActor`, `resolveLiveActingMember`) — a local membership copy grants
 * nothing in a UOA-bound organisation. `teamId` is their selected team: a
 * channel of another team answers as not found.
 */
export type CommsServiceWriter = {
  organizationId: string
  teamId: string
  userId: string
  organizationAdmin: boolean
  sourceActor?: AuthorizedActionContext
}

export type CommsServiceWriterDeps = {
  /**
   * Whether the team may use an active cloud browser connection — the
   * `@nessie/browser-cloud` `resolveConnectionForRun` cascade with no
   * requester, since a service run spends the team's browser, never a person's.
   */
  teamBrowserAvailable: (client: Client, input: { organizationId: string; teamId: string }) => Promise<boolean>
}

/** The channels a service can live on: the ones an agent can answer. */
const SERVICE_PROVIDERS = ['facebook', 'instagram', 'sms', 'email', 'web'] as const
const isServiceProvider = (provider: string): boolean => (SERVICE_PROVIDERS as readonly string[]).includes(provider)

/** The requests a delete would cascade away while they are still in flight. */
export const OPEN_SERVICE_REQUEST_STATUSES = ['proposed', 'awaiting_approval', 'running'] as const

export type CommsServiceEndpoint = {
  id: string; organizationId: string; teamId: string; provider: string; status: string; label: string
  /** Whether the writer holds the channel's `manager` grant, not merely owner/admin standing. */
  manager: boolean
}

/**
 * The channel when this person may define its services: it is in their
 * selected team, and they hold its `manager` grant or are an organisation
 * owner or admin (docs/standards/organization-administration.md). Null
 * otherwise, which every caller answers as not found.
 */
export const findCommsServiceEndpoint = async (
  client: Client,
  writer: CommsServiceWriter,
  endpointId: string,
): Promise<CommsServiceEndpoint | null> => {
  const [endpoint, grant, member] = await Promise.all([
    client.commsEndpoint.findFirst({
      where: { ...sharedClientsEndpointWhere, personalOwnerUserId: null, id: endpointId,
        organizationId: writer.organizationId, teamId: writer.teamId },
      select: { id: true, organizationId: true, teamId: true, provider: true, status: true, label: true },
    }),
    client.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId, userId: writer.userId } }, select: { role: true },
    }),
    // A deactivated local member manages nothing; a live UOA caller's standing
    // was proven by the caller and is captured again when saving.
    writer.sourceActor ? null : client.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: writer.organizationId, userId: writer.userId } },
      select: { deactivatedAt: true },
    }),
  ])
  if (!endpoint || (!writer.sourceActor && (!member || member.deactivatedAt))) return null
  const manager = grant?.role === 'manager'
  return manager || writer.organizationAdmin ? { ...endpoint, manager } : null
}

/** The connected channels in the writer's selected team whose services they may define, oldest first. */
export const listCommsServiceEndpoints = async (
  client: Client,
  writer: CommsServiceWriter,
): Promise<Array<{ id: string; label: string; provider: string }>> => client.commsEndpoint.findMany({
  where: {
    ...sharedClientsEndpointWhere, personalOwnerUserId: null, organizationId: writer.organizationId,
      teamId: writer.teamId,
    provider: { in: [...SERVICE_PROVIDERS] },
    status: { not: 'disconnected' },
    ...(writer.organizationAdmin ? {} : { grants: { some: { userId: writer.userId, role: 'manager' } } }),
  },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  select: { id: true, label: true, provider: true },
})

const lockEndpoint = async (tx: Prisma.TransactionClient, writer: CommsServiceWriter, endpointId: string) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpointId}))`
  const endpoint = await findCommsServiceEndpoint(tx, writer, endpointId)
  if (!endpoint) throw notFound()
  return endpoint
}

const serviceOnEndpoint = async (tx: Prisma.TransactionClient, endpointId: string, serviceId: string) => {
  const service = await tx.commsEndpointService.findUnique({ where: { id: serviceId } })
  return service && service.endpointId === endpointId ? service : null
}

const discoveredToolNames = (value: unknown): Set<string> => new Set(Array.isArray(value)
  ? value.flatMap((tool) => tool && typeof tool === 'object' && typeof (tool as { name?: unknown }).name === 'string'
    ? [(tool as { name: string }).name] : [])
  : [])

/** The capability must be one the channel's team may use, structurally, before anything runs on it. */
const checkCapability = async (
  tx: Prisma.TransactionClient,
  endpoint: CommsServiceEndpoint,
  writer: CommsServiceWriter,
  capability: CommsServiceCapability,
  deps: CommsServiceWriterDeps,
): Promise<void> => {
  const scope = { organizationId: endpoint.organizationId, teamId: endpoint.teamId }
  if (capability.kind === 'team_browser') {
    if (!await deps.teamBrowserAvailable(tx, scope)) {
      throw new CommsEndpointServiceError('NO_TEAM_BROWSER',
        'Cloud browsers are unavailable. Ask an instance superuser to check Admin > Super users > Cloud browsers.')
    }
    return
  }
  if (capability.kind === 'connector') {
    // The team's own connections and the organisation's shared ones; never a person's.
    const instance = await tx.mcpServerInstance.findFirst({
      where: { id: capability.instanceId, organizationId: endpoint.organizationId,
        OR: [{ scopeType: 'organization' }, { scopeType: 'team', scopeId: endpoint.teamId }] },
      select: { discoveredTools: true },
    })
    if (!instance) {
      throw new CommsEndpointServiceError('CAPABILITY_UNAVAILABLE', 'That connector is not installed for this team.')
    }
    const offered = discoveredToolNames(instance.discoveredTools)
    const missing = capability.toolNames.filter((name) => !offered.has(name))
    if (missing.length > 0) {
      throw new CommsEndpointServiceError('CAPABILITY_UNAVAILABLE',
        `The connector does not offer: ${missing.join(', ')}.`)
    }
    return
  }
  // A calendar service books as the person whose authority it runs under, so
  // it must be their own Google account in this team.
  const account = await tx.commsConnection.findFirst({
    where: { id: capability.accountId, organizationId: endpoint.organizationId, teamId: endpoint.teamId,
      ownerUserId: writer.userId, provider: 'google', status: { not: 'disconnected' } },
    select: { id: true },
  })
  if (!account) {
    throw new CommsEndpointServiceError('CAPABILITY_UNAVAILABLE',
      'Choose a Google account you connected in this team.')
  }
}

type ServiceChange = 'created' | 'updated' | 'paused' | 'resumed' | 'deleted'

/** `clients.service.configured`: ids and settings, never a procedure, field or customer value. */
const audit = (
  tx: Prisma.TransactionClient,
  writer: CommsServiceWriter,
  service: { id: string; endpointId: string; revision: number; effect: string; approval: string; capability: unknown },
  change: ServiceChange,
) => writeAuditEntryInTransaction(tx, {
  organizationId: writer.organizationId, teamId: writer.teamId, actorType: 'user', actorId: writer.userId,
  action: 'clients.service.configured', resourceType: 'comms_endpoint_service', resourceId: service.id,
  outcome: 'success', requestId: randomUUID(),
  metadata: { change, endpointId: service.endpointId, revision: service.revision, effect: service.effect,
    approval: service.approval, capability: (service.capability as { kind?: string } | null)?.kind ?? null },
})

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

const nameTaken = () => new CommsEndpointServiceError('NAME_TAKEN', 'This channel already has a service with that name.')

/**
 * Create a service with this id, or replace the one that has it. Every save
 * re-authorizes the service as its saver's (`grantedByUserId`,
 * `authorizationOrigin`) and bumps `revision`, so a request proposed against
 * the old definition no longer matches it. An `automatic` service runs on its
 * saver's standing grant, so only someone holding the channel's `manager`
 * grant may save one — owner/admin standing alone may save `ask` services,
 * whose Approve is the authority.
 */
export const setCommsEndpointService = async (
  prisma: PrismaClient,
  input: { writer: CommsServiceWriter; endpointId: string; serviceId: string; service: CommsEndpointServiceInputBody },
  deps: CommsServiceWriterDeps,
): Promise<{ serviceId: string; revision: number }> => {
  const service = CommsEndpointServiceInputSchema.parse(input.service)
  const { writer } = input
  try {
    return await prisma.$transaction(async (tx) => {
      const endpoint = await lockEndpoint(tx, writer, input.endpointId)
      if (!isServiceProvider(endpoint.provider) || endpoint.status === 'disconnected') {
        throw new CommsEndpointServiceError('SERVICES_UNAVAILABLE', 'Services cannot be added to this channel.')
      }
      if (endpoint.provider === 'web' && service.identity === 'sender') {
        throw new CommsEndpointServiceError('SENDER_ON_WEBSITE',
          'A website visitor is anonymous, so a website chat offers only services that need no sender.')
      }
      if (service.approval === 'automatic' && !endpoint.manager) {
        throw new CommsEndpointServiceError('AUTOMATIC_NEEDS_MANAGER',
          'Only a manager of this channel can let a service run without asking first.')
      }
      const existing = await tx.commsEndpointService.findUnique({ where: { id: input.serviceId },
        select: { endpointId: true, healthReason: true } })
      if (existing && existing.endpointId !== endpoint.id) throw notFound()
      if (!existing && await tx.commsEndpointService.count({ where: { endpointId: endpoint.id } })
        >= COMMS_SERVICE_LIMITS.servicesPerEndpoint) {
        throw new CommsEndpointServiceError('SERVICE_LIMIT',
          `A channel can offer at most ${COMMS_SERVICE_LIMITS.servicesPerEndpoint} services.`)
      }
      if (await tx.commsEndpointService.findFirst({ where: { endpointId: endpoint.id, name: service.name,
        id: { not: input.serviceId } }, select: { id: true } })) throw nameTaken()
      await checkCapability(tx, endpoint, writer, service.capability, deps)
      const authorizationOrigin = await captureCommsSourceAuthority(tx, {
        organizationId: writer.organizationId, teamId: endpoint.teamId, userId: writer.userId,
      }, writer.sourceActor)
      const definition = {
        name: service.name, procedure: service.procedure,
        fields: service.fields as Prisma.InputJsonValue, capability: service.capability as Prisma.InputJsonValue,
        limits: service.limits as Prisma.InputJsonValue,
        effect: service.effect, identity: service.identity, approval: service.approval,
        grantedByUserId: writer.userId, authorizationOrigin,
      }
      const saved = existing
        ? await tx.commsEndpointService.update({ where: { id: input.serviceId },
          // Saving again under a standing grant is the explicit recovery from a
          // capability-health pause (docs/standards/capability-health-alerts.md);
          // a pause a person chose stays until they resume it.
          data: { ...definition, revision: { increment: 1 },
            ...(existing.healthReason ? { pausedAt: null, healthReason: null } : {}) } })
        : await tx.commsEndpointService.create({ data: { ...definition, id: input.serviceId,
          organizationId: endpoint.organizationId, teamId: endpoint.teamId, endpointId: endpoint.id } })
      await audit(tx, writer, saved, existing ? 'updated' : 'created')
      return { serviceId: saved.id, revision: saved.revision }
    })
  } catch (error) {
    // The unique index is the backstop behind the locked name check.
    if (isUniqueViolation(error)) throw nameTaken()
    throw error
  }
}

/**
 * Pause or resume a service. A paused service is offered to no customer and
 * starts no run; resuming clears a capability-health pause with it. Neither
 * re-authorizes the service nor changes its revision.
 */
export const setCommsEndpointServicePaused = async (
  prisma: PrismaClient,
  input: { writer: CommsServiceWriter; endpointId: string; serviceId: string; paused: boolean },
): Promise<{ serviceId: string; pausedAt: Date | null }> => prisma.$transaction(async (tx) => {
  await lockEndpoint(tx, input.writer, input.endpointId)
  const service = await serviceOnEndpoint(tx, input.endpointId, input.serviceId)
  if (!service) throw notFound()
  if ((service.pausedAt !== null) === input.paused) return { serviceId: service.id, pausedAt: service.pausedAt }
  const saved = await tx.commsEndpointService.update({ where: { id: service.id }, data: input.paused
    ? { pausedAt: new Date() } : { pausedAt: null, healthReason: null } })
  await audit(tx, input.writer, saved, input.paused ? 'paused' : 'resumed')
  return { serviceId: saved.id, pausedAt: saved.pausedAt }
})

/**
 * Delete a service. Its requests go with it, so a service with a request
 * still in flight — proposed, awaiting approval or running — is refused, and
 * the manager is told to pause it and wait instead.
 */
export const deleteCommsEndpointService = async (
  prisma: PrismaClient,
  input: { writer: CommsServiceWriter; endpointId: string; serviceId: string },
): Promise<{ deleted: true }> => prisma.$transaction(async (tx) => {
  await lockEndpoint(tx, input.writer, input.endpointId)
  const service = await serviceOnEndpoint(tx, input.endpointId, input.serviceId)
  if (!service) throw notFound()
  const open = await tx.commsServiceRequest.count({ where: { serviceId: service.id,
    status: { in: [...OPEN_SERVICE_REQUEST_STATUSES] } } })
  if (open > 0) {
    throw new CommsEndpointServiceError('OPEN_REQUESTS',
      'A customer request for this service is still open. Pause the service and delete it once that request ends.')
  }
  await tx.commsEndpointService.delete({ where: { id: service.id } })
  await audit(tx, input.writer, service, 'deleted')
  return { deleted: true as const }
})
