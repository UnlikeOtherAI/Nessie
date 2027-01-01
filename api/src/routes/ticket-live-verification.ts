import { Prisma } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { pinnedFetch } from '@nessie/runtime'
import {
  DeliveryShaSchema, HumanAuthorizationOriginSchema, LiveVerificationAuthorityChangeSchema,
  LiveVerificationCheckSchema, LiveVerificationEvalSchema,
  LiveVerificationTargetSchema } from '@nessie/schemas'
import {
  canManageLiveVerification, changeTicketLiveVerificationAuthority, checkTicketLiveVerification,
  findAccessibleTask, hasConnectedDelivery, liveVerificationSandboxWhere, projectInTeamWhere,
  readTicketVerification, runSandboxTicketChallenge,
} from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { resolveRuntimeSourceRevision } from '../lib/runtime-source-revision.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import { taskActorFromContext } from '../services/task-labels.js'
import { createTaskActivityGate } from './task-activity-gate.js'
import type { RouteDeps } from './types.js'

const ProjectParams = z.object({ projectId: z.string().uuid() })
const TicketParams = z.object({ taskId: z.string().uuid() })
const TargetChange = z.object({ target: LiveVerificationTargetSchema.nullable() }).strict()

export async function confirmRevisionContract(url: string, transport = pinnedFetch) {
  const reply = await transport(new URL(url + '/api/health'), { signal: AbortSignal.timeout(8_000) })
  await reply.body?.cancel().catch(() => undefined)
  if (!reply.ok || !DeliveryShaSchema.safeParse(reply.headers.get('x-nessie-source-revision')).success) {
    throw new Error('The target does not expose a deployed revision.')
  }
}

