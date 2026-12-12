import { localInferenceHostTeamScope } from '../services/local-inference-team-scope.js'
import { selectedTeamIdOf } from '@nessie/db'
import { personalChatgptDeploymentAvailable } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { LocalCliWithdrawReasonSchema, ObservedLocalModelSchema, isExecutorLocalWeightsSource,
  sameExecutorInferenceSource } from '@nessie/schemas'

import { LocalInferenceGoodbyeRequestSchema, LocalInferenceHostListViewSchema } from '../contracts/local-inference.js'
import { createApiPage, createApiResponse, parseInput, parseOutput, sendApiError } from '../lib/api.js'
import { registerLocalInferenceDaemonClaimRoutes } from './local-inference-daemon-claim.js'
import { registerLocalInferenceBindingRoutes } from './local-inference-binding-routes.js'
import { registerLocalInferenceExecutorHostRoute } from './local-inference-executor-host.js'
import { registerLocalInferenceExecutorCliHostRoute } from './local-inference-executor-cli-host.js'
import { registerExecutorPersonalDelegationRoutes } from './executor-personal-delegation.js'
import { registerLocalInferenceDesktopEnrollmentRoute } from './local-inference-desktop-enrollment.js'
import { registerLocalInferenceAttemptRoutes } from './local-inference-attempt-routes.js'
import { registerLocalInferenceResourceRoutes } from './local-inference-resource-routes.js'
import { resourceControl } from '../services/local-inference-resource.js'
import { localInferenceHostComputers } from '@nessie/team-admin'
import { authenticateLocalInferenceDaemonEnvelope } from '../services/local-inference-daemon-intake.js'
import type { RouteDeps } from './types.js'
import { registerPersonalConnectionModelRoutes } from './personal-connection-model.js'
import { readPersonalConnectionModel } from '@nessie/team-admin'

