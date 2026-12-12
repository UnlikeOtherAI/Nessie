import { createUoaCloudBrowserBilling } from '@nessie/team-admin/uoa-billing'
import { createUoaAssuranceResolver } from '@nessie/runtime'
import { Prisma } from '@prisma/client'
import {
  browserTeamForChannel,
  CloudBrowserUnknownOutcomeError,
  importBrowserCookies,
  isPrivateBrowserHome,
} from '@nessie/browser-cloud'
import { authorizeExecutorDaemonControlCall, ExecutorError } from '@nessie/executor-manage'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { canonicalExecutorJson, UoaSessionIdentitySchema } from '@nessie/schemas'
import { BROWSER_OPEN_TOOL_ID, agentHoldsExplicitBuiltin } from '@nessie/runtime'
import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'

import {
  BrowserCookieImportPendingBodySchema,
  BrowserCookieImportUploadBodySchema,
  CreateBrowserCookieImportBodySchema,
} from '../contracts/browser-cookie-imports.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const MAX_IMPORT_TTL_MS = 5 * 60 * 1_000

type ImportDatabase = Pick<Prisma.TransactionClient,
  'agent' | 'agentBinding' | 'channelMember' | 'cloudBrowserConnection' | 'organizationMember' | 'thread'>

type ImportTarget = {
  agentName: string
  agentOwnerUserId: string | null
}

/**
 * Recheck every mutable authority at create, poll and upload. The import row
 * is an offer, not a durable entitlement: losing a membership, private-home
 * binding, tool grant, or personal connection invalidates it before cookies
 * cross the executor boundary.
 */
export const loadFreshPrivateImportTarget = async (
  prisma: ImportDatabase,
  input: { agentId: string; organizationId: string; threadId: string; userId: string },
): Promise<ImportTarget | null> => {
  const [home, agent, personalConnection] = await Promise.all([
    isPrivateBrowserHome(prisma, input),
    prisma.agent.findFirst({
      where: { id: input.agentId, organizationId: input.organizationId },
      select: { agentKind: true, name: true, ownerUserId: true, toolPolicy: true },
    }),
    prisma.cloudBrowserConnection.count({
      where: {
        organizationId: null,
        scope: 'platform',
        status: 'active',
      },
    }),
  ])
  if (!home || !agent || personalConnection < 1
    || !agentHoldsExplicitBuiltin(agent, BROWSER_OPEN_TOOL_ID)) return null
  return { agentName: agent.name, agentOwnerUserId: agent.ownerUserId }
}

const daemonError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof ExecutorError)) return false
  sendApiError(reply, 401, error.code, 'The executor import request is no longer valid.')
  return true
}

type BrowserCookieImportRouteDeps = RouteDeps & {
  /** Keeps the route's signed/CAS boundary testable without a Browserbase call. */
  browserCookieImporter?: typeof importBrowserCookies
  /** Rechecked at every boundary; injectable for the isolated protocol test. */
  privateImportTargetLoader?: typeof loadFreshPrivateImportTarget
}

type BrowserCookieImportPayload = {
  actorId: string
  agentId: string
  threadId: string
  teamId: string | null
  origins: string[]
  billingIdentity: unknown
  claimedAt: string | null
  importedAt: string | null
  errorCode: string | null
}

const parseImportPayload = (value: Prisma.JsonValue | null): BrowserCookieImportPayload => {
  const obj = (value && typeof value === 'object' && !Array.isArray(value))
    ? value as Record<string, unknown>
    : {}
  return {
    actorId: typeof obj.actorId === 'string' ? obj.actorId : '',
    agentId: typeof obj.agentId === 'string' ? obj.agentId : '',
    threadId: typeof obj.threadId === 'string' ? obj.threadId : '',
    teamId: typeof obj.teamId === 'string' ? obj.teamId : null,
    origins: Array.isArray(obj.origins) ? obj.origins.filter((v): v is string => typeof v === 'string') : [],
    billingIdentity: obj.billingIdentity ?? null,
    claimedAt: typeof obj.claimedAt === 'string' ? obj.claimedAt : null,
    importedAt: typeof obj.importedAt === 'string' ? obj.importedAt : null,
    errorCode: typeof obj.errorCode === 'string' ? obj.errorCode : null,
  }
}