export function registerTicketLiveVerificationRoutes(app: FastifyInstance, deps: RouteDeps,
  validateTarget: (url: string) => Promise<unknown> = confirmRevisionContract,
  check = checkTicketLiveVerification) {
  const { prisma } = deps
  app.post('/api/v1/tasks/live-verification/sandbox-ticket', { config: { public: true } }, async (request, reply) => {
    const key = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/u)?.[1]
    const accepted = typeof key === 'string' && await runSandboxTicketChallenge(prisma, key, resolveRuntimeSourceRevision())
    if (accepted === 'busy') return reply.header('x-nessie-sandbox', 'busy').code(423).send()
    return reply.code(accepted === true ? 204 : 404).send()
  })
  const gate = createTaskActivityGate(deps)
  app.get('/api/v1/tasks/projects/:projectId/live-verification', async (request, reply) => {
    const params = parseInput(ProjectParams, request.params, reply)
    const actor = deps.requireActorContext(request, reply)
    if (!params || !actor || !deps.requireUserActor(actor, reply)) return reply
    const visibility = await deps.taskVisibilityFor(actor)
    if (!visibility.accessibleProjectIds.includes(params.projectId)) return sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
    const teamId = selectedTeamIdOf(actor.tenant)
    const project = await prisma.project.findFirst({ where: {
      id: params.projectId, organizationId: actor.tenant.organizationId, archivedAt: null, deletedAt: null,
      AND: [projectInTeamWhere(teamId, teamViewerOf(actor))],
    }, select: { liveVerificationTarget: true, liveVerificationRequired: true } })
    return project ? createApiResponse({
      target: LiveVerificationTargetSchema.safeParse(project.liveVerificationTarget).data ?? null,
      required: project.liveVerificationRequired,
      canManage: await canManageLiveVerification(prisma, taskActorFromContext(actor, taskEventOriginFor(request))),
    }) : sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
  })

  app.put('/api/v1/tasks/projects/:projectId/live-verification', async (request, reply) => {
    const params = parseInput(ProjectParams, request.params, reply)
    const body = parseInput(TargetChange, request.body, reply)
    const actor = deps.requireActorContext(request, reply)
    if (!params || !body || !actor || !deps.requireUserActor(actor, reply)) return reply
    const owner = taskActorFromContext(actor, taskEventOriginFor(request))
    if (!await canManageLiveVerification(prisma, owner)) {
      return sendApiError(reply, 403, 'SESSION_REQUIRED', 'A signed-in owner or administrator must change the target.')
    }
    if (!await deps.requireProjectModifier(actor, params.projectId, reply)) return reply
    const teamId = selectedTeamIdOf(actor.tenant)
    if (!teamId) return sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
    const target = body.target
    const sandbox = target?.sandbox
    if (sandbox && !await deps.requireProjectModifier(actor, sandbox.projectId, reply)) return reply
    try {
      if (target) await validateTarget(target.url)
    } catch {
      return sendApiError(reply, 400, 'LIVE_TARGET_INVALID', 'Enter the deployed Nessie API HTTPS address that serves the revision header.', 'url')
    }

    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${params.projectId}::uuid FOR NO KEY UPDATE`
      const where = { id: params.projectId, organizationId: actor.tenant.organizationId,
        archivedAt: null, deletedAt: null, AND: [projectInTeamWhere(teamId, teamViewerOf(actor))] }
      const project = await tx.project.findFirst({
        where, select: { id: true, liveVerificationRequired: true, liveVerificationTarget: true },
      })
      if (!project) return 'not_found'
      if (!await canManageLiveVerification(tx, owner)) return 'forbidden'
      if (sandbox && !await tx.board.count({
        where: liveVerificationSandboxWhere(teamId, sandbox.projectId, sandbox.boardId)
      })) {
        return 'sandbox_invalid'
      }
      const required = project.liveVerificationRequired || target !== null
      if (JSON.stringify(LiveVerificationTargetSchema.safeParse(project.liveVerificationTarget).data ?? null)
        !== JSON.stringify(target)) {
        await tx.project.update({ where: { id: project.id }, data: {
          liveVerificationTarget: target ?? Prisma.DbNull,
          liveVerificationTargetRevision: { increment: 1 },
          liveVerificationRequired: required,
        } })
      }
      return { target, required, canManage: true }
    })
    if (result === 'not_found') return sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
    if (result === 'forbidden') return sendApiError(reply, 403, 'LIVE_TARGET_FORBIDDEN', 'Team owner or administrator access is required.')
    if (result === 'sandbox_invalid') return sendApiError(reply, 400, 'LIVE_SANDBOX_INVALID', 'Choose an active native board in the selected team.', 'sandbox')
    return createApiResponse(result)
  })

  app.get('/api/v1/tasks/:taskId/live-verification', async (request, reply) => {
    const params = parseInput(TicketParams, request.params, reply)
    if (!params) return reply
    const access = await gate(request, reply, params.taskId)
    if (!access) return reply
    const ticket = await readTicketVerification(prisma, params.taskId)
    if (!ticket) return createApiResponse(null)
    const teamId = access.actor.teamId
    const merge = ticket.authority?.merge
    const mergeRecorder = teamId && merge ? (await deps.personDisplays.resolve(prisma, {
      organizationId: ticket.organizationId, teamId, userIds: [merge.recordedByUserId],
      identity: access.actorContext.actionContext.uoaIdentity,
    }))[0]?.displayName : undefined
    const testingAgents = teamId && await canManageLiveVerification(prisma, access.actor)
      && ticket.status !== 'done' && !ticket.archivedAt ? await prisma.agent.findMany({
        where: { organizationId: ticket.organizationId, visibility: 'team', agentKind: 'shared', deletedAt: null,
          OR: [{ teamId }, { teamId: null }], bindings: { some: { channel: { projectId: ticket.projectId,
            deletedAt: null, archivedAt: null,
            AND: [channelInTeamWhere(teamId, teamViewerOf(access.actorContext))] } } } },
        select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }) : undefined
    const evals = await prisma.taskEval.findMany({
      where: { taskId: params.taskId, liveVerification: { not: Prisma.DbNull } },
      select: { id: true, title: true, liveVerification: true }, orderBy: { sequence: 'asc' } })
    return createApiResponse({
      projectId: ticket.projectId, environment: ticket.target?.url ?? null,
      state: ticket.target ? ticket.proof?.state ?? 'awaiting_deployment' : 'target_required',
      proof: ticket.proof ?? null,
      canRecheck: ticket.status !== 'done',
      authority: ticket.authority ? { projectId: ticket.authority.projectId,
        merge, tester: ticket.authority.tester } : null,
      mergeRecorder,
      testingAgents,
      ...(testingAgents && ticket.target?.forgejoRepository ? {
        standaloneMergeAllowed: !await hasConnectedDelivery(prisma, ticket.id, ticket.projectId),
      } : {}),
      observations: evals.flatMap(entry => {
        const declaration = LiveVerificationEvalSchema.safeParse(entry.liveVerification).data
        return declaration?.method === 'observed_flow' && !declaration.mutates
          ? [{ id: entry.id, title: entry.title, possibleBlock: declaration.possibleBlock }] : []
      }),
    })
  })

  app.put('/api/v1/tasks/:taskId/live-verification/authority', async (request, reply) => {
    const params = parseInput(TicketParams, request.params, reply)
    const change = parseInput(LiveVerificationAuthorityChangeSchema, request.body, reply)
    if (!params || !change) return reply
    const access = await gate(request, reply, params.taskId)
    if (!access) return reply
    const { teamId, userId, organizationId } = access.actor
    const wakeOrigin = userId && teamId ? HumanAuthorizationOriginSchema.parse({
      userId, teamId, organizationId, uoaIdentity: access.actorContext.actionContext.uoaIdentity,
    }) : undefined
    const outcome = await changeTicketLiveVerificationAuthority(prisma, access.actor, params.taskId, change, wakeOrigin)
    if (outcome === 'forbidden') return sendApiError(reply, 403, 'SESSION_REQUIRED', 'A signed-in project administrator must record this evidence.')
    if (outcome === 'not_available') return sendApiError(reply, 404, 'NOT_FOUND', 'Open live verification ticket not found.')
    if (outcome === 'tester_invalid') return sendApiError(reply, 400, 'LIVE_TESTER_INVALID', 'Choose an independent agent bound to this project.')
    if (outcome === 'repository_invalid') return sendApiError(reply, 400, 'LIVE_MERGE_REPOSITORY_INVALID', 'Use the Forgejo repository configured in project settings.')
    if (outcome === 'host_confirmation_required') return sendApiError(reply, 409, 'LIVE_MERGE_HOST_REQUIRED', 'The connected repository must confirm the merge.')
    if (outcome === 'replacement_required') return sendApiError(reply, 409, 'LIVE_MERGE_REPLACEMENT_REQUIRED', 'Use the URL of a replacement merged pull request.')
    return createApiResponse({ saved: true })
  })

  app.post('/api/v1/tasks/:taskId/live-verification/check', async (request, reply) => {
    const params = parseInput(TicketParams, request.params, reply)
    const body = parseInput(LiveVerificationCheckSchema, request.body, reply)
    if (!params || !body) return reply
    const access = await gate(request, reply, params.taskId)
    if (!access) return reply
    const task = await findAccessibleTask(prisma, access.actor, params.taskId)
    if (!task?.projectId) return sendApiError(reply, 404, 'NOT_FOUND', 'Ticket not found')
    if (!await deps.requireProjectModifier(access.actorContext, task.projectId, reply)) return reply
    if (access.actor.origin?.kind !== 'session') return sendApiError(reply, 403, 'SESSION_REQUIRED', 'Open the ticket in Nessie to check it.')
    const outcome = await check(prisma, {
      taskId: params.taskId, expectedProjectId: task.projectId,
      expectedTeamId: selectedTeamIdOf(access.actorContext.tenant),
      observations: body.observations, expectedDeployedSha: body.expectedDeployedSha,
      tester: body.observations?.length && access.actor.userId ? { kind: 'user', userId: access.actor.userId } : undefined,
      assertAuthorized: async tx => {
        const current = await findAccessibleTask(tx, access.actor, params.taskId)
        if (current?.projectId !== task.projectId) return false
        return !body.observations?.length || await canManageLiveVerification(tx, access.actor)
      },
    })
    if (outcome === 'tester_forbidden') return sendApiError(reply, 403, 'LIVE_TESTER_INVALID', 'Only an independent tester can record observations.')
    if (outcome === 'review_required') return sendApiError(reply, 409, 'LIVE_VERIFICATION_REVIEW_REQUIRED', 'Move the reviewed ticket to Review before checking its delivery.')
    if (outcome === 'merge_required') return sendApiError(reply, 409, 'LIVE_VERIFICATION_MERGE_REQUIRED', 'Confirm the merge or record the merged Forgejo pull request first.')
    if (outcome === 'invalid_evidence') return sendApiError(reply, 400, 'LIVE_EVIDENCE_INVALID', 'The observation does not match a declared live Eval.')
    if (outcome === 'changed') return sendApiError(reply, 409, 'LIVE_VERIFICATION_CHANGED', 'The ticket, access or target changed. Open the ticket and check again.')
    return createApiResponse({ state: outcome })
  })
}
