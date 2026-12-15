import { registerHooks } from 'node:module'

if (process.env.NESSIE_TRIGGER_RESOURCE_ATTACHMENT !== '1' || !process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE ||
    globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('The attachment HTTP observer requires an isolated fixture and loopback-only guard')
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
        app.addHook('onSend', async (request, reply, payload) => {
          const route = request.routeOptions.url
          const publish = request.method === 'POST' && route === '/api/events'
          const download = request.method === 'GET' &&
            route === '/api/knowledge-base/pages/:pageId/versions/:versionId/download'
          const manual = process.env.NESSIE_TRIGGER_RESOURCE_MANUAL === '1' &&
            request.method === 'POST' && route === '/api/triggers/:triggerId/fire'
          if (!publish && !download && !manual) return payload
          const context = request.actorContext
          const identity = context?.actionContext.uoaIdentity
          const actor = context ? {
            type: context.actor.actorType, userId: context.actor.actorId, roles: context.actor.roles,
            organizationId: context.tenant.organizationId, teamId: context.tenant.teamId,
            uoaIdentity: identity ? {
              subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
            } : null,
          } : null
          appendFileSync(join(process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE, 'attachment-http-actor.ndjson'), JSON.stringify({
            observedAt: new Date().toISOString(), route, operation: publish ? 'publish-event' : manual ? 'manual-fire' : 'download-version',
            status: reply.statusCode, authenticatedWith: request.authenticatedWith ?? null,
            serverRequestId: request.id, requestId: context?.actionContext.requestId ?? null, actor,
            pageId: download ? request.params.pageId : null, versionId: download ? request.params.versionId : null,
            triggerId: manual ? request.params.triggerId : undefined,
            eventType: publish ? request.body?.eventType : undefined,
            dedupeKey: publish || manual ? request.body?.dedupeKey : undefined,
            accepted: publish && typeof payload === 'string' ? JSON.parse(payload).data?.accepted : undefined,
          }) + '\\n', { mode: 0o600 })
          return payload
        })
        return app
      }
      export default fastify
    `
    return { url: 'data:text/javascript,' + encodeURIComponent(wrapper), shortCircuit: true }
  },
})
