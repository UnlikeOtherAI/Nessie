import { resolveConnectionForRun } from '@nessie/browser-cloud'
import { CommsEndpointServiceRecordSchema, isAdminActor, type AuthorizedActionContext,
  type CommsEndpointServiceInputBody } from '@nessie/schemas'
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
  const writerFor = async (actor: AuthorizedActionContext): Promise<CommsServiceWriter> => {
    const [teamId] = await visibleCommsTeamIds(prisma, actor)
    if (!teamId) throw new CommsEndpointServiceError('NOT_FOUND', 'Channel or service not found')
    return { organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
      organizationAdmin: isAdminActor(actor), sourceActor: actor }
  }
  const record = async (writer: CommsServiceWriter, endpointId: string, serviceId: string) => {
    const { services } = await listCommsEndpointServices(prisma, {
      id: endpointId, organizationId: writer.organizationId, teamId: writer.teamId,
    }, sourceDeps, { serviceId })
    return CommsEndpointServiceRecordSchema.parse(services[0])
  }
  return {
    async channels(actor: AuthorizedActionContext) {
      return listCommsServiceEndpoints(prisma, await writerFor(actor))
    },
    async list(actor: AuthorizedActionContext, endpointId: string) {
      const endpoint = await findCommsServiceEndpoint(prisma, await writerFor(actor), endpointId)
      if (!endpoint) throw new CommsEndpointServiceError('NOT_FOUND', 'Channel not found')
      return listCommsEndpointServices(prisma, endpoint, sourceDeps)
    },
    async save(actor: AuthorizedActionContext, endpointId: string, serviceId: string,
      service: CommsEndpointServiceInputBody) {
      const writer = await writerFor(actor)
      await setCommsEndpointService(prisma, { writer, endpointId, serviceId, service }, writerDeps)
      return record(writer, endpointId, serviceId)
    },
    async pause(actor: AuthorizedActionContext, endpointId: string, serviceId: string, paused: boolean) {
      const writer = await writerFor(actor)
      await setCommsEndpointServicePaused(prisma, { writer, endpointId, serviceId, paused })
      return record(writer, endpointId, serviceId)
    },
    async remove(actor: AuthorizedActionContext, endpointId: string, serviceId: string) {
      return deleteCommsEndpointService(prisma, { writer: await writerFor(actor), endpointId, serviceId })
    },
  }
}
