import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { privateTriggerOwnerOf } from '@nessie/db'
import { consumeActorHumanAuthority, extractTriggerLaunchOrigin, hashJsonValue } from '@nessie/runtime'
import { projectionDestination, WEEKLY_CALENDAR_COUNT, weeklyProjectionCadence } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { triggerOperationScope, triggerOperationWhere } from '../services/trigger-operation-scope.js'
import type { RouteDeps } from './types.js'

const pathSchema = z.object({ triggerId: z.string().uuid() })
const changeSchema = z.object({ authorize: z.boolean(), expectedScope: z.string().min(1) }).strict()
const route = '/api/triggers/:triggerId/weekly-projection'

export function registerWeeklyProjection(app: FastifyInstance, deps: RouteDeps) {
  app.route({ method: ['GET', 'POST'], url: route, handler: async (request, reply) => {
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
    const state = !accessible ? unavailable : await deps.prisma.$transaction(async tx => {
      if ((await consumeActorHumanAuthority(tx, actor)).status !== 'allowed') return unavailable
      if (writing) await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR NO KEY UPDATE`
      const rule = await tx.agentTrigger.findFirst({ where: triggerOperationWhere(scope) })
      if (!rule || rule.launchRevision !== candidate?.launchRevision || rule.type !== 'scheduled' || privateTriggerOwnerOf(rule) !== userId
        || !rule.agentId || !rule.targetThreadId || !rule.targetChannelId) return unavailable
      const grant = await tx.weeklyProjectionGrant.findFirst({ where: { triggerId, withdrawnAt: null } })
      const last = grant ?? await tx.weeklyProjectionGrant.findFirst({ where: { triggerId },
        orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }] })
      const subject = actor.actionContext.uoaIdentity?.subject ?? userId
      const mine = grant?.subject === subject && grant.userId === userId
      const cadence = weeklyProjectionCadence(rule.config)
      const calendar = await tx.nessieCalendar.findFirst({ where: { organizationId, teamId,
        ownerKind: 'person', ownerUserId: userId }, select: { id: true } })
      const destination = await tx.channel.findFirst({ where: {
        ...projectionDestination({ channelId: rule.targetChannelId, userId, teamId, organizationId }),
        threads: { some: { id: rule.targetThreadId } },
      }, select: { label: true } })
      const origin = extractTriggerLaunchOrigin(rule.config)
      const matchesOwner = origin?.userId === userId && origin.teamId === teamId
        && origin.organizationId === organizationId && origin.uoaIdentity?.subject === actor.actionContext.uoaIdentity?.subject
      const definition = matchesOwner && cadence && destination && calendar && rule.enabled && rule.status === 'active'
        ? { triggerId, launchRevision: rule.launchRevision, userId, subject, teamId, organizationId,
          calendarId: calendar.id, channelId: rule.targetChannelId, threadId: rule.targetThreadId,
          operation: WEEKLY_CALENDAR_COUNT, ...cadence } : null
      const expectedScope = hashJsonValue({ definition, lastId: last?.id ?? null, activeId: grant?.id ?? null })
      const authorized = Boolean(mine && definition && grant?.launchRevision === rule.launchRevision
        && grant.calendarId === definition.calendarId && grant.operation === definition.operation)
      const response = { eligible: Boolean(definition), authorized, canWithdraw: Boolean(mine),
        expectedScope, channel: destination?.label, cadence, calendarId: calendar?.id,
        teamId, channelId: rule.targetChannelId, operation: WEEKLY_CALENDAR_COUNT }
      if (!change) return response
      if (expectedScope !== change.expectedScope || (change.authorize ? !definition : !mine)) return null
      if (grant && (!change.authorize || !authorized)) {
        await tx.weeklyProjectionGrant.update({ where: { id: grant.id }, data: { withdrawnAt: new Date() } })
      }
      if (change.authorize && !authorized && definition) await tx.weeklyProjectionGrant.create({ data: definition })
      return { authorized: change.authorize }
    })
    if (!state || writing && 'eligible' in state) {
      sendApiError(reply, 409, 'PROJECTION_SCOPE_CHANGED', 'Review the current weekly task before changing permission.')
      return reply
    }
    return createApiResponse(state)
  } })
}
