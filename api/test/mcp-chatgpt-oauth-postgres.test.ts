import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '@nessie/config'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { RateLimiter } from '../src/services/rate-limit.js'
import { ISSUER, REDIRECT, actorIn, buildApp, cleanup, form, post, seed, startSignIn } from './mcp-oauth-teams-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ChatGPT OAuth confines code exchange, refresh and standing-team calls to the approved resource', async t => {
  const prisma = new PrismaClient()
  const member = await seed(prisma, 2)
  const clients: string[] = []
  t.after(async () => { await cleanup(prisma, member, clients); await prisma.$disconnect() })
  const auth = await buildApp(prisma, { actor: actorIn(member, 0) })
  t.after(() => auth.close())
  const api = Fastify()
  const config = loadConfig({
    argv: [], env: { NESSIE_MODE: 'selfHosted', NESSIE_API_PUBLIC_URL: ISSUER, NESSIE_STORAGE_PROVIDER: 's3' },
  })
  registerGlobalAuthHook(api, {
    config, prisma, rateLimiter: new RateLimiter(prisma),
    authenticateRequest: async (_request, reply) => { reply?.code(401).send(); return null },
  })
  const target = member.teams[1]!
  const admitted: string[] = []
  const checkProject: RouteDeps['isProjectAccessibleToActor'] = async (actor, projectId) => {
    admitted.push(actor.tenant.teamId!)
    return actor.tenant.teamId === target.teamId && projectId === target.projectId
  }
  registerMcpEndpointRoutes(api, { prisma, config, isProjectAccessibleToActor: checkProject } as RouteDeps)
  const origin = await api.listen({ host: '127.0.0.1', port: 0 })
  t.after(() => api.close())

  const chatPath = '/mcp/chatgpt'
  const teamPath = '/mcp/teams/' + target.teamId
  const challenge = await api.inject({ method: 'GET', url: chatPath })
  assert.equal(challenge.statusCode, 401)
  assert.equal(challenge.headers['www-authenticate'], `Bearer resource_metadata="${ISSUER}/.well-known/oauth-protected-resource/mcp/chatgpt"`)

  for (const path of [chatPath, '/mcp']) {
    const { clientId, requestId, verifier } = await startSignIn(auth, ISSUER + path)
    clients.push(clientId)
    const approved = await post(auth, '/decide', { approve: true, requestId, allTeams: true, scopes: ['boards_read'] })
    assert.equal(approved.status, 200)
    const code = new URL(approved.body.data.redirectTo).searchParams.get('code')!
    const exchange = (fields: Record<string, string>) => auth.inject({ method: 'POST', url: '/mcp/oauth/token',
      ...form({ client_id: clientId, ...fields }) })
    const grant = { code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: REDIRECT }
    const other = path === chatPath ? '/mcp' : chatPath
    assert.equal((await exchange({ ...grant, resource: ISSUER + other })).json().error, 'invalid_target')
    const issued = await exchange(grant)
    assert.equal(issued.statusCode, 200)
    const refresh = { grant_type: 'refresh_token', refresh_token: issued.json().refresh_token }
    assert.equal((await exchange({ ...refresh, resource: ISSUER + other })).json().error, 'invalid_target')
    const rotated = await exchange(refresh)
    assert.equal(rotated.statusCode, 200)
    assert.equal((await exchange({ ...refresh, resource: ISSUER + other })).json().error, 'invalid_grant')
    const headers = { authorization: 'Bearer ' + rotated.json().access_token }
    for (const url of [chatPath, '/mcp', teamPath]) {
      const response = await api.inject({ method: 'GET', url, headers })
      assert.equal(response.statusCode, (path === chatPath) === (url === chatPath) ? 405 : 403, url)
    }
    if (path !== chatPath) continue
    const response = await fetch(origin + path, {
      method: 'POST', headers: { ...headers, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name: 'nessie_board_list',
        arguments: { teamId: target.teamId, projectId: target.projectId } } }),
    })
    assert.equal(response.status, 200)
    const event = (await response.text()).split('\n').find(line => line.startsWith('data: '))
    assert.ok(event)
    const result = JSON.parse(event.slice(6)).result
    assert.ok(Array.isArray(JSON.parse(result.content[0].text).boards), JSON.stringify(result))
    assert.deepEqual(admitted, [target.teamId])
  }
})