const withdrawnReason = (value: string | null) => {
  const parsed = LocalCliWithdrawReasonSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** Owner-host-only surfaces. Browser sessions may list/select their own host;
 * daemon traffic remains signature-proven and cannot be replaced with a session
 * cookie. The status projection is intentionally derived from current host and
 * binding facts, never a browser-maintained cache. */
export const registerLocalInferenceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  registerLocalInferenceDaemonClaimRoutes(app, deps)
  registerLocalInferenceExecutorHostRoute(app, deps)
  registerLocalInferenceExecutorCliHostRoute(app, deps)
  registerExecutorPersonalDelegationRoutes(app, deps)
  registerLocalInferenceBindingRoutes(app, deps)
  registerLocalInferenceDesktopEnrollmentRoute(app, deps)
  registerLocalInferenceAttemptRoutes(app, deps)
  registerLocalInferenceResourceRoutes(app, deps)
  registerPersonalConnectionModelRoutes(app, deps)
  app.get('/api/v1/inference/local/hosts', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const selectedTeamId = selectedTeamIdOf(actor.tenant)
    const rows = await prisma.localInferenceHost.findMany({
      where: {
        AND: [await localInferenceHostTeamScope(prisma, actor.tenant.organizationId, selectedTeamId)],
        custodianUserId: actor.actor.actorId,
        organizationId: actor.tenant.organizationId,
        OR: [{ role: { in: ['local_weights', 'local_cli'] } },
          ...(selectedTeamId ? [{ role: 'chatgpt', personalTeamId: selectedTeamId }] : [])],
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        role: true, displayLabel: true, personalProfileId: true, personalTeamId: true,
        executorId: true, id: true, inventory: true, inventoryObservedAt: true, lastSeenAt: true,
        pausedAt: true, revokedAt: true, transport: true, inferenceResourceId: true,
        cliEngine: true, cliProfileId: true, cliWithdrawnReason: true,
      },
    })
    const resources = await prisma.localInferenceResource.findMany({
      where: { id: { in: rows.flatMap((host) => host.inferenceResourceId ? [host.inferenceResourceId] : []) } },
    })
    const byResource = new Map(resources.map((resource) => [resource.id, resourceControl(resource)]))
    const bindings = rows.length === 0 ? [] : await prisma.agentLocalInferenceBinding.findMany({
      where: {
        hostId: { in: rows.map((host) => host.id) },
        organizationId: actor.tenant.organizationId,
        status: { not: 'revoked' },
      },
      select: { hostId: true, status: true },
    })
    const statusPriority = {
      active: 3,
      needs_rebinding: 2,
      pending: 1,
    } as const
    const bindingStatus = new Map<string, keyof typeof statusPriority>()
    for (const binding of bindings) {
      // Prisma's enum also keeps `revoked` (excluded by the query) and the
      // retired `consented_pending_activation`, which nothing writes or reads.
      if (binding.status === 'revoked' || binding.status === 'consented_pending_activation') continue
      const current = bindingStatus.get(binding.hostId)
      if (!current || statusPriority[binding.status] > statusPriority[current]) {
        bindingStatus.set(binding.hostId, binding.status)
      }
    }
    const visibleModels = (host: typeof rows[number]) => {
      const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
      if (!inventory.success) return []
      const source = host.inferenceResourceId ? byResource.get(host.inferenceResourceId)?.inferenceSource : undefined
      return inventory.data.filter(model => host.role === 'chatgpt'
        ? model.inferenceSource?.kind === 'chatgpt' && model.inferenceSource.profileId === host.personalProfileId
          && Boolean(model.providerModelId) && model.numCtxCap !== null && Boolean(model.maxOutputTokens)
          && model.capabilities.includes('text')
          && sameExecutorInferenceSource(model.inferenceSource, source)
        : isExecutorLocalWeightsSource(model) && (model.cliEngine ?? null) === host.cliEngine)
    }
    const computers = await localInferenceHostComputers(prisma, { hostIds: rows.map((host) => host.id),
      organizationId: actor.tenant.organizationId, teamId: selectedTeamId })
    const choices = new Map(await Promise.all(rows.filter(host => host.role === 'chatgpt').map(async host =>
      [host.id, await readPersonalConnectionModel(prisma, { hostId: host.id,
        organizationId: actor.tenant.organizationId, ownerUserId: actor.actor.actorId })] as const)))
    const now = Date.now()
    return createApiPage(parseOutput(LocalInferenceHostListViewSchema, {
      chatgptAvailable: personalChatgptDeploymentAvailable(deps.config),
      hosts: rows.map((host) => ({
        availability: host.revokedAt || host.pausedAt || !host.lastSeenAt || now - host.lastSeenAt.getTime() > 60_000
          ? 'offline' : 'online',
        canonicalSocket: null,
        role: host.role, displayLabel: host.displayLabel, personalProfileId: host.personalProfileId,
        personalTeamId: host.personalTeamId, executorId: host.executorId,
        id: host.id,
        lastSeenAt: host.lastSeenAt?.toISOString() ?? null,
        models: visibleModels(host),
        ...(host.role === 'chatgpt' ? { modelChoice: choices.get(host.id) ? {
          revision: choices.get(host.id)!.revision, modelName: choices.get(host.id)!.modelName,
          displayName: choices.get(host.id)!.displayName,
          manifestDigest: choices.get(host.id)!.manifestDigest } : null } : {}),
        paused: host.pausedAt !== null,
        ...(host.role !== 'chatgpt' ? { sharedWithTeam: computers.get(host.id)?.sharedWithTeam ?? false } : {}),
        ...(host.role === 'local_cli' && host.cliEngine ? { cli: { engine: host.cliEngine,
          profileId: host.cliProfileId,
          withdrawnReason: withdrawnReason(host.cliWithdrawnReason) } } : {}),
        ...(host.inferenceResourceId ? { resource: byResource.get(host.inferenceResourceId) } : {}),
        status: host.revokedAt ? 'revoked' : bindingStatus.get(host.id) ?? 'unconfigured',
        transport: host.transport,
      })),
      meta: { hasMore: false, nextCursor: null, prevCursor: null, total: rows.length },
    }))
  })

  // An orderly Desktop/executor exit is a signed transition. A delayed
  // goodbye from an old epoch cannot disconnect a replacement connection.
  app.post('/api/local-inference/daemon/goodbye', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(LocalInferenceGoodbyeRequestSchema, request.body, reply)
    if (!body) return reply
    const daemon = await authenticateLocalInferenceDaemonEnvelope(prisma, {
      body: body.goodbye, envelope: body.envelope, purpose: 'goodbye', config: deps.config, humanAuthority: deps.humanAuthority,
    })
    if (!daemon) {
      sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Local host unavailable.')
      return reply
    }
    const disconnected = await prisma.$transaction(async (tx) => {
      if (!await daemon.stillAuthorized(tx)) return false
      const updated = await tx.localInferenceHost.updateMany({
        where: { connectionEpoch: Number(body.envelope.connectionEpoch), id: daemon.hostId, revokedAt: null },
        data: { lastSeenAt: null },
      })
      return updated.count === 1
    })
    if (!disconnected) {
      sendApiError(reply, 409, 'LOCAL_HOST_FENCED', 'Local host is no longer current.')
      return reply
    }
    return createApiResponse({ acknowledged: true })
  })

}
