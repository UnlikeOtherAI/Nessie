import type { BrowserCookieImport, Prisma } from '@prisma/client'
import {
  COOKIE_IMPORT_CLAIM_MS, CloudBrowserUnknownOutcomeError, importBrowserCookies, reconcileBrowserCookieImports,
} from '@nessie/browser-cloud'
import { authorizeExecutorDaemonControlCall, ExecutorError } from '@nessie/executor-manage'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { canonicalExecutorJson, type AuthorizedActionContext } from '@nessie/schemas'
import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'

import { BrowserCookieImportPendingBodySchema, BrowserCookieImportUploadBodySchema } from '../contracts/browser-cookie-imports.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { cookieImportSourceWhere, cookieImportTargetInput, loadFreshPrivateImportTarget,
  prepareCookieImportActor } from '../services/browser-cookie-import-authority.js'
import type { BrowserCookieImportRouteDeps } from './browser-cookie-imports.js'

const daemonError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof ExecutorError)) return false
  sendApiError(reply, 401, error.code, 'The executor import request is no longer valid.')
  return true
}
const claimWhere = (row: BrowserCookieImport, now = new Date()): Prisma.BrowserCookieImportWhereInput => ({
  id: row.id, state: 'importing', claimId: row.claimId,
  claimExpiresAt: { gt: now }, expiresAt: { gt: now },
})

