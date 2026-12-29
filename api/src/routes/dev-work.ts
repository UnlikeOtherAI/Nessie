import { readDevBuilds, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { routeParams } from '../lib/request-input.js'
import { selectedTeamIdOf } from '@nessie/db'
import { createMcpSecretResolver, DevT3Error, devT3Connection, linkedThreadLog } from '@nessie/mcp-manage'
import { DevWorkListQuerySchema, DevWorkListSchema, DevWorkDetailSchema, DevSessionLogQuerySchema,
  DevSessionLogSchema, TICKET_USAGE_DETAIL_HEADER } from '@nessie/schemas'
import { isUuid } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { readDevWork, readDevDetail } from '../services/dev-work.js'
import { getTask } from '../services/tasks.js'
import { withTicketT3Organize } from '../services/dev-thread-organize.js'
import { wantsBuildEvidence } from './dev-builds.js'
import type { AuthorizedActionContext, DevSessionLogQuery } from '@nessie/schemas'
import type { T3SessionDeps } from '../services/dev-t3-local-session.js'
import type { RouteDeps } from './types.js'

export function registerDevWorkRoutes(app: FastifyInstance, deps: RouteDeps) {
  const { requireActorContext, requireUserActor, prisma, taskVisibilityFor } = deps
  const resolver = createMcpSecretResolver(prisma, deps.encryptionKeyRing)
  app.get('/api/v1/executors/dev/work', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const query = DevWorkListQuerySchema.safeParse(request.query)
    if (!query.success) return sendApiError(reply, 400, 'INVALID_INPUT', 'Invalid work query.')
    try {
      return createApiResponse(DevWorkListSchema.parse(await readDevWork(prisma, resolver, actor,
        await taskVisibilityFor(actor), query.data)))
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      return sendApiError(reply, 400, 'INVALID_INPUT', 'Invalid work cursor.')
    }
  })
  app.get('/api/v1/executors/dev/work/:taskId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const { taskId } = routeParams(request.params, 'taskId')
    const detail = await ticketDetail(
      deps, actor, taskId, wantsBuildEvidence(request.headers),
      request.headers[TICKET_USAGE_DETAIL_HEADER] === '1',
    )
    if (!detail) return sendApiError(reply, 404, 'NOT_FOUND', 'Ticket work not found.')
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(detail)
  })
  app.get('/api/v1/executors/dev/sessions/:sessionId/log', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const { sessionId } = routeParams(request.params, 'sessionId')
    const query = DevSessionLogQuerySchema.safeParse(request.query)
    if (!query.success) return sendApiError(reply, 400, 'INVALID_INPUT', 'Invalid log query.')
    const result = await ticketLog(deps, actor, sessionId, query.data)
    return 'error' in result ? sendApiError(reply, result.status, result.code, result.error) : createApiResponse(result)
  })
}

export async function ticketDetail(deps: T3SessionDeps, actor: AuthorizedActionContext,
  taskId: string, includeBuilds: boolean, includeUsageDetail = true) {
  const { prisma, taskVisibilityFor } = deps
  const resolver = createMcpSecretResolver(prisma, deps.encryptionKeyRing)
  const detail = isUuid(taskId) && await readDevDetail(prisma, resolver, actor,
    await taskVisibilityFor(actor), taskId)
  if (!detail) return null
  const [builds, sessions] = await Promise.all([
    includeBuilds && process.env.NESSIE_BUILDERELLA_CONFIG ? readDevBuilds({
      db: prisma, encryption: deps.encryptionKeyRing, actor, projectId: detail.project.id, taskId: detail.taskId,
    }) : undefined,
    withTicketT3Organize(deps, actor, detail.sessions),
  ])
  const parsed = DevWorkDetailSchema.parse({ ...detail, sessions,
    ...(builds && (builds.jobs.length || builds.coverage) ? { builds } : {}),
  })
  if (includeUsageDetail || !parsed.usage) return parsed
  // Legacy open browser tabs validate `DevTicketUsageSchema` strictly without `provider` or `agentRows`.
  const hasT3 = parsed.sessions.some(session => session.source === 't3')
  const { usage, ...rest } = parsed
  if (!hasT3) return rest
  return {
    ...rest,
    usage: {
      missingRuns: usage.missingRuns,
      rows: usage.rows.map(({ provider: _provider, ...row }) => row),
    },
  }
}

const failure = (status: number, code: string, error: string) => ({ status, code, error })

export async function ticketLog(deps: T3SessionDeps, actor: AuthorizedActionContext,
  sessionId: string, query: DevSessionLogQuery) {
  const { prisma, taskVisibilityFor } = deps
  const resolver = createMcpSecretResolver(prisma, deps.encryptionKeyRing)
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const link = isUuid(sessionId) ? await prisma.devThreadLink.findFirst({ where: { id: sessionId,
    organizationId, teamId } }) : null
  if (!link || !await getTask(prisma, link.taskId, organizationId, await taskVisibilityFor(actor),
    actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)) {
    return failure(404, 'NOT_FOUND', 'Ticket session not found.')
  }
  const basis = [{ scopeType: 'project', scopeId: link.projectId }]
  const viewer = await resolveDisclosureViewer(prisma, organizationId, actor.actor.actorId, {
    teamId, uoaIdentity: actor.actionContext.uoaIdentity, sourceActor: actor, requiredScopes: basis,
  })
  if (!viewerSatisfiesBasis(basis, viewer)) {
    return failure(404, 'NOT_FOUND', 'Ticket session not found.')
  }
  if (!link.threadId) return failure(409, 'SESSION_STARTING',
    'The thread launch is waiting for confirmation.')
  const env = await prisma.devEnvironment.findFirstOrThrow({ where: { id: link.environmentId,
    organizationId, teamId } })
  if (!env.instanceId) return failure(410, 'ENVIRONMENT_REMOVED', 'This environment was disconnected.')
  try {
    const verifiedMachine = env.machineId
      && await verifiedDevEnvironmentMachine(prisma, env, env.instanceId, env.machineId)
    const machine = verifiedMachine ? await prisma.executor.findFirst({
      where: { id: verifiedMachine, organizationId },
      select: { id: true, label: true } }) : null
    const { client } = await devT3Connection(prisma, resolver, organizationId, env.instanceId, null)
    const log = await linkedThreadLog(prisma, client, link, query, machine)
    const [session] = await withTicketT3Organize(deps, actor, [log.session])
    return DevSessionLogSchema.parse({ ...log, session })
  } catch (error) {
    if (error instanceof RangeError) return failure(400, 'INVALID_INPUT', 'Invalid log cursor.')
    if (!(error instanceof DevT3Error)) throw error
    return failure(502, error.state, error.message)
  }
}
