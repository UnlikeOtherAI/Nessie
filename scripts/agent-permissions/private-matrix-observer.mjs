import { registerHooks } from 'node:module'

if (process.env.NESSIE_PRIVATE_MATRIX !== '1' || !process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR ||
    globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('The private matrix observer requires its isolated fixture and inherited loopback guard')
}

const wrap = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true })
const emitter = `
  import { appendFileSync } from 'node:fs'
  import { join } from 'node:path'
  const write = (name, row) => appendFileSync(join(process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR, name),
    JSON.stringify({ observedAt: new Date().toISOString(), ...row }) + '\\n', { mode: 0o600 })
  const uoa = identity => identity ? {
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
  } : null
`

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== 'fastify' && !specifier.endsWith('/open-event-publisher.js')) {
      return nextResolve(specifier, context)
    }
    const resolution = nextResolve(specifier, context)
    const actual = JSON.stringify(resolution.url)
    if (specifier !== 'fastify') {
      if (!resolution.url.endsWith('/worker/src/control/open-event-publisher.ts')) return resolution
      return wrap(emitter + `
        import { prepareOpenEventPublisher as original } from ${actual}
        export * from ${actual}
        export async function prepareOpenEventPublisher(origin, admission, queueJobId) {
          const prepared = await original(origin, admission, queueJobId)
          return { ...prepared, canCommit: async tx => {
            const allowed = await prepared.canCommit(tx)
            write('event-publisher-dispatch.ndjson', {
              queueJobId: queueJobId ?? origin?.queueJobId ?? null,
              userId: origin?.userId, organizationId: origin?.organizationId, teamId: origin?.teamId,
              uoaIdentity: uoa(origin?.uoaIdentity), decision: allowed ? 'allow' : 'deny',
            })
            return allowed
          } }
        }
      `)
    }
    return wrap(emitter + `
      import actual from ${actual}
      const paths = new Map([
        ['GET /api/knowledge-base/pages/:pageId', 'page-read'],
        ['GET /api/knowledge-base/pages/:pageId/versions/:versionId/download', 'download-version'],
        ['POST /api/triggers/:triggerId/fire', 'manual-fire'],
        ['POST /api/triggers/webhook', 'webhook-bearer'],
        ['POST /api/events', 'publish-event'],
      ])
      export function fastify(...args) {
        const app = actual(...args)
        app.addHook('onSend', async (request, reply, payload) => {
          const route = request.routeOptions.url
          const operation = paths.get(request.method + ' ' + route)
          if (!operation) return payload
          const action = request.actorContext
          const response = reply.statusCode === 202 && typeof payload === 'string' &&
            (operation === 'publish-event' || operation === 'webhook-bearer')
            ? JSON.parse(payload).data : undefined
          write('private-matrix-http.ndjson', { route, operation, status: reply.statusCode,
            authenticatedWith: request.authenticatedWith ?? null, serverRequestId: request.id,
            requestId: action?.actionContext.requestId ?? null,
            actor: action ? {
              type: action.actor.actorType, userId: action.actor.actorId, roles: action.actor.roles,
              organizationId: action.tenant.organizationId, teamId: action.tenant.teamId,
              uoaIdentity: uoa(action.actionContext.uoaIdentity),
            } : null,
            pageId: request.params?.pageId, versionId: request.params?.versionId,
            triggerId: request.params?.triggerId ?? response?.triggerId,
            eventType: operation === 'publish-event' ? request.body?.eventType : undefined,
            dedupeKey: operation === 'webhook-bearer' ? response?.dedupeKey : request.body?.dedupeKey,
            accepted: response?.accepted,
          })
          return payload
        })
        return app
      }
      export default fastify
    `)
  },
})
