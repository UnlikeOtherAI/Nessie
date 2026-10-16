import type { FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  DashboardAccessError,
  DashboardFetchError,
  DashboardNormalizeError,
  DashboardServiceError,
  DashboardRevisionConflictError,
  applyDashboardDelta,
  getDashboardWithWidgets,
  setSourceCredential,
  createDashboardMembership,
  resolveDashboardActor,
} from '@nessie/dashboard'
import { formatZodIssues, isAdminActor } from '@nessie/schemas'
import { sendApiError } from '../lib/api.js'
import { sendRevisionConflict } from '../lib/if-match.js'
import type { RouteDeps } from './types.js'
import type { DashboardEgressPolicy } from '@nessie/dashboard'

export type DashboardRouteDeps = RouteDeps & {
  egressPolicy: DashboardEgressPolicy
  credentials: Parameters<typeof setSourceCredential>[2]
}

const sendDashboardError = (reply: Parameters<typeof sendApiError>[0], error: unknown): boolean => {
  if (error instanceof z.ZodError) {
    // A malformed widget definition is an author error, not a server fault.
    // Without this the contract still rejects the payload — but as a 500 with
    // no usable message, which makes an agent retry blindly instead of fixing
    // the field it got wrong.
    const detail = formatZodIssues(error, { emptyPathLabel: 'body', separator: ': ' })
    sendApiError(reply, 400, 'DASHBOARD_WIDGET_INVALID', detail)
    return true
  }
  if (error instanceof DashboardAccessError) {
    // `not_found` for an unreachable resource: a viewer with no path to a
    // dashboard should not learn that the id exists.
    const status = error.decision.reason === 'not_found' ? 404 : 403
    sendApiError(reply, status, `DASHBOARD_${error.decision.reason.toUpperCase()}`, 'not available')
    return true
  }
  if (error instanceof DashboardRevisionConflictError) {
    sendRevisionConflict(
      reply,
      error.code,
      error.message,
      error.currentRevision,
    )
    return true
  }
  if (error instanceof DashboardServiceError) {
    sendApiError(reply, error.httpStatus, error.code, error.message)
    return true
  }
  if (error instanceof DashboardFetchError || error instanceof DashboardNormalizeError) {
    // A stable code and an operator-safe detail. Never an upstream body.
    sendApiError(reply, 422, error.code, error.detail ?? error.code)
    return true
  }
  return false
}

export const createDashboardRouteContext = (deps: DashboardRouteDeps) => {
  const { prisma, requireActorContext, requireUserActor, realtimeHub } = deps

  const contextFor = async (request: FastifyRequest, reply: FastifyReply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return null
    if (!requireUserActor(actorContext, reply)) return null

    const actor = await resolveDashboardActor(prisma, {
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    })
    if (!actor) {
      sendApiError(reply, 403, 'DASHBOARD_FORBIDDEN', 'membership is not active')
      return null
    }
    // Request admission owns the live SSO role; the local row can lag it.
    actor.role = isAdminActor(actorContext) ? 'admin' : 'member'
    return {
      prisma,
      membership: createDashboardMembership(prisma, {
        authority: { teamId: actorContext.tenant.teamId ?? null, uoaIdentity: actorContext.actionContext.uoaIdentity },
      }),
      actor,
    }
  }

  const dashboardForWidget = async (context: NonNullable<Awaited<ReturnType<typeof contextFor>>>, widgetId: string) => {
    const widget = await prisma.dashboardWidget.findFirst({
      where: { id: widgetId, organizationId: context.actor.organizationId },
      select: { dashboardId: true },
    })
    if (!widget) throw new DashboardServiceError(404, 'DASHBOARD_WIDGET_NOT_FOUND', 'widget not found')
    return getDashboardWithWidgets(context, widget.dashboardId)
  }

  const applyAndPublish = async (
    context: NonNullable<Awaited<ReturnType<typeof contextFor>>>,
    input: Parameters<typeof applyDashboardDelta>[1],
    options?: Parameters<typeof applyDashboardDelta>[2],
  ) => {
    const result = await applyDashboardDelta(context, input, options)
    if (!result.replayed) {
      await realtimeHub.publishWs([{ kind: 'dashboard', dashboardId: result.dashboard.id }], {
        event: 'dashboard.updated',
        data: { dashboardId: result.dashboard.id, revision: result.dashboard.revision },
      })
    }
    return result
  }
  return { contextFor, dashboardForWidget, applyAndPublish, sendDashboardError }
}

export type DashboardRouteContext = ReturnType<typeof createDashboardRouteContext>
