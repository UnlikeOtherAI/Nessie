import { registerHooks } from 'node:module'

if (process.env.NESSIE_PRIVATE_MATRIX !== '1' || !process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR ||
    globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('The private matrix observer requires its isolated fixture and inherited loopback guard')
}

const wrap = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true })
const emitter = `
  import { appendFileSync } from 'node:fs'
  import { createHash } from 'node:crypto'
  import { join } from 'node:path'
  const write = (name, row) => appendFileSync(join(process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR, name),
    JSON.stringify({ observedAt: new Date().toISOString(), ...row }) + '\\n', { mode: 0o600 })
  const sha = value => createHash('sha256').update(value).digest('hex')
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
      if (process.env.NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER === '1') {
        paths.set('GET /api/knowledge-base/spaces/:spaceId/pages', 'list-space')
        paths.set('POST /api/knowledge-base/search', 'search-pages')
        paths.set('GET /api/threads/:threadId/messages', 'thread-history')
        paths.set('POST /api/triggers/:triggerId/webhook', 'webhook-signed')
      }
      if (process.env.NESSIE_CHAT_BULK_OBSERVER === '1') {
        if (process.env.NESSIE_CHAT_VARIATIONS === '1') paths.set('POST /api/voice/sessions/:sessionId/pa-send', 'voice-send')
        paths.set('POST /api/agents/:agentId/conversations', 'chat-open')
        paths.set('POST /api/threads/:threadId/messages', 'chat-send')
        paths.set('POST /api/runs/:runId/cancel', 'chat-cancel')
        paths.set('POST /api/runs/:runId/restart', 'chat-restart')
        paths.set('POST /api/approvals/:approvalId/resolve', 'chat-approval')
        paths.set('POST /mcp', 'chat-mcp')
        paths.set('POST /api/mcp', 'chat-mcp')
      }
      if (process.env.NESSIE_GOAL_OBSERVER_HTTP === '1') paths.set('POST /api/goals', 'goal-attach')
      export function fastify(...args) {
        const app = actual(...args)
        if (process.env.NESSIE_CHAT_PAIRED_OBSERVER === '1') {
          app.addHook('onRequest', async (request, reply) => {
            if (request.method !== 'POST' || !['/mcp', '/mcp/teams/:teamId'].includes(request.routeOptions.url)) return
            const attempt = request.headers['x-permissions-attempt']
            if (typeof attempt !== 'string') return
            const raw = reply.raw
            const originalWrite = raw.write
            const originalEnd = raw.end
            const chunks = []
            let length = 0
            let ending = false
            const observe = (value, encoding) => {
              const bytes = typeof value === 'string' ? Buffer.from(value, typeof encoding === 'string' ? encoding : undefined)
                : ArrayBuffer.isView(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : null
              if (!bytes) return
              length += bytes.length
              if (length <= 65536) chunks.push(bytes)
            }
            raw.write = function (...args) {
              if (!ending) observe(args[0], args[1])
              return originalWrite.apply(this, args)
            }
            raw.end = function (...args) {
              ending = true
              observe(args[0], args[1])
              return originalEnd.apply(this, args)
            }
            raw.once('finish', () => {
              const input = request.body
              if (input?.method !== 'tools/call' || input.params?.name !== 'nessie_channels_message_send') return
              const credential = request.agentCredential
              const action = request.actorContext
              const complete = length <= 65536 ? Buffer.concat(chunks).toString() : null
              let envelope = null
              let result = null
              if (complete) {
                const data = complete.split('\\n').find(line => line.startsWith('data: '))?.slice(6) ?? complete
                try {
                  envelope = JSON.parse(data)
                  if (typeof envelope.result?.content?.[0]?.text === 'string') {
                    result = JSON.parse(envelope.result.content[0].text)
                  }
                } catch { /* A response outside the expected JSON-RPC envelope remains unqualified. */ }
              }
              write('chat-paired-mcp-ingress.ndjson', { schema: 'nessie.chat-paired-mcp-ingress.v1', attempt,
                route: request.routeOptions.url, serverRequestId: request.id, requestId: action?.actionContext.requestId ?? null,
                rpcId: input.id, responseRpcId: envelope?.id ?? null, transportStatus: raw.statusCode,
                rpcAccepted: !!envelope?.result && !envelope.result.isError && !envelope.error,
                tool: input.params.name, requestedThreadId: input.params.arguments?.threadId ?? null,
                clientMessageId: input.params.arguments?.clientMessageId ?? null,
                returnedMessageId: result?.messageId ?? null, returnedThreadId: result?.threadId ?? null,
                responseSha256: complete ? sha(complete) : null,
                sponsor: action ? { kind: action.actor.actorType, userId: action.actor.actorId,
                  organizationId: action.tenant.organizationId, teamId: action.tenant.teamId } : null,
                credential: credential ? { id: credential.id, userId: credential.userId,
                  organizationId: credential.organizationId, scopes: credential.scopes,
                  allTeams: credential.allTeams, resourceTeamId: credential.resourceTeamId } : null,
              })
            })
          })
        }
        if (process.env.NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER === '1') {
          const streams = new WeakMap()
          app.addHook('onRequest', async (request, reply) => {
            if (request.method !== 'GET' ||
                request.routeOptions.url !== '/api/knowledge-base/pages/:pageId/versions/:versionId/download') return
            const raw = reply.raw
            const hash = createHash('sha256')
            let byteLength = 0
            let ending = false
            const observe = (value, encoding) => {
              const bytes = typeof value === 'string' ? Buffer.from(value, typeof encoding === 'string' ? encoding : undefined)
                : ArrayBuffer.isView(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : null
              if (!bytes) return
              byteLength += bytes.length
              hash.update(bytes)
            }
            const originalWrite = raw.write
            const originalEnd = raw.end
            raw.write = function (...args) {
              if (!ending) observe(args[0], args[1])
              return originalWrite.apply(this, args)
            }
            raw.end = function (...args) {
              ending = true
              observe(args[0], args[1])
              return originalEnd.apply(this, args)
            }
            streams.set(request, () => ({ byteLength, sha256: hash.digest('hex') }))
          })
          app.addHook('onResponse', async (request, reply) => {
            const stream = streams.get(request)
            if (!stream) return
            const context = request.actorContext
            write('bulk-http-stream.ndjson', {
              attempt: request.headers['x-permissions-attempt'] ?? null, requestId: context?.actionContext.requestId ?? null,
              userId: context?.actor.actorId ?? null, organizationId: context?.tenant.organizationId ?? null,
              teamId: context?.tenant.teamId ?? null, authenticatedWith: request.authenticatedWith ?? null,
              status: reply.statusCode, pageId: request.params.pageId, versionId: request.params.versionId, ...stream(),
            })
          })
        }
        app.addHook('onSend', async (request, reply, payload) => {
          const route = request.routeOptions.url
          const operation = paths.get(request.method + ' ' + route)
          if (!operation) return payload
          const action = request.actorContext
          const response = reply.statusCode === 202 && typeof payload === 'string' &&
            ['publish-event', 'webhook-bearer', 'webhook-signed'].includes(operation)
            ? JSON.parse(payload).data : undefined
          const bulk = process.env.NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER === '1'
          const jsonResponse = bulk && typeof payload === 'string' &&
            ['page-read', 'list-space', 'search-pages', 'thread-history', 'goal-attach'].includes(operation) ? JSON.parse(payload) : null
          const rows = Array.isArray(jsonResponse?.data) ? jsonResponse.data.map(row => ({
            id: row.page?.id ?? row.id,
            textSha256: typeof row.snippet === 'string' ? sha(row.snippet)
              : typeof row.content === 'string' ? sha(row.content) : undefined,
          })) : undefined
          write('private-matrix-http.ndjson', { route, operation, status: reply.statusCode,
            authenticatedWith: request.authenticatedWith ?? null, serverRequestId: request.id,
            requestId: action?.actionContext.requestId ?? null,
            actor: action ? {
              type: action.actor.actorType, userId: action.actor.actorId, roles: action.actor.roles,
              organizationId: action.tenant.organizationId, teamId: action.tenant.teamId,
              uoaIdentity: uoa(action.actionContext.uoaIdentity),
            } : null,
            pageId: request.params?.pageId, versionId: request.params?.versionId,
            ...(operation === 'voice-send' ? { callId: request.params.sessionId } : {}),
            ...(process.env.NESSIE_CHAT_VARIATIONS === '1' && operation === 'chat-send'
              ? { mentions: request.body?.agentMentions } : {}),
            ...(bulk ? { attempt: request.headers['x-permissions-attempt'] ?? null,
              spaceId: request.params?.spaceId ?? request.body?.spaceId, threadId: request.params?.threadId,
              querySha256: typeof request.body?.query === 'string' ? sha(request.body.query) : undefined,
              bodySha256: typeof payload === 'string' ? sha(payload) : undefined,
              returnedVersionId: jsonResponse?.data?.latestVersion?.id, rows } : {}),
            ...(operation === 'goal-attach' ? {
              sourceRunId: request.body?.sourceRunId,
              objectiveSha256: typeof request.body?.spec?.objective === 'string' ? sha(request.body.spec.objective) : undefined,
              goalOwnerId: jsonResponse?.data?.owner?.id, goalRevision: jsonResponse?.data?.revision,
            } : {}),
            triggerId: request.params?.triggerId ?? response?.triggerId,
            ...(process.env.NESSIE_CHAT_BULK_OBSERVER === '1' ? {
              agentId: request.params?.agentId, runId: request.params?.runId, approvalId: request.params?.approvalId,
              channelId: operation === 'chat-open' ? request.body?.channelId : undefined,
              rootMessageId: operation === 'chat-send' ? request.body?.rootMessageId : undefined,
            } : {}),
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
