import { randomUUID } from 'node:crypto'

import { resolveConnectionForRun } from '@nessie/browser-cloud'
import { CLIENTS_SERVICE_CONFIGURE_TOOL_ID, type CommsEndpointServiceInputBody } from '@nessie/schemas'
import { ClientsServiceConfigureInputSchema } from '@nessie/runtime'
import {
  CommsEndpointServiceError, CommsSourceAuthorityError, deleteCommsEndpointService, findCommsServiceEndpoint,
  listCommsEndpointServices, listCommsServiceEndpoints, setCommsEndpointService, setCommsEndpointServicePaused,
  type CommsServiceWriter, type CommsServiceWriterDeps,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'

const writerDeps: CommsServiceWriterDeps = {
  teamBrowserAvailable: async (client, scope) =>
    await resolveConnectionForRun(client, { ...scope, requestedByUserId: null }) !== null,
}

const result = (inputSummary: string, output: unknown): ToolExecutionResult => ({
  toolName: CLIENTS_SERVICE_CONFIGURE_TOOL_ID, inputSummary, outputPreview: JSON.stringify(output),
})

/** A writer refusal is the person's answer, in the route's words; anything else is a fault. */
const explain = (error: unknown): never => {
  if (error instanceof CommsEndpointServiceError) throw new Error(error.message)
  if (error instanceof CommsSourceAuthorityError) {
    throw new Error(error.status === 'denied'
      ? 'That Clients channel is not available to manage in this team.'
      : 'Your account authority could not be checked just now. Try again.')
  }
  throw error
}

/**
 * The Services section of a Clients channel, as the person asking
 * (docs/standards/clients-services.md): the same `@nessie/team-admin` writer
 * and authority as `PUT /api/v1/comms/endpoints/:id/services/:serviceId`, inside
 * the run's selected team, with the person's live owner/admin standing.
 */
export const runClientsServiceConfigureTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const input = ClientsServiceConfigureInputSchema.parse(args)
  const member = await resolveLiveActingMember(context)
  const writer: CommsServiceWriter = {
    organizationId: member.organizationId, teamId: member.teamId, userId: member.userId,
    organizationAdmin: member.isOrganizationAdmin, sourceActor: member.actorContext,
  }
  if (input.endpointId === undefined) {
    const channels = await listCommsServiceEndpoints(context.prisma, writer)
    return result('channels', { channels: channels.map((channel) => ({ ...channel,
      settingsUrl: `/comms/accounts/${channel.id}` })) })
  }
  const endpointId = input.endpointId
  const summary = `endpointId=${endpointId} action=${input.action}`
  const endpoint = await findCommsServiceEndpoint(context.prisma, writer, endpointId)
  if (!endpoint) throw new Error('That Clients channel is not available to manage in this team.')
  const serviceId = input.serviceId ?? randomUUID()
  try {
    if (input.action === 'save') {
      await setCommsEndpointService(context.prisma, { writer, endpointId, serviceId,
        service: input.service as CommsEndpointServiceInputBody }, writerDeps)
    } else if (input.action === 'pause' || input.action === 'resume') {
      await setCommsEndpointServicePaused(context.prisma, { writer, endpointId, serviceId,
        paused: input.action === 'pause' })
    } else if (input.action === 'delete') {
      await deleteCommsEndpointService(context.prisma, { writer, endpointId, serviceId })
    }
    const { services } = await listCommsEndpointServices(context.prisma, endpoint, {
      humanAuthority: context.humanAuthorityAdmission, assuranceResolver: context.uoaAssuranceResolver,
    })
    return result(summary, {
      endpointId, channel: endpoint.label, provider: endpoint.provider, settingsUrl: `/comms/accounts/${endpointId}`,
      ...(input.action === 'read' ? {} : { changed: { action: input.action, serviceId } }),
      services,
    })
  } catch (error) {
    return explain(error)
  }
}
