import { registerHooks } from 'node:module'

if (process.env.NESSIE_TRIGGER_RESOURCE_MANUAL !== '1' || !process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE ||
    globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('The manual HTTP observer requires an isolated fixture and loopback-only guard')
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== 'fastify') return nextResolve(specifier, context)
    const actual = nextResolve(specifier, context).url
    const wrapper = `
      import { appendFileSync } from 'node:fs'
      import { join } from 'node:path'
      import actual from ${JSON.stringify(actual)}
      export function fastify(...args) {
        const app = actual(...args)
        app.addHook('onResponse', async (request, reply) => {
          const route = request.routeOptions.url
          const fire = request.method === 'POST' && route === '/api/triggers/:triggerId/fire'
          if (!fire && !(request.method === 'GET' && route === '/api/knowledge-base/pages/:pageId')) return
          const context = request.actorContext
          const identity = context?.actionContext.uoaIdentity
          const actor = context ? {
            type: context.actor.actorType,
            userId: context.actor.actorId,
            organizationId: context.tenant.organizationId,
            teamId: context.tenant.teamId,
            uoaSubject: identity?.subject ?? null,
          } : null
          appendFileSync(join(process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE, 'manual-http-actor.ndjson'), JSON.stringify({
            observedAt: new Date().toISOString(),
            operation: fire ? 'manual-fire' : 'page-read',
            status: reply.statusCode,
            authenticatedWith: request.authenticatedWith ?? null,
            serverRequestId: request.id,
            requestId: context?.actionContext.requestId ?? null,
            triggerId: fire ? request.params.triggerId : null,
            pageId: fire ? null : request.params.pageId,
            dedupeKey: fire ? request.body?.dedupeKey ?? null : null,
            actor,
          }) + '\\n', { mode: 0o600 })
        })
        return app
      }
      export default fastify
    `
    return { url: 'data:text/javascript,' + encodeURIComponent(wrapper), shortCircuit: true }
  },
})
