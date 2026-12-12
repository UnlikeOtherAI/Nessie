import { registerHooks } from 'node:module'

if (!process.env.NESSIE_EXPLICIT_OBSERVER_DIR ||
    globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('The explicit page observer requires a private output directory and the loopback-only guard')
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== 'fastify') return nextResolve(specifier, context)
    const actual = nextResolve(specifier, context).url
    const wrapper = `
      import { appendFileSync } from 'node:fs'
      import { join } from 'node:path'
      import actual from ${JSON.stringify(actual)}
      const routes = new Map([
        ['GET /api/knowledge-base/pages/:pageId', 'page-read'],
        ['POST /api/agents/:agentId/todos/:todoId/run', 'todo-run-now'],
        ['POST /api/integrations/products/:productSlug/project-handoff', 'buildme-handoff'],
        ['POST /api/projects/:projectId/boards/:boardId/project-manager', 'board-project-manager'],
      ])
      export function fastify(...args) {
        const app = actual(...args)
        app.addHook('onSend', async (request, reply, payload) => {
          const route = request.routeOptions.url
          const operation = routes.get(request.method + ' ' + route)
          if (!operation || (operation === 'buildme-handoff' && request.params.productSlug !== 'buildme')) return payload
          const context = request.actorContext
          const identity = context?.actionContext.uoaIdentity
          const accepted = operation === 'buildme-handoff' && reply.statusCode >= 200 && reply.statusCode < 300
            && typeof payload === 'string' ? JSON.parse(payload).data : null
          appendFileSync(join(process.env.NESSIE_EXPLICIT_OBSERVER_DIR, 'http-actor.ndjson'), JSON.stringify({
            observedAt: new Date().toISOString(), route, operation, method: request.method, status: reply.statusCode,
            authenticatedWith: request.authenticatedWith ?? null, serverRequestId: request.id,
            requestId: context?.actionContext.requestId ?? null,
            actor: context ? { type: context.actor.actorType, id: context.actor.actorId, roles: context.actor.roles,
              organizationId: context.tenant.organizationId, teamId: context.tenant.teamId,
              uoaSubject: identity?.subject ?? null } : null,
            pageId: request.params?.pageId, todoId: request.params?.todoId, agentId: request.params?.agentId,
            boardId: request.params?.boardId, projectId: request.params?.projectId, productSlug: request.params?.productSlug,
            channelId: operation === 'todo-run-now' ? request.body?.channelId : undefined,
            acceptedMessageId: accepted?.message?.id, acceptedThreadId: accepted?.threadId,
            acceptedChannelId: accepted?.channelId,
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