export const registerBrowserCookieImportRoutes = (
  app: FastifyInstance,
  deps: BrowserCookieImportRouteDeps,
): void => {
  const resolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
  const cookieImporter = deps.browserCookieImporter ?? importBrowserCookies
  const loadTarget = deps.privateImportTargetLoader ?? loadFreshPrivateImportTarget

  app.post('/api/browser-cookie-imports', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(CreateBrowserCookieImportBodySchema, request.body, reply)
    if (!body) return reply
    const [target, executor] = await Promise.all([
      loadTarget(deps.prisma, {
        agentId: body.agentId,
        organizationId: actor.tenant.organizationId,
        threadId: body.threadId,
        userId: actor.actor.actorId,
      }),
      deps.prisma.executor.findFirst({
        where: { id: body.executorId, organizationId: actor.tenant.organizationId },
        select: { pairingOwnerUserId: true, scopeKind: true, status: true },
      }),
    ])
    // The personal store the cookies land in belongs to the thread's team,
    // read now: the executor's upload carries no selected team.
    const thread = await deps.prisma.thread.findFirst({
      where: { id: body.threadId, channel: { organizationId: actor.tenant.organizationId } },
      select: { channelId: true },
    })
    const teamId = thread && await browserTeamForChannel(deps.prisma, {
      channelId: thread.channelId,
      organizationId: actor.tenant.organizationId,
    })
    if (!target || !executor || !teamId || executor.scopeKind !== 'private'
      || executor.pairingOwnerUserId !== actor.actor.actorId || executor.status !== 'online') {
      sendApiError(reply, 404, 'NOT_FOUND', 'Private browser import is not available.')
      return reply
    }
    const importId = randomUUID()
    const expiresAt = new Date(Date.now() + MAX_IMPORT_TTL_MS)
    const initialPayload: BrowserCookieImportPayload = {
      actorId: actor.actor.actorId,
      agentId: body.agentId,
      threadId: body.threadId,
      teamId,
      origins: body.origins,
      billingIdentity: actor.actionContext.uoaIdentity ?? null,
      claimedAt: null,
      importedAt: null,
      errorCode: null,
    }
    const created = await deps.prisma.operationReceipt.create({
      data: {
        scopeKind: OPERATION_RECEIPT_SCOPE.BROWSER_COOKIE_IMPORT,
        scopeId: body.executorId,
        operationKey: importId,
        id: importId,
        organizationId: actor.tenant.organizationId,
        status: 'pending',
        expiresAt,
        payload: initialPayload as unknown as Prisma.InputJsonValue,
      },
      select: { expiresAt: true, id: true, status: true },
    })
    return reply.code(201).send(createApiResponse({
      expiresAt: (created.expiresAt ?? expiresAt).toISOString(), id: created.id ?? importId, state: created.status ?? 'pending',
    }))
  })

  app.get('/api/browser-cookie-imports/:importId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const { importId } = request.params as { importId: string }
    const row = await deps.prisma.operationReceipt.findFirst({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.BROWSER_COOKIE_IMPORT,
        id: importId,
        organizationId: actor.tenant.organizationId,
        payload: { path: ['actorId'], equals: actor.actor.actorId },
      },
      select: { id: true, expiresAt: true, status: true, payload: true },
    })
    if (!row || !row.expiresAt) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Browser import not found.')
      return reply
    }
    const payload = parseImportPayload(row.payload)
    return createApiResponse({
      errorCode: payload.errorCode, expiresAt: row.expiresAt.toISOString(), id: row.id ?? importId, state: row.status ?? 'pending',
    })
  })

  app.delete('/api/browser-cookie-imports/:importId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const { importId } = request.params as { importId: string }
    const cancelled = await deps.prisma.operationReceipt.updateMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.BROWSER_COOKIE_IMPORT,
        id: importId,
        organizationId: actor.tenant.organizationId,
        status: 'pending',
        payload: { path: ['actorId'], equals: actor.actor.actorId },
      },
      data: { status: 'cancelled' },
    })
    if (cancelled.count !== 1) {
      sendApiError(reply, 409, 'BROWSER_COOKIE_IMPORT_UNAVAILABLE', 'This import can no longer be cancelled.')
      return reply
    }
    return reply.code(204).send()
  })

  app.post(
    '/api/executor-daemon/browser-cookie-imports/pending',
    { config: { public: true } },
    async (request, reply) => {
    const body = parseInput(BrowserCookieImportPendingBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const offer = await authorizeExecutorDaemonControlCall(deps.prisma, {
        connectionEpoch: body.connectionEpoch,
        executorId: body.executorId,
        observedAt: body.observedAt,
        payload: { connectionEpoch: body.connectionEpoch, executorId: body.executorId, observedAt: body.observedAt },
        signature: body.signature,
        type: 'browser_cookie_import.poll',
      }, async (tx) => {
        const row = await tx.operationReceipt.findFirst({
          where: {
            scopeKind: OPERATION_RECEIPT_SCOPE.BROWSER_COOKIE_IMPORT,
            scopeId: body.executorId,
            expiresAt: { gt: new Date() },
            status: 'pending',
          },
          orderBy: { createdAt: 'asc' },
        })
        if (!row || !row.id || !row.organizationId || !row.expiresAt) return null
        const payload = parseImportPayload(row.payload)
        const target = await loadTarget(tx, {
          agentId: payload.agentId,
          organizationId: row.organizationId,
          threadId: payload.threadId,
          userId: payload.actorId,
        })
        if (!target) return null
        return {
          destination: {
            agentName: target.agentName,
            retention: 'Kept in your private browser until you revoke it.',
            userName: 'You',
          },
          expiresAt: row.expiresAt.toISOString(), origins: payload.origins, requestId: row.id,
        }
      })
      return createApiResponse({ offer })
    } catch (error) {
      if (daemonError(reply, error)) return reply
      throw error
    }
    },
  )

  app.post(
    '/api/executor-daemon/browser-cookie-imports/upload',
    { config: { public: true } },
    async (request, reply) => {
    const body = parseInput(BrowserCookieImportUploadBodySchema, request.body, reply)
    if (!body) return reply
    const digest = `sha256:${createHash('sha256').update(canonicalExecutorJson(body.cookies)).digest('hex')}`
    if (digest !== body.payloadDigest || new Set(body.selectedOrigins).size !== body.selectedOrigins.length) {
      sendApiError(reply, 400, 'BROWSER_COOKIE_IMPORT_REJECTED', 'Selected-site import was rejected.')
      return reply
    }
    try {
      const claimed = await authorizeExecutorDaemonControlCall(deps.prisma, {
        connectionEpoch: body.connectionEpoch,
        executorId: body.executorId,
        observedAt: body.submittedAt,
        payload: {
          connectionEpoch: body.connectionEpoch, cookies: body.cookies, executorId: body.executorId,
          payloadDigest: body.payloadDigest, requestId: body.requestId,
          selectedOrigins: body.selectedOrigins, submittedAt: body.submittedAt,
        },
        signature: body.signature,
        type: 'browser_cookie_import.upload',
      }, async (tx) => {
        const row = await tx.operationReceipt.findFirst({
          where: {
            scopeKind: OPERATION_RECEIPT_SCOPE.BROWSER_COOKIE_IMPORT,
            scopeId: body.executorId,
            operationKey: body.requestId,
            expiresAt: { gt: new Date() },
            status: 'pending',
          },
        })
        if (!row || !row.id || !row.organizationId || !row.expiresAt) return null
        const payload = parseImportPayload(row.payload)
        const executor = await tx.executor.findUnique({
          where: { id: body.executorId },
          select: { organizationId: true, pairingOwnerUserId: true, scopeKind: true },
        })
        if (!executor || !payload.teamId || executor.organizationId !== row.organizationId
          || executor.scopeKind !== 'private' || executor.pairingOwnerUserId !== payload.actorId) return null
        const target = await loadTarget(tx, {
          agentId: payload.agentId,
          organizationId: row.organizationId,
          threadId: payload.threadId,
          userId: payload.actorId,
        })
        if (!target || !body.selectedOrigins.every((origin) => payload.origins.includes(origin))
          || body.cookies.imports.some((entry) => !body.selectedOrigins.includes(entry.origin))) return null
        const nextPayload: BrowserCookieImportPayload = { ...payload, claimedAt: new Date().toISOString() }
        const won = await tx.operationReceipt.updateMany({
          where: {
            scopeKind: OPERATION_RECEIPT_SCOPE.BROWSER_COOKIE_IMPORT,
            scopeId: body.executorId,
            operationKey: body.requestId,
            status: 'pending',
          },
          data: {
            status: 'importing',
            payload: nextPayload as unknown as Prisma.InputJsonValue,
          },
        })
        return won.count === 1
          ? {
            id: row.id,
            organizationId: row.organizationId,
            expiresAt: row.expiresAt,
            payload: nextPayload,
            actorId: payload.actorId,
            agentId: payload.agentId,
            billingIdentity: payload.billingIdentity,
            threadId: payload.threadId,
            agentOwnerUserId: target.agentOwnerUserId,
            teamId: payload.teamId,
          }
          : null
      })
      if (!claimed) {
        sendApiError(reply, 409, 'BROWSER_COOKIE_IMPORT_UNAVAILABLE', 'This import is no longer available.')
        return reply
      }
      try {
        await cookieImporter({
          encryptionSecret: deps.encryptionKeyRing,
          prisma: deps.prisma,
          resolveSecret: (ref) => resolver.resolve(ref),
          billing: createUoaCloudBrowserBilling(deps.prisma, {
            assuranceResolver: createUoaAssuranceResolver(deps.prisma, deps.encryptionKeyRing),
          }),
        }, {
          billingPayer: { userId: claimed.actorId,
            uoaIdentity: UoaSessionIdentitySchema.parse(claimed.billingIdentity) },
          agentId: claimed.agentId,
          agentOwnerUserId: claimed.agentOwnerUserId,
          cookies: body.cookies.imports,
          expiresAt: claimed.expiresAt,
          organizationId: claimed.organizationId,
          teamId: claimed.teamId,
          threadId: claimed.threadId,
          userId: claimed.actorId,
        })
        await deps.prisma.operationReceipt.update({
          where: { id: claimed.id },
          data: {
            status: 'imported',
            payload: { ...claimed.payload, importedAt: new Date().toISOString() } as unknown as Prisma.InputJsonValue,
          },
        })
        return createApiResponse({ status: 'imported' as const })
      } catch (error) {
        const unknown = error instanceof CloudBrowserUnknownOutcomeError
        const errorCode = unknown ? 'BROWSER_COOKIE_IMPORT_UNKNOWN' : 'BROWSER_COOKIE_IMPORT_FAILED'
        await deps.prisma.operationReceipt.update({
          where: { id: claimed.id },
          data: {
            status: unknown ? 'unknown' : 'failed',
            payload: { ...claimed.payload, errorCode } as unknown as Prisma.InputJsonValue,
          },
        })
        sendApiError(reply, 409, errorCode, unknown
          ? 'The site may have received the import. Check the private browser before starting another.'
          : 'The site may require a manual sign-in.')
        return reply
      }
    } catch (error) {
      if (daemonError(reply, error)) return reply
      throw error
    }
    },
  )
}
