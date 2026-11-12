import { captureHumanAuthorityReference } from '@nessie/runtime'
import { importBrowserCookies, reconcileBrowserCookieImports } from '@nessie/browser-cloud'
import type { FastifyInstance } from 'fastify'

import { CreateBrowserCookieImportBodySchema } from '../contracts/browser-cookie-imports.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { cookieImportSourceWhere, loadFreshPrivateImportTarget } from '../services/browser-cookie-import-authority.js'
import { registerBrowserCookieImportDaemonRoutes } from './browser-cookie-import-daemon.js'
import type { RouteDeps } from './types.js'

export { loadFreshPrivateImportTarget } from '../services/browser-cookie-import-authority.js'
export type BrowserCookieImportRouteDeps = RouteDeps & {
  /** Exercise signed admission without contacting the cloud provider. */
  browserCookieImporter?: typeof importBrowserCookies
  privateImportTargetLoader?: typeof loadFreshPrivateImportTarget
}
const MAX_IMPORT_TTL_MS = 5 * 60 * 1_000

export const registerBrowserCookieImportRoutes = (app: FastifyInstance, deps: BrowserCookieImportRouteDeps): void => {
  const loadTarget = deps.privateImportTargetLoader ?? loadFreshPrivateImportTarget
  app.post('/api/browser-cookie-imports', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(CreateBrowserCookieImportBodySchema, request.body, reply)
    if (!body) return reply
    const teamId = actor.tenant.teamId
    if (!teamId) return sendApiError(reply, 404, 'NOT_FOUND', 'Private browser import is not available.')
    const input = { ...body, organizationId: actor.tenant.organizationId, teamId,
      userId: actor.actor.actorId, sourceActor: actor }
    const created = await deps.prisma.$transaction(async tx => {
      const [target, executor] = await Promise.all([
        loadTarget(tx, input),
        tx.executor.findFirst({ where: await cookieImportSourceWhere(tx, input), select: { id: true } }),
      ])
      if (!target || !executor) return null
      return tx.browserCookieImport.create({ data: {
        actorId: input.userId, actorContext: captureHumanAuthorityReference(actor),
        agentId: body.agentId, executorId: body.executorId, organizationId: input.organizationId,
        expiresAt: new Date(Date.now() + MAX_IMPORT_TTL_MS), origins: body.origins, teamId, threadId: body.threadId,
      }, select: { expiresAt: true, id: true, state: true } })
    })
    if (!created) return sendApiError(reply, 404, 'NOT_FOUND', 'Private browser import is not available.')
    return reply.code(201).send(createApiResponse({
      expiresAt: created.expiresAt.toISOString(), id: created.id, state: created.state,
    }))
  })

  app.get('/api/browser-cookie-imports/:importId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!actor.tenant.teamId) return sendApiError(reply, 404, 'NOT_FOUND', 'Browser import not found.')
    const { importId } = request.params as { importId: string }
    const where = { id: importId, actorId: actor.actor.actorId,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? '' }
    await reconcileBrowserCookieImports(deps.prisma, { where, limit: 1 })
    const row = await deps.prisma.browserCookieImport.findFirst({ where,
      select: { errorCode: true, expiresAt: true, id: true, state: true } })
    if (!row) return sendApiError(reply, 404, 'NOT_FOUND', 'Browser import not found.')
    return createApiResponse({
      errorCode: row.errorCode, expiresAt: row.expiresAt.toISOString(), id: row.id, state: row.state,
    })
  })

  app.delete('/api/browser-cookie-imports/:importId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!actor.tenant.teamId) return sendApiError(reply, 404, 'NOT_FOUND', 'Browser import not found.')
    const { importId } = request.params as { importId: string }
    const where = { id: importId, actorId: actor.actor.actorId,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? '' }
    await reconcileBrowserCookieImports(deps.prisma, { where, limit: 1 })
    const cancelled = await deps.prisma.browserCookieImport.updateMany({
      where: { ...where, state: 'pending', expiresAt: { gt: new Date() } }, data: { state: 'cancelled' },
    })
    if (cancelled.count !== 1) return sendApiError(reply, 409, 'BROWSER_COOKIE_IMPORT_UNAVAILABLE',
      'This import can no longer be cancelled.')
    return reply.code(204).send()
  })
  registerBrowserCookieImportDaemonRoutes(app, deps)
}
