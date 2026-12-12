import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import type { AuthorizedActionContext } from '@nessie/schemas'

import { createApiResponse, parseInput, sendAck, sendApiError, sendCreated } from '../../../platform/http.js'
import {
  CreateIterationBodySchema,
  IterationRecordSchema,
  ProjectInsightsRecordSchema,
  UpdateIterationBodySchema,
} from '../contracts/tasks-board.js'
import type { TasksSectionDeps } from '../deps.js'
import {
  createIteration,
  deleteIteration,
  getProjectInsights,
  listIterations,
  updateIteration,
} from '../services/iterations.js'

const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) })
const IterationIdParamsSchema = z.object({ iterationId: z.string().min(1) })

export const registerIterationRoutes = (
  app: FastifyInstance,
  deps: Pick<
    TasksSectionDeps,
    'isProjectAccessibleToActor' | 'prisma' | 'requireActorContext' | 'requireProjectModifier'
  >,
): void => {
  const { prisma, requireActorContext, requireProjectModifier, isProjectAccessibleToActor } = deps

  // Single seam for every iteration route: a project is only loadable by an
  // org owner or a member of that project, so another team's iterations and
  // delivery insights are not readable org-wide.
  const loadProject = async (actorContext: AuthorizedActionContext, projectId: string) => {
    if (!(await isProjectAccessibleToActor(actorContext, projectId))) return null
    return prisma.project.findFirst({
      where: { id: projectId, organizationId: actorContext.tenant.organizationId },
      select: { id: true, organizationId: true },
    })
  }

  // Resolve an iteration to the project it belongs to, scoped to the org.
  const loadIterationProject = async (iterationId: string, organizationId: string) =>
    prisma.iteration.findFirst({
      where: { id: iterationId, organizationId },
      select: { id: true, projectId: true },
    })

  app.get('/projects/:projectId/iterations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(ProjectIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const iterations = await listIterations(prisma, project.id)
    return createApiResponse(IterationRecordSchema.array().parse(iterations))
  })

  app.get('/projects/:projectId/insights', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(ProjectIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const insights = await getProjectInsights(prisma, project.id)
    return createApiResponse(ProjectInsightsRecordSchema.parse(insights))
  })

  // An iteration is project shape, exactly as a board or a column is, so it
  // takes the same gate: `requireProjectModifier` (any member of the project, or
  // an organisation owner or admin), not organisation ownership — otherwise a
  // member who can create the board an iteration filters could not create the
  // iteration itself.
  app.post('/projects/:projectId/iterations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(ProjectIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId } = params
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, project.id, reply))) return reply
    const body = parseInput(CreateIterationBodySchema, request.body, reply)
    if (!body) return reply

    const iteration = await createIteration(prisma, project, body)
    return sendCreated(reply, IterationRecordSchema.parse(iteration))
  })

  app.patch('/iterations/:iterationId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(IterationIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { iterationId } = params
    const iteration = await loadIterationProject(iterationId, actorContext.tenant.organizationId)
    if (!iteration) {
      sendApiError(reply, 404, 'ITERATION_NOT_FOUND', 'Iteration not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, iteration.projectId, reply))) return reply
    const body = parseInput(UpdateIterationBodySchema, request.body, reply)
    if (!body) return reply

    const result = await updateIteration(prisma, iteration.projectId, iterationId, body)
    if ('error' in result) {
      if (result.error === 'ALREADY_ACTIVE') {
        sendApiError(reply, 409, result.error, 'Another iteration is already active')
        return reply
      }
      sendApiError(reply, 404, 'ITERATION_NOT_FOUND', 'Iteration not found')
      return reply
    }
    return createApiResponse(IterationRecordSchema.parse(result))
  })

  app.delete('/iterations/:iterationId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(IterationIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { iterationId } = params
    const iteration = await loadIterationProject(iterationId, actorContext.tenant.organizationId)
    if (!iteration) {
      sendApiError(reply, 404, 'ITERATION_NOT_FOUND', 'Iteration not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, iteration.projectId, reply))) return reply

    await deleteIteration(prisma, iteration.projectId, iterationId)
    return sendAck(reply)
  })
}
