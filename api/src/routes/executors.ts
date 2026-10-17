import { z } from 'zod'
import { PaginationParamsSchema, ExecutorListQuerySchema } from '@nessie/schemas'
import { listExecutorsForProject } from '@nessie/executor-manage'
import { registerExecutorSharingRoutes } from './executor-sharing.js'
import { registerExecutorRenameRoute } from './executor-rename.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import {
  confirmExecutorAccessChange,
  confirmExecutorEnrollment,
  bindExecutorCandidate,
  prepareExecutorAuthorizationRead,
  createExecutor,
  ExecutorError,
  getExecutorAccessChangeForUser,
  getExecutorAccessView,
  getExecutorForUser,
  listExecutorWorkspaceReviews,
  getPendingExecutorEnrollment,
  listVisibleExecutors,
  listExecutorIndex,
  prepareExecutorAccessChange,
  rejectExecutorAccessChange,
  resolveExecutorAvailabilityCandidates,
} from '@nessie/executor-manage'
import type { FastifyInstance } from 'fastify'

import {
  ConfirmExecutorAccessChangeBodySchema,
  ConfirmExecutorEnrollmentBodySchema,
  CreateExecutorBodySchema,
  CreateExecutorResponseSchema,
  ExecutorAccessChangeRecordSchema,
  ExecutorAccessViewSchema,
  ExecutorAvailabilityRequestBodySchema,
  ExecutorAvailabilityResponseSchema,
  ExecutorRecordSchema,
  ExecutorRunBindBodySchema,
  ExecutorRunBindSchema,
  ExecutorRunLaunchBodySchema,
  ExecutorRunLaunchSchema,
  ExecutorWorkspaceReviewRecordSchema,
  PendingExecutorEnrollmentSchema,
  PrepareExecutorAccessChangeBodySchema,
  PreparedExecutorAccessChangeSchema,
} from '../contracts/executors.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveOptionalPublicOrigin } from '../lib/public-origin.js'
import { emitAuditEvent } from '../services/audit.js'
import { launchExecutorRun } from '../services/executor-run-launch.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import { assertRunCreditBudgetAuthorizer } from '../services/run-credit-budget-authorization.js'
import { publishMessageNew } from '../services/message-delivery.js'
import { applyExecutorAccessChangeEffects, applyRejectedExecutorAccessChangeEffects } from '@nessie/team-admin'
import { listLiveTeamPeopleWithNames } from '@nessie/team-admin'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import { AgentToolPolicyError } from '../services/agent-tool-policy.js'
import { announceClosedAgentCards } from '../services/agent-card-closed-announce.js'
import { requireFreshExecutorVerification } from './executor-fresh-verification.js'
import { sendExecutorError } from './executor-route-errors.js'
import { registerExecutorCodingSessionRoutes } from './executor-coding-sessions.js'
import { registerExecutorSessionViewRoutes } from './executor-session-views.js'
import { registerExecutorDaemonRoutes } from './executor-daemon-routes.js'
import { notifyExecutorLeaseChanges, registerExecutorLeaseRoutes } from './executor-leases.js'
import { registerExecutorPairingCodeRoutes } from './executor-pairing-codes.js'
import { registerExecutorManagementReadRoutes } from './executor-management-reads.js'
import { registerExecutorWorkspacePromotionRoutes } from './executor-workspace-promotions.js'
import { registerExecutorSsoVerificationRoutes } from './executor-sso-verification.js'
import { executorSsoVerificationAvailable } from '../services/executor-sso-verification.js'
import type { RouteDeps } from './types.js'

// Read once at startup, as the trigger routes do: whether this deployment signs
// Ledger calls decides whether a standing policy's captured origin must carry
// a UOA identity it can sign with.
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

/**
 * Human executor management and the deliberately narrow public enrollment
 * handoff. The daemon receives no ambient user session: it proves possession
 * of the one-time pairing challenge plus its Ed25519 machine key.
 */
