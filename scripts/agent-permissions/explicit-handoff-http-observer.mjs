import { registerHooks } from 'node:module'

if (!process.env.NESSIE_EXPLICIT_OBSERVER_DIR ||
    globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('The explicit handoff observer requires a private output directory and the loopback-only guard')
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
          const design = request.method === 'POST' && route === '/api/designer/continue-in-chat'
          const mailbox = request.method === 'POST' && route === '/api/mailbox'
          const page = request.method === 'GET' && route === '/api/knowledge-base/pages/:pageId'
          if (!design && !mailbox && !page) return
          const context = request.actorContext
          const identity = context?.actionContext.uoaIdentity
          const designOccurrences = design && Array.isArray(request.body?.messages)
            ? request.body.messages.filter(message => typeof message?.content === 'string').flatMap(message =>
              Array.from(message.content.matchAll(/Synthetic occurrence ([a-f0-9-]{36})/g), match => match[1]))
            : []
          appendFileSync(join(process.env.NESSIE_EXPLICIT_OBSERVER_DIR, 'http-actor.ndjson'), JSON.stringify({
            observedAt: new Date().toISOString(),
            route,
            method: request.method,
            status: reply.statusCode,
            authenticatedWith: request.authenticatedWith ?? null,
            serverRequestId: request.id,
            requestId: context?.actionContext.requestId ?? null,
            actor: context ? {
              type: context.actor.actorType,
              id: context.actor.actorId,
              roles: context.actor.roles,
              organizationId: context.tenant.organizationId,
              teamId: context.tenant.teamId,
              effectiveUserId: context.actionContext.effectiveUserId ?? null,
              uoaSubject: identity?.subject ?? null,
            } : null,
            pageId: page ? request.params.pageId : null,
            versionId: page ? request.query?.versionId ?? null : null,
            threadId: mailbox ? request.body?.threadId ?? null : null,
            designOccurrences,
            correlationId: mailbox ? request.body?.correlationId ?? null : null,
          }) + '\\n', { mode: 0o600 })
        })
        return app
      }
      export default fastify
    `
    return { url: 'data:text/javascript,' + encodeURIComponent(wrapper), shortCircuit: true }
  },
})
