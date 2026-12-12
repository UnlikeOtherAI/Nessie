import { announceAppConnectionRequest } from '../services/app-connection-announce.js'
import { buildOAuthCallbackUrl } from './mcp/oauth.js'
import { submitAppConnectionClient, selectAppConnectionResource } from '../services/app-connection-client-actions.js'
import { AppConnectionRequestClientSchema, AppConnectionRequestResourceSchema, AppConnectionRequestSecretSchema, BeginAppConnectionRequestSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { isClientCredentialsConfig } from '@nessie/mcp-manage'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  buildAppConnectContext,
  guardAppConnectAttempt,
  sendAppsConnectError,
} from './apps-connect.js'
import {
  APP_CONNECTION_REQUEST_ACTION_ERROR_CODES,
  AppConnectionRequestActionError,
  beginAppConnectionRequest,
} from '../services/app-connection-request-actions.js'
import { resumeAppConnectionRecovery, submitAppConnectionRequestSecret } from '../services/app-connection-recovery-actions.js'
import { getAppConnectionRequestPresenter } from '../services/app-connection-request-presenter.js'
import type { RouteDeps } from './types.js'

const RequestParamsSchema = z.object({ id: z.string().uuid() })

/**
 * The authenticated, viewer-scoped read behind an app-setup message card.
 * Mutations live in a later registrar: keeping this route read-only means a
 * message render can never initiate contact with a third-party service.
 */
export const registerAppConnectionRequestRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.get('/api/v1/integrations/agent-app-connection-requests/:id', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(RequestParamsSchema, request.params, reply, 'id')
    if (!params) return reply

    const presenter = await getAppConnectionRequestPresenter(prisma, actorContext, params.id)
    if (!presenter) {
      // Do not distinguish a missing request from one owned by another person.
      sendApiError(reply, 404, 'APP_CONNECTION_REQUEST_NOT_FOUND', 'App connection request not found')
      return reply
    }
    const waitsForClient = ['needs_client', 'failed'].includes(presenter.status)
    // A service account has no redirect URI to register; read only that one fact of the chosen app's sign-in.
    const chosen = waitsForClient && presenter.selectedCatalogEntryId ? await prisma.mcpCatalogEntry.findUnique({
      where: { id: presenter.selectedCatalogEntryId }, select: { authConfig: true },
    }) : null
    const serviceAccount = isClientCredentialsConfig(chosen?.authConfig)
    return createApiResponse({ ...presenter,
      redirectUri: waitsForClient && !serviceAccount ? buildOAuthCallbackUrl(request, deps.config) : null,
      ...(serviceAccount ? { serviceAccount: true } : {}) })
  })

  for (const action of ['client', 'resource'] as const) {
    app.post(`/api/v1/integrations/agent-app-connection-requests/:id/${action}`, async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext || !requireUserActor(actorContext, reply)) return reply
      if (!(await guardAppConnectAttempt(request, reply, actorContext, deps))) return reply
      const params = parseInput(RequestParamsSchema, request.params, reply, 'id')
      if (!params) return reply
      const context = buildAppConnectContext(request, reply, actorContext, deps)
      if (!context) return reply
      try {
        if (action === 'client') {
          const body = parseInput(AppConnectionRequestClientSchema, request.body, reply)
          if (!body) return reply
          return createApiResponse(await submitAppConnectionClient(prisma, context, params.id, body))
        }
        const body = parseInput(AppConnectionRequestResourceSchema, request.body, reply)
        if (!body) return reply
        await selectAppConnectionResource(prisma, context, params.id, body.resourceId)
        return createApiResponse({ selected: true })
      } catch (error) {
        if (error instanceof AppConnectionRequestActionError) {
          sendApiError(reply, 409, error.code, error.message)
          return reply
        }
        if (sendAppsConnectError(reply, error)) return reply
        throw error
      } finally {
        await announceAppConnectionRequest(deps, params.id)
      }
    })
  }

  for (const action of ['secret', 'resume'] as const) {
    app.post(`/api/v1/integrations/agent-app-connection-requests/:id/${action}`, async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext || !requireUserActor(actorContext, reply)) return reply
      if (!(await guardAppConnectAttempt(request, reply, actorContext, deps))) return reply
      const params = parseInput(RequestParamsSchema, request.params, reply, 'id')
      if (!params) return reply
      const secret = action === 'secret' ? parseInput(AppConnectionRequestSecretSchema, request.body, reply) : null
      if (action === 'secret' && !secret) return reply
      const context = buildAppConnectContext(request, reply, actorContext, deps)
      if (!context) return reply
      try {
        if (secret) {
          await submitAppConnectionRequestSecret(prisma, context, params.id, secret.secret, secret.connectionFields)
          return createApiResponse({ submitted: true })
        }
        return createApiResponse(await resumeAppConnectionRecovery(prisma, context, params.id))
      } catch (error) {
        if (error instanceof AppConnectionRequestActionError) {
          sendApiError(reply, error.code === APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_FOUND ? 404 : 409,
            error.code, error.message)
          return reply
        }
        if (sendAppsConnectError(reply, error)) return reply
        throw error
      } finally {
        await announceAppConnectionRequest(deps, params.id)
      }
    })
  }

  app.post('/api/v1/integrations/agent-app-connection-requests/:id/begin' , async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    if (!(await guardAppConnectAttempt(request, reply, actorContext, deps))) return reply

    const params = parseInput(RequestParamsSchema, request.params, reply, 'id')
    if (!params) return reply
    const body = parseInput(BeginAppConnectionRequestSchema, request.body, reply)
    if (!body) return reply
    const context = buildAppConnectContext(request, reply, actorContext, deps)
    if (!context) return reply

    try {
      const result = await beginAppConnectionRequest(
        prisma,
        actorContext,
        params.id,
        body.catalogEntryId,
        { ...context, oauth: { ...context.oauth, connectionFields: body.connectionFields } },
      )
      return createApiResponse(result)
    } catch (error) {
      if (error instanceof AppConnectionRequestActionError) {
        const status = error.code === APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_FOUND ? 404 : 409
        sendApiError(reply, status, error.code, error.message)
        return reply
      }
      if (sendAppsConnectError(reply, error)) return reply
      throw error
    } finally {
      await announceAppConnectionRequest(deps, params.id)
    }
  })
}