export const registerExecutorRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerExecutorSharingRoutes(app, deps)
  registerExecutorRenameRoute(app, deps)
  registerExecutorPairingCodeRoutes(app, deps)
  registerExecutorSsoVerificationRoutes(app, deps)
  registerExecutorManagementReadRoutes(app, deps)
  registerExecutorWorkspacePromotionRoutes(app, deps)
  registerExecutorLeaseRoutes(app, deps)
  registerExecutorCodingSessionRoutes(app, deps)
  registerExecutorSessionViewRoutes(app, deps)
  const {
    buildChannelRealtimeScopes,
    config,
    prisma,
    rateLimiter,
    realtimeHub,
    requireActorContext,
    requireUserActor,
  } = deps

  app.get('/api/executors', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(ExecutorListQuerySchema.merge(PaginationParamsSchema).extend({
      index: z.enum(['1']).optional(), ownership: z.enum(['mine', 'shared']).optional(),
    }), request.query, reply)
    if (!query) return reply
    const people = actorContext.actor.actorType === 'user' && actorContext.tenant.teamId
      ? await listLiveTeamPeopleWithNames(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId: actorContext.tenant.teamId,
        userId: actorContext.actor.actorId,
        uoaIdentity: actorContext.actionContext.uoaIdentity,
      })
      : []
    const peopleById = new Map(people.map((person) => [person.userId, person]))
    const withCurrentOwnerName = <T extends {
      viewerAccess?: { kind: string; owner?: { userId: string; name: string | null } }
    }>(
      record: T,
    ): T => {
      const owner = record.viewerAccess?.kind === 'person' ? record.viewerAccess.owner : undefined
      if (!owner) return record
      return { ...record, viewerAccess: { ...record.viewerAccess!, owner: {
        ...owner, name: peopleById.get(owner.userId)?.displayName ?? null,
      } } }
    }
    if (query.index) {
      const page = await listExecutorIndex(prisma, actorContext, query)
      return createApiResponse(ExecutorRecordSchema.array().parse(page.data.map(withCurrentOwnerName)), page.meta)
    }
    const executors = query.projectId ? await listExecutorsForProject(prisma, actorContext, query.projectId)
      : await listVisibleExecutors(prisma, actorContext)
    return createApiResponse(ExecutorRecordSchema.array().parse(executors.map(withCurrentOwnerName)))
  })

  app.post('/api/executors', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(CreateExecutorBodySchema, request.body, reply)
    if (!body) return reply
    try {
      if (body.scope.kind !== 'private') {
        sendApiError(reply, 400, 'EXECUTOR_SCOPE_INVALID', 'Pair a personal executor, then share it from Permissions.')
        return reply
      }
      const created = await createExecutor(prisma, actorContext, body)
      // The daemon pairs from outside the browser, so the invitation carries the
      // API origin rather than leaving the operator to retype one. It comes from
      // the same operator-declared source as every other server-minted URL; when
      // a deployment has declared none this stays absent and the client falls
      // back to its own configuration instead of advertising a guess.
      const apiBaseUrl = resolveOptionalPublicOrigin(request, config)
      return reply.code(201).send(createApiResponse(CreateExecutorResponseSchema.parse({
        ...created,
        invitation: { ...created.invitation, ...(apiBaseUrl ? { apiBaseUrl } : {}) },
      })))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/executor-availability', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(ExecutorAvailabilityRequestBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const availability = await resolveExecutorAvailabilityCandidates(prisma, actorContext, body)
      return createApiResponse(ExecutorAvailabilityResponseSchema.parse(availability))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/runs/:runId/executor-bind', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (actorContext.actor.actorType !== 'user') {
      sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Executor selection requires a human requester.')
      return reply
    }
    const body = parseInput(ExecutorRunBindBodySchema, request.body, reply)
    if (!body) return reply
    if (body.operationKey === 'browser.open' || body.operationKey === 'browser.observe') {
      sendApiError(
        reply,
        400,
        'EXECUTOR_BROWSER_BUNDLE_REQUIRED',
        'Browser operations are available only through a human-directed browser run.',
      )
      return reply
    }
    const { runId } = request.params as { runId: string }
    try {
      const authorizationRead = await prepareExecutorAuthorizationRead(prisma, actorContext)
      const binding = await bindExecutorCandidate(prisma, {
        actorUserId: actorContext.actor.actorId,
        candidateHandle: body.candidateHandle,
        operationKey: body.operationKey,
        runId,
      }, { authorizationRead, uoaIdentity: actorContext.actionContext.uoaIdentity })
      return createApiResponse(ExecutorRunBindSchema.parse({
        bindingId: binding.bindingId,
        capabilityRevision: binding.capabilityRevision,
        fence: binding.fence,
        operationKey: binding.operationKey,
        runId: binding.runId,
      }))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  /**
   * Human-directed launch: select an opaque availability choice before a run
   * exists, then create and bind the exact run in one transaction. This is
   * deliberately distinct from asynchronous ordinary-message orchestration.
   */
  app.post('/api/threads/:threadId/executor-runs', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(ExecutorRunLaunchBodySchema, request.body, reply)
    if (!body) return reply
    if (body.creditBudgetIntent) {
      try {
        await assertRunCreditBudgetAuthorizer(prisma, actorContext)
      } catch (error) {
        if (error instanceof UoaBillingError) {
          sendApiError(reply, error.statusCode, error.code, error.message)
          return reply
        }
        throw error
      }
    }
    const { threadId } = request.params as { threadId: string }
    try {
      const launched = await launchExecutorRun(prisma, actorContext, { ...body, threadId })
      if (launched.kind === 'thread_not_found') {
        sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
        return reply
      }
      if (launched.kind === 'agent_unavailable') {
        sendApiError(reply, 404, 'EXECUTOR_AGENT_UNAVAILABLE', 'The selected agent is unavailable in this channel')
        return reply
      }
      if (launched.kind === 'thread_busy') {
        sendApiError(reply, 409, 'RUN_THREAD_BUSY', 'That agent already has active work in this thread')
        return reply
      }
      // The channel's visibility decides whether this announcement can use
      // broad activity lanes, so it is read rather than inferred from the run.
      const launchChannel = await prisma.channel.findUnique({
        select: { systemChannelType: true, visibility: true },
        where: { id: launched.channelId },
      })
      await publishMessageNew({ buildChannelRealtimeScopes, realtimeHub }, {
        channel: {
          id: launched.channelId,
          organizationId: actorContext.tenant.organizationId,
          systemChannelType: launchChannel?.systemChannelType,
          visibility: launchChannel?.visibility,
        },
        message: {
          content: launched.message.content,
          id: launched.message.id,
          role: launched.message.role,
          userId: actorContext.actor.actorId,
        },
        threadId: launched.message.threadId,
      })
      await emitAuditEvent(prisma, {
        action: 'executor.run.launched',
        actorContext,
        metadata: {
          agentId: launched.agentId,
          bindingIds: launched.bindings.map((binding) => binding.bindingId),
          operationKeys: launched.bindings.map((binding) => binding.operationKey),
          runId: launched.runId,
        },
        outcome: 'success',
        resourceId: launched.runId,
        resourceType: 'executor_run',
      })
      // The launcher's own composer shows the lease it just opened (and drops
      // any it replaced) without waiting for a refetch.
      if (launched.lease) await notifyExecutorLeaseChanges(deps, request.log, [launched.lease])
      return reply.code(201).send(createApiResponse(ExecutorRunLaunchSchema.parse({
        bindings: launched.bindings,
        messageId: launched.message.id,
        runId: launched.runId,
        taskId: launched.taskId,
      })))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/executor-access-changes/:accessChangeId/reject', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(ConfirmExecutorAccessChangeBodySchema, request.body, reply)
    if (!body) return reply
    const { accessChangeId } = request.params as { accessChangeId: string }
    try {
      const result = await rejectExecutorAccessChange(prisma, actorContext, {
        accessChangeId,
        confirmationToken: body.confirmationToken,
      }, (tx, rejected) => applyRejectedExecutorAccessChangeEffects(tx, { actorContext, change: rejected.change }))
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'executor.access_change.rejected',
        resourceType: 'executor_access_change',
        resourceId: accessChangeId,
        outcome: 'success',
        metadata: { executorId: result.executorId },
      })
      await notifyExecutorStatus(deps, request.log, result.executorId, actorContext.tenant.organizationId)
      await announceClosedAgentCards(deps, result.closedReviewCards)
      return createApiResponse({ rejected: true })
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/executors/:executorId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { executorId } = request.params as { executorId: string }
    const found = await getExecutorForUser(prisma, actorContext, executorId)
    if (!found) {
      sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Executor not found')
      return reply
    }
    return createApiResponse(ExecutorRecordSchema.parse(found.executor))
  })

  app.get('/api/executors/:executorId/access', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { executorId } = request.params as { executorId: string }
    const access = await getExecutorAccessView(prisma, actorContext, executorId)
    if (!access) {
      sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Executor not found')
      return reply
    }
    return createApiResponse(ExecutorAccessViewSchema.parse(access))
  })

  app.get('/api/executors/:executorId/workspace-reviews', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { executorId } = request.params as { executorId: string }
    try {
      const reviews = await listExecutorWorkspaceReviews(
        prisma,
        deps.encryptionKeyRing,
        actorContext,
        executorId,
      )
      return createApiResponse(ExecutorWorkspaceReviewRecordSchema.array().parse(reviews))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/executors/:executorId/pairing-pending', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { executorId } = request.params as { executorId: string }
    const pending = await getPendingExecutorEnrollment(prisma, actorContext, executorId)
    if (!pending) {
      sendApiError(reply, 404, 'EXECUTOR_ENROLLMENT_NOT_FOUND', 'No pending enrollment found')
      return reply
    }
    return createApiResponse(PendingExecutorEnrollmentSchema.parse(pending))
  })

  app.post('/api/executors/:executorId/pairing-confirm', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { executorId } = request.params as { executorId: string }
    const body = parseInput(ConfirmExecutorEnrollmentBodySchema, request.body, reply)
    if (!body) return reply
    try {
      await confirmExecutorEnrollment(prisma, actorContext, { executorId, ...body })
      return createApiResponse({ confirmed: true })
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/executor-access-changes', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(PrepareExecutorAccessChangeBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const prepared = await prepareExecutorAccessChange(prisma, actorContext, body)
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'executor.access_change.prepared',
        resourceType: 'executor_access_change',
        resourceId: prepared.accessChangeId,
        outcome: 'success',
        metadata: {
          executorId: prepared.executorId,
          requiresFreshVerification: prepared.requiresFreshVerification,
        },
      })
      return createApiResponse(PreparedExecutorAccessChangeSchema.parse({
        ...prepared,
        expiresAt: prepared.expiresAt.toISOString(),
      }))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/executor-access-changes/:accessChangeId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { accessChangeId } = request.params as { accessChangeId: string }
    const found = await getExecutorAccessChangeForUser(prisma, actorContext, accessChangeId)
    if (!found) {
      sendApiError(reply, 404, 'EXECUTOR_ACCESS_CHANGE_NOT_FOUND', 'Access change not found')
      return reply
    }
    const user = found.requiresFreshVerification ? await prisma.user.findUnique({
      where: { id: actorContext.actor.actorId }, select: { passwordHash: true },
    }) : null
    return createApiResponse(ExecutorAccessChangeRecordSchema.parse({
      ...found, verificationMethod: user?.passwordHash ? 'password'
        : executorSsoVerificationAvailable(actorContext) ? 'sso_code' : 'unavailable',
      expiresAt: found.expiresAt.toISOString(),
    }))
  })

  app.post('/api/executor-access-changes/:accessChangeId/confirm', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(ConfirmExecutorAccessChangeBodySchema, request.body, reply)
    if (!body) return reply
    const { accessChangeId } = request.params as { accessChangeId: string }
    const accessChange = await getExecutorAccessChangeForUser(prisma, actorContext, accessChangeId)
    if (!accessChange) {
      sendApiError(reply, 404, 'EXECUTOR_ACCESS_CHANGE_NOT_FOUND', 'Access change not found')
      return reply
    }
    let freshVerificationSatisfied = false
    if (accessChange.requiresFreshVerification) {
      freshVerificationSatisfied = await requireFreshExecutorVerification({
        actorContext,
        currentPassword: body.currentPassword,
        ...(body.ssoVerification ? { sso: {
          accessChangeId, confirmationToken: body.confirmationToken, verification: body.ssoVerification,
        } } : {}),
        prisma,
        rateLimit: config.api.rateLimit,
        rateLimiter,
        reply,
        request,
      })
      if (!freshVerificationSatisfied) {
        return reply
      }
    }
    try {
      const result = await confirmExecutorAccessChange(prisma, actorContext, {
        accessChangeId,
        confirmationToken: body.confirmationToken,
        freshVerificationSatisfied,
      }, (tx, confirmed, authorizationRead) => applyExecutorAccessChangeEffects(tx, authorizationRead ?? null, {
        actorContext, change: confirmed.change, executorId: confirmed.executorId, ledgerSigningConfigured,
      }))
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'executor.access_change.confirmed',
        resourceType: 'executor_access_change',
        resourceId: accessChangeId,
        outcome: 'success',
        metadata: { executorId: result.executorId },
      })
      await notifyExecutorStatus(deps, request.log, result.executorId, actorContext.tenant.organizationId)
      await announceClosedAgentCards(deps, result.closedReviewCards)
      // A pause, revoke, narrowed grant or review may have ended leases; each
      // holder hears about their own, and nobody else learns who held one.
      await notifyExecutorLeaseChanges(deps, request.log, result.endedLeases)
      return createApiResponse({ authorizationRevision: result.authorizationRevision, executorId: result.executorId })
    } catch (error) {
      if (error instanceof AgentToolPolicyError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      if (error instanceof ExecutorError && error.code === 'EXECUTOR_ACCESS_CHANGE_EXPIRED') {
        await emitAuditEvent(prisma, {
          actorContext,
          action: 'executor.access_change.expired',
          resourceType: 'executor_access_change',
          resourceId: accessChangeId,
          outcome: 'denied',
        })
      }
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  registerExecutorDaemonRoutes(app, deps)
}
