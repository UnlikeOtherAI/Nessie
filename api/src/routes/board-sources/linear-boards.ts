import type { FastifyInstance, FastifyReply } from 'fastify'
import { resolveBoardSourceAdapter } from '@nessie/board-sources'
import { selectedTeamIdOf } from '@nessie/db'
import { LinearBoardConfigSchema, LinearBoardSetupRecordSchema, PutLinearBoardConfigBodySchema,
  parseLinearBoardConfig, type AuthorizedActionContext } from '@nessie/schemas'
import { isBoardSourceCredentialError, loadBoardSourceConnectionContext,
  putLinearBoardConfiguration, readLinearSourceAuthority } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import type { RouteDeps } from '../types.js'

const refusal = (reply: FastifyReply, error: unknown) => {
  const code = error instanceof Error ? error.message : ''
  const messages: Record<string, [number, string]> = {
    SOURCE_NOT_FOUND: [404, 'Source not found.'],
    CONNECTION_NOT_OWNED: [403, 'Only the connection owner can configure its managed boards.'],
    UOA_AUTHORIZATION_UNAVAILABLE: [503, 'Access could not be verified. Try again shortly.'],
    LINEAR_OWNER_ACCESS_REVOKED: [403, 'The connection owner needs access to every destination project.'],
    LINEAR_DESTINATION_FORBIDDEN: [403, 'Choose destination projects you can manage in this team.'],
    LINEAR_DESTINATION_CHANGED: [409, 'A destination changed. Refresh the setup and choose it again.'],
    LINEAR_DESTINATION_NATIVE_DEFAULT: [409,
      'Keep the default board for native tickets; choose a non-default board or create one.'],
    LINEAR_DESTINATION_HAS_NATIVE_TICKETS: [409, 'Choose an empty board or create a managed board.'],
    LINEAR_PROJECT_NOT_ACTIVE: [409, 'That Linear project is no longer active. Refresh the project list.'],
    LINEAR_PUBLICATION_PENDING: [409, 'Finish or discard pending ticket publications before changing routes.'],
    LINEAR_SOURCE_CHANGED_RETRY: [409, 'The source changed during setup. Refresh and try again.'],
  }
  const [status, message] = messages[code] ?? [503, 'Linear setup could not be refreshed. Try again shortly.']
  sendApiError(reply, status, messages[code] ? code : 'LINEAR_SETUP_UNAVAILABLE', message)
  return reply
}

export const registerLinearBoardRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const path = '/api/projects/:projectId/sources/:sourceId/linear-boards'
  const load = async (actor: AuthorizedActionContext, projectId: string, sourceId: string) => {
    if (actor.actor.actorType !== 'user') throw new Error('CONNECTION_NOT_OWNED')
    const source = await deps.prisma.boardSource.findFirst({ where: { id: sourceId, projectId,
      organizationId: actor.tenant.organizationId, provider: 'linear' } })
    if (!source || !await deps.isProjectAccessibleToActor(actor, projectId)) throw new Error('SOURCE_NOT_FOUND')
    const authority = await readLinearSourceAuthority(deps.prisma, sourceId, {
      userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity })
    if (authority.viewer.teamId !== selectedTeamIdOf(actor.tenant)) throw new Error('SOURCE_NOT_FOUND')
    return { source, authority }
  }
  const describe = async (source: Awaited<ReturnType<typeof load>>['source']) => {
    const context = await loadBoardSourceConnectionContext(deps.prisma, source.connectionId, deps.encryptionKeyRing)
    if (isBoardSourceCredentialError(context)) throw new Error('LINEAR_SETUP_UNAVAILABLE')
    return resolveBoardSourceAdapter('linear').describeContainer(context, source.container as Record<string, unknown>)
  }
  app.get(path, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { projectId, sourceId } = request.params as { projectId: string; sourceId: string }
    try {
      const { source } = await load(actor, projectId, sourceId)
      const description = await describe(source)
      return createApiResponse(LinearBoardSetupRecordSchema.parse({ sourceId,
        configuration: parseLinearBoardConfig(source.linearBoardConfig), projects: description.projects ?? [],
        states: description.states.map(({ id, name }) => ({ id, name })) }))
    } catch (error) { return refusal(reply, error) }
  })
  app.put(path, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (actor.actor.actorType !== 'user') {
      sendApiError(reply, 403, 'FORBIDDEN', 'A human connection owner must configure managed boards.')
      return reply
    }
    const body = parseInput(PutLinearBoardConfigBodySchema, request.body, reply)
    if (!body) return reply
    const { projectId, sourceId } = request.params as { projectId: string; sourceId: string }
    try {
      const { source, authority } = await load(actor, projectId, sourceId)
      const description = await describe(source)
      const config = await putLinearBoardConfiguration(deps.prisma, { sourceId, body, description,
        viewer: authority.viewer, refreshAuthority: () => readLinearSourceAuthority(deps.prisma, sourceId,
          { userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity }) })
      return createApiResponse(LinearBoardConfigSchema.parse(config))
    } catch (error) { return refusal(reply, error) }
  })
}