export const registerBrowserCookieImportDaemonRoutes = (
  app: FastifyInstance, deps: BrowserCookieImportRouteDeps,
): void => {
  const resolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
  const cookieImporter = deps.browserCookieImporter ?? importBrowserCookies
  const loadTarget = deps.privateImportTargetLoader ?? loadFreshPrivateImportTarget
  const currentTarget = async (tx: Prisma.TransactionClient, row: BrowserCookieImport,
    sourceActor: AuthorizedActionContext, connectionEpoch: string) => {
    if (!row.teamId || row.expiresAt <= new Date()) return null
    const source = await tx.executor.findFirst({ where: {
      ...await cookieImportSourceWhere(tx, { executorId: row.executorId, organizationId: row.organizationId,
        teamId: row.teamId, userId: row.actorId }), activeConnectionEpoch: BigInt(connectionEpoch),
    }, select: { id: true } })
    return source ? loadTarget(tx, cookieImportTargetInput(row, sourceActor)) : null
  }

  app.post('/api/executor-daemon/browser-cookie-imports/pending', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(BrowserCookieImportPendingBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const row = await authorizeExecutorDaemonControlCall(deps.prisma, {
        ...body,
        payload: { connectionEpoch: body.connectionEpoch, executorId: body.executorId, observedAt: body.observedAt },
        type: 'browser_cookie_import.poll',
      }, async tx => {
        await reconcileBrowserCookieImports(tx, { where: { executorId: body.executorId } })
        return tx.browserCookieImport.findFirst({
          where: { executorId: body.executorId, expiresAt: { gt: new Date() }, state: 'pending' },
          orderBy: { createdAt: 'asc' },
        })
      })
      // Admission may call UOA, so it happens outside the daemon's connection lock.
      const actor = row && await prepareCookieImportActor(deps.humanAuthority, row)
      const target = row && actor && await currentTarget(deps.prisma, row, actor, body.connectionEpoch)
      const pending = row && await deps.prisma.browserCookieImport.count({
        where: { id: row.id, state: 'pending', expiresAt: { gt: new Date() } },
      })
      return createApiResponse({ offer: target && pending && row ? {
        destination: { agentName: target.agentName, retention: 'Kept in your private browser until you revoke it.', userName: 'You' },
        expiresAt: row.expiresAt.toISOString(), origins: row.origins, requestId: row.id,
      } : null })
    } catch (error) {
      if (daemonError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/executor-daemon/browser-cookie-imports/upload', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(BrowserCookieImportUploadBodySchema, request.body, reply)
    if (!body) return reply
    const digest = 'sha256:' + createHash('sha256').update(canonicalExecutorJson(body.cookies)).digest('hex')
    if (digest !== body.payloadDigest || new Set(body.selectedOrigins).size !== body.selectedOrigins.length) {
      return sendApiError(reply, 400, 'BROWSER_COOKIE_IMPORT_REJECTED', 'Selected-site import was rejected.')
    }
    const signed = {
      connectionEpoch: body.connectionEpoch, executorId: body.executorId, observedAt: body.submittedAt,
      payload: { connectionEpoch: body.connectionEpoch, cookies: body.cookies, executorId: body.executorId,
        payloadDigest: body.payloadDigest, requestId: body.requestId,
        selectedOrigins: body.selectedOrigins, submittedAt: body.submittedAt },
      signature: body.signature, type: 'browser_cookie_import.upload' as const,
    }
    try {
      const offer = await authorizeExecutorDaemonControlCall(deps.prisma, signed, async tx => {
        await reconcileBrowserCookieImports(tx, {
          where: { executorId: body.executorId, id: body.requestId }, limit: 1,
        })
        return tx.browserCookieImport.findFirst({ where: {
          executorId: body.executorId, id: body.requestId, expiresAt: { gt: new Date() }, state: 'pending',
        } })
      })
      const actor = offer && await prepareCookieImportActor(deps.humanAuthority, offer)
      const claimed = offer && actor && await authorizeExecutorDaemonControlCall(deps.prisma, signed, async tx => {
        const target = await currentTarget(tx, offer, actor, body.connectionEpoch)
        if (!target || !body.selectedOrigins.every(origin => offer.origins.includes(origin))
          || body.cookies.imports.some(entry => !body.selectedOrigins.includes(entry.origin))) return null
        const now = new Date()
        const claimId = randomUUID()
        const claimExpiresAt = new Date(Math.min(offer.expiresAt.getTime(), now.getTime() + COOKIE_IMPORT_CLAIM_MS))
        const won = await tx.browserCookieImport.updateMany({
          where: { id: offer.id, state: 'pending', expiresAt: { gt: now } },
          data: { claimedAt: now, claimId, claimExpiresAt, state: 'importing' },
        })
        return won.count === 1 ? { ...offer, claimId, claimExpiresAt, agentOwnerUserId: target.agentOwnerUserId } : null
      })
      if (!claimed || !claimed.teamId) return sendApiError(reply, 409, 'BROWSER_COOKIE_IMPORT_UNAVAILABLE',
        'This import is no longer available.')
      const authorizeWrite = async () => {
        const original = await prepareCookieImportActor(deps.humanAuthority, claimed)
        if (!original || !await currentTarget(deps.prisma, claimed, original, body.connectionEpoch)
          || !await deps.prisma.browserCookieImport.count({ where: claimWhere(claimed) })) {
          throw new Error('BROWSER_COOKIE_IMPORT_UNAVAILABLE')
        }
      }
      try {
        await cookieImporter({ encryptionSecret: deps.encryptionKeyRing, prisma: deps.prisma,
          resolveSecret: ref => resolver.resolve(ref) }, {
          agentId: claimed.agentId, agentOwnerUserId: claimed.agentOwnerUserId, cookies: body.cookies.imports,
          expiresAt: claimed.expiresAt, organizationId: claimed.organizationId, teamId: claimed.teamId,
          threadId: claimed.threadId, userId: claimed.actorId, authorizeWrite,
        })
        const completed = await deps.prisma.browserCookieImport.updateMany({ where: claimWhere(claimed),
          data: { importedAt: new Date(), state: 'imported', claimId: null, claimExpiresAt: null } })
        if (completed.count !== 1) throw new CloudBrowserUnknownOutcomeError('The import claim expired before completion.')
        return createApiResponse({ status: 'imported' as const })
      } catch (error) {
        const unknown = error instanceof CloudBrowserUnknownOutcomeError
        const settled = await deps.prisma.browserCookieImport.updateMany({ where: claimWhere(claimed), data: {
          errorCode: unknown ? 'BROWSER_COOKIE_IMPORT_UNKNOWN' : 'BROWSER_COOKIE_IMPORT_FAILED',
          state: unknown ? 'unknown' : 'failed', claimId: null, claimExpiresAt: null,
        } })
        await reconcileBrowserCookieImports(deps.prisma, { where: { id: claimed.id }, limit: 1 })
        const uncertain = unknown || settled.count !== 1
        return sendApiError(reply, 409, uncertain ? 'BROWSER_COOKIE_IMPORT_UNKNOWN' : 'BROWSER_COOKIE_IMPORT_FAILED', uncertain
          ? 'The site may have received the import. Check the private browser before starting another.'
          : 'The site may require a manual sign-in.')
      }
    } catch (error) {
      if (daemonError(reply, error)) return reply
      throw error
    }
  })
}
