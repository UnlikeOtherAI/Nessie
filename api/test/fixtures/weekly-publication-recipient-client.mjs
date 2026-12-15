import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { registerMcpEndpointRoutes } from '../../src/routes/mcp-endpoint.js'
import { mintAgentAccessCredential } from '../../src/services/mcp-agent/agent-credential.js'
import { issueRefreshToken } from '../../src/services/refresh-token-issuance.js'

const hash = body => createHash('sha256').update(body).digest('hex')

export function installWeeklyRecipientClient(t, { app, server, f, sessionOnly = false, enrolledSessions = false }) {
  assert.equal(server.config.mode, 'local')
  const requests = new Map()
  const proofs = new Map()
  const sessions = new Map()
  let recordedAttempts
  let inFlight = 0
  app.addHook('onRequest', async (req, reply) => {
    const attempt = req.headers['x-permissions-attempt']
    if (!attempt) return
    inFlight += 1
    const wire = { requestId: req.id, receivedAt: performance.now(), concurrentAtIngress: inFlight }
    requests.set(attempt, wire)
    reply.raw.once('close', () => { inFlight -= 1 })
    reply.raw.once('finish', () => { wire.finishedAt = performance.now() })
  })
  registerGlobalAuthHook(app, server)
  app.addHook('preHandler', async req => {
    const attempt = req.headers['x-permissions-attempt']
    if (!attempt || !req.actorContext) return
    const { tenant, actor, actionContext } = req.actorContext
    const credential = req.agentCredential
    const quote = req.body?.method === 'tools/call' ? req.body.params?.arguments : req.body
    const recordedQuote = recordedAttempts?.has(attempt) && typeof quote?.content === 'string' &&
      typeof quote.rootMessageId === 'string' ? { quoteRootId: quote.rootMessageId, quoteDigest: hash(quote.content) } : {}
    assert.ok(!proofs.has(attempt))
    proofs.set(attempt, { requestId: req.id, actionRequestId: actionContext.requestId,
      ...recordedQuote,
      authenticatedWith: req.authenticatedWith, actorId: actor.actorId,
      organizationId: tenant.organizationId, teamId: tenant.teamId,
      ...(enrolledSessions || actor.actorId === f.scheduleManager ? { roles: actor.roles } : {}),
      ...(credential ? { credentialId: credential.id, scopes: credential.scopes } : {}) })
  })
  if (!sessionOnly) registerMcpEndpointRoutes(app, server)
  let address
  let native
  const mint = scopes => mintAgentAccessCredential(server.prisma, { ...f.selected,
    label: 'Synthetic weekly publication client', userId: f.cy, resourceTeamId: f.selected.teamId, scopes })
  const session = async userId => {
    if (!sessions.has(userId)) {
      const input = { ...f.selected, userId, providerId: 'local', providerType: 'local-bootstrap' }
      const issued = enrolledSessions || userId === f.scheduleManager
        ? await server.buildLocalSession(userId, [], { providerId: input.providerId, providerType: input.providerType })
        : await server.buildSessionForUser({ ...input, roles: ['member'] })
      await issueRefreshToken(server.prisma, { ...input, sessionId: issued.sessionId, ttlSeconds: 3600 })
      sessions.set(userId, issued)
    }
    return sessions.get(userId)
  }
  const send = async (method, path, payload, { token, attempt, userId, expectUnauthorized = false }) => {
    const response = await fetch(new URL(path, address), { method,
      headers: { authorization: 'Bearer ' + token, 'x-permissions-attempt': attempt,
        accept: 'application/json, text/event-stream',
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    })
    const bytes = Buffer.from(await response.arrayBuffer())
    const body = bytes.toString('utf8')
    if (recordedAttempts?.has(attempt)) {
      await writeFile(join(process.env.NESSIE_WEEKLY_WIRE_DIR, attempt + '.response'), bytes, { flag: 'wx', mode: 0o600 })
    }
    const auth = proofs.get(attempt)
    const wire = requests.get(attempt)
    proofs.delete(attempt)
    requests.delete(attempt)
    assert.ok(wire?.requestId && wire.finishedAt)
    const receipt = { attempt, method, path, ...wire, status: response.status, responseSha256: hash(bytes) }
    if (expectUnauthorized) {
      assert.equal(response.status, 401, body)
      assert.equal(auth, undefined)
      return { body, receipt }
    }
    assert.ok(auth, 'No authenticated request observation for ' + attempt + ' (HTTP ' + response.status + ') ' + body)
    assert.equal(auth.actorId, userId)
    assert.equal(auth.teamId, f.selected.teamId)
    assert.equal(auth.organizationId, f.selected.organizationId)
    return { body, receipt: { ...receipt, ...auth } }
  }
  return {
    retainResponses: attempts => {
      if (!process.env.NESSIE_WEEKLY_WIRE_DIR) return
      assert.ok(!recordedAttempts && attempts.every(id => /^[a-f0-9-]{36}$/.test(id)))
      recordedAttempts = new Set(attempts)
      assert.equal(recordedAttempts.size, attempts.length)
    },
    start: async () => {
      address = await app.listen({ host: '127.0.0.1', port: 0 })
      if (sessionOnly) return { address }
      native = await mint(['channels_read', 'channels_write'])
      const connection = { address, credentialId: native.credential.id }
      t.diagnostic(JSON.stringify({ phase: 'weekly-recipient-configured', ...connection, userId: f.cy, ...f.selected }))
      return connection
    },
    mint,
    sessionId: async userId => (await session(userId)).sessionId,
    signOut: async (userId, protectedPath) => {
      const { token } = await session(userId)
      const response = await fetch(new URL('/api/auth/session', address), { method: 'DELETE',
        headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15_000) })
      assert.equal(response.status, 204)
      const denied = await send('GET', protectedPath, undefined, {
        token, userId, attempt: randomUUID(), expectUnauthorized: true,
      })
      sessions.delete(userId)
      return { status: response.status, denied: denied.receipt }
    },
    request: async (method, path, payload, { userId = f.cy, attempt = randomUUID() } = {}) => {
      const { token } = await session(userId)
      const reply = await send(method, path, payload, { token, attempt, userId })
      assert.equal(reply.receipt.authenticatedWith, 'session')
      return { data: reply.body ? JSON.parse(reply.body) : undefined, receipt: reply.receipt }
    },
    call: async (tool, args, { token = native.token, attempt = randomUUID(), expectUnauthorized = false } = {}) => {
      const rpc = { jsonrpc: '2.0', id: attempt, method: 'tools/call', params: { name: tool, arguments: args } }
      const reply = await send('POST', '/mcp/teams/' + f.selected.teamId, rpc, {
        token, attempt, userId: f.cy, expectUnauthorized,
      })
      if (expectUnauthorized) return { data: JSON.parse(reply.body), receipt: { ...reply.receipt, tool } }
      assert.ok(reply.receipt.credentialId)
      assert.equal(reply.receipt.status, 200, reply.body)
      const line = reply.body.split(/\r?\n/).find(entry => entry.startsWith('data: '))
      const result = JSON.parse(line ? line.slice(6) : reply.body)
      assert.equal(result.id, rpc.id)
      assert.ok(result.result, reply.body)
      return { data: result.result.structuredContent ?? JSON.parse(result.result.content[0].text),
        receipt: { ...reply.receipt, rpcId: result.id, tool, isError: result.result.isError ?? false } }
    },
  }
}
