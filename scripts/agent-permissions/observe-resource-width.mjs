import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const directory = process.env.NESSIE_WIDTH_OBSERVER_DIR
if (!directory || globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('The width observer requires a private output directory and inherited loopback guard')
}
const output = join(directory, 'server-width-observer.ndjson')
const write = event => appendFileSync(output, JSON.stringify(event) + '\n', { mode: 0o600 })
write({ event: 'observer-loaded', pid: process.pid })

registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolution = nextResolve(specifier, context)
    if (resolution.url.endsWith('/scripts/agent-permissions/score.mjs')) {
      write({ event: 'formal-scorer-module-resolved', pid: process.pid })
    }
    if (specifier !== 'fastify') return resolution
    const wrapper = `
      import { createHash } from 'node:crypto'
      import { appendFile } from 'node:fs/promises'
      import { Socket } from 'node:net'
      import origin from ${JSON.stringify(resolution.url)}

      const file = ${JSON.stringify(pathToFileURL(output).href)}
      const targetRoute = '/api/knowledge-base/pages/:pageId'
      const locals = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
      const clock = () => process.hrtime.bigint().toString()
      const scope = request => request.method === 'GET' && request.routeOptions.url === targetRoute
        && typeof request.headers['x-permissions-attempt'] === 'string'
        && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request.headers['x-permissions-attempt'])

      export function fastify(...args) {
        const server = origin(...args)
        const payloads = new WeakMap()
        const events = []
        const emit = (event, request, fields = {}) => events.push({
          event, monotonicNs: clock(), pid: process.pid, attempt: request.headers['x-permissions-attempt'],
          serverRequestId: request.id, pageId: request.params.pageId, ...fields,
        })
        server.addHook('onClose', async () => {
          if (events.length) await appendFile(new URL(file), events.map(event => JSON.stringify(event)).join('\\n') + '\\n', { mode: 0o600 })
        })
        server.addHook('onRoute', route => {
          if (route.method !== 'GET' || route.url !== targetRoute) return
          const handler = route.handler
          route.handler = async function (request, reply) {
            if (!scope(request)) return handler.call(this, request, reply)
            emit('handler-enter', request)
            try {
              return await handler.call(this, request, reply)
            } finally {
              emit('handler-settle', request)
            }
          }
        })
        server.addHook('onRequest', async request => {
          if (!scope(request)) return
          const socket = request.raw.socket
          emit('ingress', request, { loopbackSocket: socket instanceof Socket && locals.has(socket.remoteAddress) })
        })
        server.addHook('onSend', async (request, reply, payload) => {
          if (!scope(request) || typeof payload !== 'string') return payload
          const parsed = JSON.parse(payload)
          payloads.set(request, { bodySha256: createHash('sha256').update(payload).digest('hex'),
            versionId: parsed.data?.latestVersion?.id ?? null,
            valueSha256: typeof parsed.data?.latestVersion?.body === 'string'
              ? createHash('sha256').update(parsed.data.latestVersion.body).digest('hex') : null,
            errorCode: parsed.error?.code ?? null })
          return payload
        })
        server.addHook('onResponse', async (request, reply) => {
          if (!scope(request)) return
          const context = request.actorContext
          emit('response', request, { status: reply.statusCode, authenticatedWith: request.authenticatedWith ?? null,
            requestId: context?.actionContext.requestId ?? null, actorType: context?.actor.actorType ?? null,
            actorId: context?.actor.actorId ?? null, organizationId: context?.tenant.organizationId ?? null,
            teamId: context?.tenant.teamId ?? null, ...payloads.get(request) })
        })
        return server
      }
      export default fastify
    `
    return { url: 'data:text/javascript,' + encodeURIComponent(wrapper), shortCircuit: true }
  },
})
