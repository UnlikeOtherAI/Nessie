import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import Fastify, { type FastifyInstance } from 'fastify'

import { registerGlobalAuthHook } from '../lib/global-auth-hook.js'
import { registerRawBodyJsonParser } from '../lib/raw-body-json-parser.js'
import { registerAccountSlotGuard } from '../lib/refresh-cookie.js'
import {
  createCorsOriginChecker,
  createFastifyTrustProxyConfig,
  type ServerContext,
} from '../lib/server-context.js'
import { createLifecycleState, isDraining, type LifecycleState } from '../lifecycle.js'
import { registerApiErrorHandler } from './errors.js'
import { createApiResponse } from './http.js'
import {
  registerApiSection,
  type ApiSectionDefinition,
  type ApiSectionName,
} from './section.js'

export type ApiServerShellOptions = {
  lifecycle?: LifecycleState
  serverContext: ServerContext
  /** Service label reported on `/api/v1/health` (e.g. `api` or `api-inference`). */
  serviceName?: string
  /** Optional `onRequest` wrapper hook (e.g. request-scoped AsyncLocalStorage). */
  onRequestWrapper?: (done: () => void) => void
  /** Register `/api/v1/health` and `/api/v1/health/ready` on the shell (default true). */
  registerHealthProbes?: boolean
}

/**
 * Build the shared Fastify server shell used by both the modular monolith and
 * every standalone single-section server.
 *
 * Keeping transport setup (trustProxy, redacted logging, CORS, cookies,
 * multipart, WebSocket, security headers, global auth + rate-limit hooks,
 * canonical error handler, and health probes) in one place guarantees that
 * splitting a section into its own server preserves identical security and
 * wire semantics.
 */
export const createApiServerShell = async (
  options: ApiServerShellOptions,
): Promise<{ app: FastifyInstance; lifecycle: LifecycleState }> => {
  const { serverContext } = options
  const {
    allowedCorsOrigins,
    authenticateRequest,
    config,
    prisma,
    rateLimiter,
    teamHostBaseDomain,
  } = serverContext
  const lifecycle = options.lifecycle ?? createLifecycleState()
  const serviceName = options.serviceName ?? 'api'

  const app = Fastify({
    trustProxy: createFastifyTrustProxyConfig(config.api.trustedProxyHops),
    logger: {
      redact: {
        paths: ['req.url'],
        censor: (value: unknown) =>
          typeof value === 'string'
            ? value.replace(/([?&])token=[^&]*/gi, '$1token=[REDACTED]')
            : value,
      },
    },
  })

  registerApiErrorHandler(app)
  registerRawBodyJsonParser(app)

  if (config.mode !== 'local' && allowedCorsOrigins.size === 0) {
    app.log.warn('No CORS allowlist configured; browser cross-origin requests will be denied')
  }

  await app.register(cors, {
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    origin: createCorsOriginChecker({
      allowedOrigins: allowedCorsOrigins,
      mode: config.mode,
      teamHostBaseDomain,
    }),
  })
  await app.register(cookie)
  await app.register(websocket)
  await app.register(multipart, {
    limits: { fileSize: config.storage.maxUploadBytes, files: 1 },
  })

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin')
    reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    reply.removeHeader('X-Powered-By')
    return payload
  })

  app.decorateRequest('actorContext', null)

  if (options.onRequestWrapper) {
    const wrap = options.onRequestWrapper
    app.addHook('onRequest', (_request, _reply, done) => {
      wrap(done)
    })
  }

  registerGlobalAuthHook(app, { authenticateRequest, config, prisma, rateLimiter })
  registerAccountSlotGuard(app)

  if (options.registerHealthProbes !== false) {
    app.get('/api/v1/health', { config: { public: true } }, async (_request, reply) => {
      const draining = isDraining(lifecycle)
      return reply.code(draining ? 503 : 200).send(
        createApiResponse({
          service: serviceName,
          status: draining ? 'draining' : 'ok',
        }),
      )
    })

    app.get('/api/v1/health/ready', { config: { public: true } }, async (_request, reply) => {
      let database = false
      try {
        await prisma.$queryRaw`SELECT 1`
        database = true
      } catch {
        database = false
      }
      const ready = database && !isDraining(lifecycle)
      return reply.code(ready ? 200 : 503).send(
        createApiResponse({
          checks: { database },
          ready,
          service: serviceName,
        }),
      )
    })
  }

  return { app, lifecycle }
}

/**
 * Boot a single API section as an independent Fastify application.
 *
 * Used both for standalone single-section deployments and for fast, isolated
 * section integration tests that do not need to construct unrelated services.
 */
export const buildSectionApp = async <
  TName extends ApiSectionName,
  TDeps,
  TRootDeps,
>(
  section: ApiSectionDefinition<TName, TDeps, TRootDeps>,
  options: {
    deps: TDeps
    lifecycle?: LifecycleState
    onRequestWrapper?: (done: () => void) => void
    serverContext: ServerContext
  },
): Promise<{ app: FastifyInstance; lifecycle: LifecycleState }> => {
  const { app, lifecycle } = await createApiServerShell({
    lifecycle: options.lifecycle,
    onRequestWrapper: options.onRequestWrapper,
    serverContext: options.serverContext,
    serviceName: `api-${section.name}`,
  })
  await registerApiSection(app, section, options.deps)
  return { app, lifecycle }
}
