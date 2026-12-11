import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { privateTriggerOwnerOf } from '@nessie/db'
import { consumeActorHumanAuthority, extractTriggerLaunchOrigin, hashJsonValue,
  prepareActorHumanAuthority } from '@nessie/runtime'
import { projectionDestination, WEEKLY_CALENDAR_COUNT, weeklyProjectionCadence,
  weeklyProjectionSubject } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { triggerOperationScope, triggerOperationWhere } from '../services/trigger-operation-scope.js'
import type { RouteDeps } from './types.js'

const pathSchema = z.object({ triggerId: z.string().uuid() })
const changeSchema = z.object({ authorize: z.boolean(), expectedScope: z.string().min(1) }).strict()
const route = '/api/triggers/:triggerId/weekly-projection'

export function registerWeeklyProjection(app: FastifyInstance, deps: RouteDeps) {
  app.route({ method: ['GET', 'POST'], url: route, handler: async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (request.authenticatedWith !== 'session' || actor.actionContext.agentCredentialId
      || actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== actor.actor.actorId) {
      sendApiError(reply, 403, 'SESSION_REQUIRED', 'Open the recurring task in your signed-in session.')
      return reply
    }
    const path = parseInput(pathSchema, request.params, reply)
    if (!path) return reply
    const writing = request.method === 'POST'
    const change = writing ? parseInput(changeSchema, request.body, reply) : null
    if (writing && !change) return reply
    const scope = triggerOperationScope(actor, path.triggerId)
    const userId = actor.actor.actorId
    const { triggerId, organizationId, teamId } = scope
    const unavailable = { eligible: false, authorized: false, canWithdraw: false, expectedScope: null }
    const candidate = await deps.prisma.agentTrigger.findFirst({ where: triggerOperationWhere(scope),
      select: { id: true, agentId: true, launchRevision: true } })
    const accessible = candidate?.agentId && await deps.isTriggerAccessibleToActor(actor, {
      agentId: candidate.agentId, id: candidate.id,
    })
    const authority = accessible && await prepareActorHumanAuthority(deps.humanAuthority, actor, { fresh: true })
    if (authority && authority.decision.status === 'unavailable') {
      sendApiError(reply, 503, 'AUTHORITY_UNAVAILABLE', 'Current membership could not be verified.')
      return reply
    }
    const currentActor = authority && authority.actorContext
    const state = !currentActor ? unavailable : await deps.prisma.$transaction(async tx => {
      if (change?.authorize) await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR NO KEY UPDATE`
      const decision = await consumeActorHumanAuthority(tx, currentActor)
      if (decision.status !== 'allowed') return unavailable
      const rule = await tx.agentTrigger.findFirst({ where: triggerOperationWhere(scope) })
      if (!rule || rule.launchRevision !== candidate?.launchRevision || rule.type !== 'scheduled'
        || privateTriggerOwnerOf(rule) !== userId
        || !rule.agentId || !rule.targetThreadId || !rule.targetChannelId) return unavailable
      // Serialize issuance with the audience change that retires grants on this channel.
      if (change?.authorize) await tx.$queryRaw`
        SELECT id FROM channels WHERE id = ${rule.targetChannelId}::uuid FOR SHARE`
      const grant = await tx.weeklyProjectionGrant.findFirst({ where: { triggerId, withdrawnAt: null } })
      const last = grant ?? await tx.weeklyProjectionGrant.findFirst({ where: { triggerId },
        orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }] })
      const subject = weeklyProjectionSubject(decision.entitlements.kind === 'uoa', userId,
        actor.actionContext.uoaIdentity?.subject)
      if (!subject) return unavailable
      const mine = grant?.subject === subject && grant.userId === userId
        && grant.organizationId === organizationId && grant.teamId === teamId
      const cadence = weeklyProjectionCadence(rule.config)
      const calendar = await tx.nessieCalendar.findFirst({ where: { organizationId, teamId,
        ownerKind: 'person', ownerUserId: userId }, select: { id: true } })
      const destination = await tx.channel.findFirst({ where: {
        ...projectionDestination({ channelId: rule.targetChannelId, userId, teamId, organizationId }),
        threads: { some: { id: rule.targetThreadId } },
        agentBindings: { some: { agentId: rule.agentId } },
      }, select: { label: true, updatedAt: true } })
      const origin = extractTriggerLaunchOrigin(rule.config)
      const matchesOwner = origin?.userId === userId && origin.teamId === teamId
        && origin.organizationId === organizationId
        && origin.uoaIdentity?.subject === actor.actionContext.uoaIdentity?.subject
      const definition = matchesOwner && cadence && destination && calendar && rule.enabled && rule.status === 'active'
        ? { triggerId, launchRevision: rule.launchRevision, userId, subject, teamId, organizationId,
          calendarId: calendar.id, channelId: rule.targetChannelId, threadId: rule.targetThreadId,
          operation: WEEKLY_CALENDAR_COUNT, ...cadence } : null
      const expectedScope = hashJsonValue({ definition, destinationRevision: destination?.updatedAt.toISOString(),
        lastId: last?.id ?? null, activeId: grant?.id ?? null })
      const authorized = Boolean(mine && definition && grant?.launchRevision === rule.launchRevision
        && grant.calendarId === definition.calendarId && grant.operation === definition.operation)
      const response = { eligible: Boolean(definition), authorized, canWithdraw: Boolean(mine),
        expectedScope, channel: destination?.label, cadence, calendarId: calendar?.id,
        teamId, channelId: rule.targetChannelId, audience: 'protected_channel_members',
        operation: WEEKLY_CALENDAR_COUNT }
      if (!change) return response
      if (expectedScope !== change.expectedScope || (change.authorize ? !definition : !mine)) return null
      if (!change.authorize) {
        if (!grant) return null
        // Withdrawal only writes the exact consent shown to its owner. It can
        // commit during a scheduler read, until the final publication locks it.
        const withdrawn = await tx.weeklyProjectionGrant.updateMany({
          where: { id: grant.id, triggerId, userId, subject, organizationId, teamId, withdrawnAt: null,
            trigger: { is: triggerOperationWhere(scope, { launchRevision: rule.launchRevision }) } },
          data: { withdrawnAt: new Date() },
        })
        return withdrawn.count === 1 ? { authorized: false } : null
      }
      if (!authorized && definition) {
        if (grant) {
          const retired = await tx.weeklyProjectionGrant.updateMany({
            where: { id: grant.id, withdrawnAt: null }, data: { withdrawnAt: new Date() },
          })
          if (retired.count !== 1) return null
        }
        await tx.weeklyProjectionGrant.create({ data: definition })
      }
      return { authorized: change.authorize }
    })
    if (!state || writing && 'eligible' in state) {
      sendApiError(reply, 409, 'PROJECTION_SCOPE_CHANGED', 'Review the current weekly task before changing permission.')
      return reply
    }
    return createApiResponse(state)
  } })
}
