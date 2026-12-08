import { resolveConnectionForRun } from '@nessie/browser-cloud'
import { mcpInstanceReachWhere } from '@nessie/db'
import {
  disambiguateConnectionDisplayNames,
  presentAppConnection,
  resolveMcpUserAccess,
  storeCatalogWhere,
} from '@nessie/mcp-manage'
import { CommsEndpointServiceRecordSchema, isAdminActor, type AuthorizedActionContext,
  type CommsEndpointServiceInputBody, type CommsEndpointServiceRecord } from '@nessie/schemas'
import {
  CommsEndpointServiceError, deleteCommsEndpointService, findCommsServiceEndpoint,
  listCommsEndpointServices, listCommsServiceEndpoints, setCommsEndpointService, setCommsEndpointServicePaused,
  type CommsServiceWriter, type CommsServiceWriterDeps,
} from '@nessie/team-admin'

import type { RouteDeps } from '../../routes/types.js'
import { visibleCommsTeamIds } from './access.js'

/** Services spend the team's browser, never the requesting person's private browser. */
const writerDeps: CommsServiceWriterDeps = {
  teamBrowserAvailable: async (client, scope) =>
    await resolveConnectionForRun(client, { ...scope, requestedByUserId: null }) !== null,
}

/** The same selected-team writer and readback for the channel UI and paired MCP programs. */
export const createCommsEndpointServiceAccess = (deps: Pick<RouteDeps,
  'prisma' | 'humanAuthority' | 'uoaAssuranceResolver'>) => {
  const { prisma } = deps
  const sourceDeps = { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver }
  const withConnections = async (actor: AuthorizedActionContext, rows: CommsEndpointServiceRecord[]) => {
    const ids = rows.flatMap((row) => row.capability.kind === 'connector' ? [row.capability.instanceId] : [])
    if (ids.length === 0) return rows
    const access = await resolveMcpUserAccess(prisma, actor.tenant.organizationId,
      actor.actor.actorId, actor.tenant.teamId, undefined, actor)
    // Read only named instances through the same selected-team reach and catalogue visibility as Apps.
    const instances = access.organizationAuthorized === false ? [] : await prisma.mcpServerInstance.findMany({
      where: { organizationId: actor.tenant.organizationId, id: { in: ids },
        ...mcpInstanceReachWhere({ userId: actor.actor.actorId, ...access }),
        catalogEntry: { is: storeCatalogWhere(actor) } },
      select: {
        id: true, accountLabel: true, createdAt: true, scopeType: true, scopeId: true,
        lifecycleState: true, healthLastCheckedAt: true,
        catalogEntry: { select: { id: true, slug: true, label: true, displayName: true } },
      },
    })
    const createdAtById = new Map(instances.map((instance) => [instance.id, instance.createdAt]))
    const byCatalog = new Map<string, Array<{
      id: string
      displayName: string
      appKey: string
      appName: string
    }>>()
    for (const instance of instances) {
      const appName = instance.catalogEntry.displayName ?? instance.catalogEntry.label
      const account = presentAppConnection(instance, appName,
        { canDisconnect: false, canReconnect: false, canRefreshCapabilities: false })
      const list = byCatalog.get(instance.catalogEntry.id)
      const entry = {
        id: instance.id,
        displayName: account.displayName,
        appKey: instance.catalogEntry.slug ?? instance.catalogEntry.id,
        appName,
      }
      if (list) list.push(entry)
      else byCatalog.set(instance.catalogEntry.id, [entry])
    }
    const contexts = new Map<string, {
      instanceId: string
      appKey: string
      appName: string
      accountName: string
    }>()
    for (const group of byCatalog.values()) {
      for (const item of disambiguateConnectionDisplayNames(group, createdAtById)) {
        contexts.set(item.id, {
          instanceId: item.id,
          appKey: item.appKey,
          appName: item.appName,
          accountName: item.displayName,
        })
      }
    }
    return rows.map((row) => row.capability.kind === 'connector'
      ? { ...row, connectorContext: contexts.get(row.capability.instanceId) ?? null } : row)
  }
  const writerFor = async (actor: AuthorizedActionContext): Promise<CommsServiceWriter> => {
    const [teamId] = await visibleCommsTeamIds(prisma, actor)
    if (!teamId) throw new CommsEndpointServiceError('NOT_FOUND', 'Channel or service not found')
    return { organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
      organizationAdmin: isAdminActor(actor), sourceActor: actor }
  }
  const record = async (actor: AuthorizedActionContext, writer: CommsServiceWriter,
    endpointId: string, serviceId: string) => {
    const { services } = await listCommsEndpointServices(prisma, {
      id: endpointId, organizationId: writer.organizationId, teamId: writer.teamId,
    }, sourceDeps, { serviceId })
    return CommsEndpointServiceRecordSchema.parse((await withConnections(actor, services))[0])
  }
  return {
    async channels(actor: AuthorizedActionContext) {
      return listCommsServiceEndpoints(prisma, await writerFor(actor))
    },
    async list(actor: AuthorizedActionContext, endpointId: string) {
      const endpoint = await findCommsServiceEndpoint(prisma, await writerFor(actor), endpointId)
      if (!endpoint) throw new CommsEndpointServiceError('NOT_FOUND', 'Channel not found')
      const result = await listCommsEndpointServices(prisma, endpoint, sourceDeps)
      return { services: await withConnections(actor, result.services) }
    },
    async save(actor: AuthorizedActionContext, endpointId: string, serviceId: string,
      service: CommsEndpointServiceInputBody) {
      const writer = await writerFor(actor)
      await setCommsEndpointService(prisma, { writer, endpointId, serviceId, service }, writerDeps)
      return record(actor, writer, endpointId, serviceId)
    },
    async pause(actor: AuthorizedActionContext, endpointId: string, serviceId: string, paused: boolean) {
      const writer = await writerFor(actor)
      await setCommsEndpointServicePaused(prisma, { writer, endpointId, serviceId, paused })
      return record(actor, writer, endpointId, serviceId)
    },
    async remove(actor: AuthorizedActionContext, endpointId: string, serviceId: string) {
      return deleteCommsEndpointService(prisma, { writer: await writerFor(actor), endpointId, serviceId })
    },
  }
}
