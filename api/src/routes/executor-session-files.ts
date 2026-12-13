import { Readable } from 'node:stream'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { callSessionFiles, transferSessionFile, SessionFilesError } from '@nessie/executor-manage'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { requestRecord } from '../lib/request-input.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

const address = z.object({ executorId: z.string().uuid(), sessionId: z.string().uuid() }).strict()
const resourceAddress = address.extend({ resourceId: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/u),
  '*': z.string().max(2048).optional() })
const path = '/api/v1/executors/:executorId/coding-sessions/:sessionId/files'
const responseHeaders = new Set(['content-type', 'content-length', 'content-range', 'content-disposition',
  'accept-ranges', 'content-security-policy', 'etag', 'last-modified'])

function signalFor(request: FastifyRequest, reply: FastifyReply): AbortSignal {
  const controller = new AbortController()
  const abort = () => { controller.abort(); finish() }
  const finish = () => {
    request.raw.off('aborted', abort)
    reply.raw.off('close', abort)
    reply.raw.off('finish', finish)
  }
  request.raw.once('aborted', abort)
  reply.raw.once('close', abort)
  reply.raw.once('finish', finish)
  if (request.raw.aborted) abort()
  return controller.signal
}

function handleError(reply: FastifyReply, error: unknown): boolean {
  if (sendExecutorError(reply, error)) return true
  if (!(error instanceof SessionFilesError)) return false
  const status = { unbound: 503, invalid: 400, denied: 404, changed: 409, expired: 410 }[error.code]
  sendApiError(reply, status, `T3_SESSION_FILES_${error.code.toUpperCase()}`,
    error.code === 'unbound' ? 'Session file access is not available on this computer.' : 'Session file request refused.')
  return true
}

/** Same operation service for UI/WebMCP/MCP. This route never stores executor bytes
 * in server blob storage. Resource routes accept only an opaque handle and an
 * optional relative HTML asset suffix; they never fetch an upstream URL.
 */
export function registerExecutorSessionFileRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const files = { prisma: deps.prisma, transport: deps.sessionFilesTransport }
  app.post(path + '/operations', { bodyLimit: 16 * 1024 }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(address, request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'private, no-store')
    try {
      return createApiResponse(await callSessionFiles(files, actor, params, request.body, signalFor(request, reply)))
    } catch (error) {
      if (handleError(reply, error)) return reply
      throw error
    }
  })

  // Encapsulation keeps this streaming parser out of every other API route.
  void app.register(async scope => {
    scope.addContentTypeParser('application/octet-stream', (_request, payload, done) => done(null, payload))
    for (const suffix of ['', '/*']) scope.route({
      method: suffix ? ['GET', 'HEAD'] : ['PUT', 'GET', 'HEAD'],
      url: path + '/resources/:resourceId' + suffix, exposeHeadRoute: false,
      handler: async (request, reply) => {
        const actor = deps.requireActorContext(request, reply)
        if (!actor || !deps.requireUserActor(actor, reply)) return reply
        const params = parseInput(resourceAddress, request.params, reply)
        if (!params) return reply
        if (Object.keys(requestRecord.parse(request.query)).length !== 0) {
          return sendApiError(reply, 400, 'T3_SESSION_FILES_INVALID', 'Resource queries are not supported.')
        }
        const method = request.method as 'PUT' | 'GET' | 'HEAD'
        if (method === 'PUT' && !(request.body instanceof Readable)) {
          return sendApiError(reply, 415, 'T3_SESSION_FILES_INVALID', 'Upload raw application/octet-stream bytes.')
        }
        const range = request.headers.range
        const ifRange = request.headers['if-range']
        if ((range && range.length > 256) || (ifRange && ifRange.length > 512)) {
          return sendApiError(reply, 400, 'T3_SESSION_FILES_INVALID', 'Range header is too long.')
        }
        try {
          const result = await transferSessionFile(files, actor, params, {
            resourceId: params.resourceId, method, signal: signalFor(request, reply),
            ...(params['*'] === undefined ? {} : { relativePath: params['*'] }),
            ...(range ? { range } : {}), ...(typeof ifRange === 'string' ? { ifRange } : {}),
            ...(method === 'PUT' ? { body: request.body as Readable } : {}),
          })
          reply.code(result.status)
          for (const [name, value] of Object.entries(result.headers)) {
            if (responseHeaders.has(name.toLowerCase())) reply.header(name, value)
          }
          reply.header('Cache-Control', 'private, no-store')
          reply.header('X-Content-Type-Options', 'nosniff')
          return result.body && method !== 'HEAD' ? reply.send(Readable.from(result.body)) : reply.send()
        } catch (error) {
          if (handleError(reply, error)) return reply
          throw error
        }
      },
    })
  })
}
