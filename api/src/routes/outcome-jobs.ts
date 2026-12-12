import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { AgentSpecialistGraphSchema, customerOutcomeJobRecord, type AuthorizedActionContext } from '@nessie/schemas'
import {
  AgentManagementError, AgentSpecialistError, SpecialistAuthorityUnavailableError, OutcomeJobError, finishOutcomeJob,
  getOutcomeJobRecord, listOutcomeJobs, loadOutcomeJobGraph, saveOutcomeJobTeam, stopOutcomeJob,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resumeOutcomeJobAccess } from '../services/outcome-job-access.js'
import { canReadOutcomeJobAttachment } from '../services/outcome-job-artifact-read.js'
import type { RouteDeps } from './types.js'

const JobParams = z.object({ jobId: z.string().uuid() }).strict()
const AccessParams = JobParams.extend({ blockId: z.string().uuid() })
const ListQuery = z.object({
  rootRunId: z.string().uuid().optional(), originThreadId: z.string().uuid().optional(),
}).strict()
const EmptyBody = z.object({}).strict()

const sendOutcomeError = (reply: FastifyReply, error: unknown) => {
  if (error instanceof OutcomeJobError || error instanceof AgentSpecialistError
    || error instanceof SpecialistAuthorityUnavailableError) {
    return sendApiError(reply, error.statusCode, error.code, error.message)
  }
  if (error instanceof AgentManagementError) return sendApiError(reply, 400, error.code, error.message)
  throw error
}

/** Chat and Sub-agents use the same live, viewer-scoped job projection. */
export const registerOutcomeJobRoutes = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireUserActor'> & Partial<Pick<RouteDeps, 'humanAuthority'>>,
): void => {
  const readOptions = (context: AuthorizedActionContext) => ({
    canReadAttachment: (id: string) => canReadOutcomeJobAttachment(deps.prisma, context, id),
  })
  const record = async (context: AuthorizedActionContext, id: string) =>
    customerOutcomeJobRecord(await getOutcomeJobRecord(deps.prisma, context, id, readOptions(context)))
  const actor = (request: Parameters<RouteDeps['requireActorContext']>[0], reply: FastifyReply) => {
    const context = deps.requireActorContext(request, reply)
    return context && deps.requireUserActor(context, reply) ? context : null
  }
  app.get('/api/v1/agents/outcome-jobs', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const query = parseInput(ListQuery, request.query, reply, 'query')
    if (!query) return reply
    try {
      return createApiResponse((await listOutcomeJobs(deps.prisma, context, query,
        readOptions(context))).map(customerOutcomeJobRecord))
    } catch (error) { return sendOutcomeError(reply, error) }
  })
  app.get('/api/v1/agents/outcome-jobs/:jobId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(JobParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await record(context, params.jobId))
    } catch (error) { return sendOutcomeError(reply, error) }
  })
  app.get('/api/v1/agents/outcome-jobs/:jobId/graph', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(JobParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(AgentSpecialistGraphSchema.parse(
        await loadOutcomeJobGraph(deps.prisma, context, params.jobId),
      ))
    } catch (error) { return sendOutcomeError(reply, error) }
  })
  const action = (
    name: 'finish' | 'stop' | 'save-team',
    apply: (context: AuthorizedActionContext, jobId: string) => Promise<unknown>,
  ) => app.post(`/api/v1/agents/outcome-jobs/:jobId/${name}`, async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(JobParams, request.params, reply, 'params')
    const body = parseInput(EmptyBody, request.body ?? {}, reply)
    if (!params || !body) return reply
    try {
      await apply(context, params.jobId)
      return createApiResponse(await record(context, params.jobId))
    } catch (error) { return sendOutcomeError(reply, error) }
  })
  action('finish', (context, id) => finishOutcomeJob(deps.prisma, context, id))
  action('stop', (context, id) => stopOutcomeJob(deps.prisma, context, id))
  action('save-team', (context, id) => saveOutcomeJobTeam(deps.prisma, context, id))
  app.post('/api/v1/agents/outcome-jobs/:jobId/access/:blockId/resume', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(AccessParams, request.params, reply, 'params')
    const body = parseInput(EmptyBody, request.body ?? {}, reply)
    if (!params || !body) return reply
    try {
      await resumeOutcomeJobAccess(deps.prisma, context, params.jobId, params.blockId, deps.humanAuthority)
      return createApiResponse(await record(context, params.jobId))
    } catch (error) { return sendOutcomeError(reply, error) }
  })
}
