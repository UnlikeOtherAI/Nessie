import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../src/routes/types.js'
import { registerT3FiniteReadRoutes } from '../src/routes/t3-finite-reads.js'

const id = '11111111-1111-4111-8111-111111111111'
const url = `/api/v1/executors/${id}/t3/finite-reads`
const payload = { environmentId: 'prostředí/原文', method: 'orchestration.getThreadTitles',
  input: { threadIds: ['mcp:český/2', 'vlákno/原文'] } }

// Synthetic ingress is used for negative HTTP boundary tests only. There is no
// injected gateway, successful grant callback, source or positive runtime claim.
function fixture(actor: AuthorizedActionContext | null) {
  const app = Fastify({ logger: false })
  registerT3FiniteReadRoutes(app, {
    config: { mode: 'local', api: { publicUrl: 'https://nessie.test' } } as RouteDeps['config'],
    requireActorContext: (_request, reply) => {
      if (!actor) reply.code(401).send({ error: 'authentication_required' })
      return actor
    },
    requireUserActor: (current, reply) => {
      if (current.actor.actorType !== 'user') { reply.code(403).send({ error: 'user_required' }); return false }
      return true
    },
  } as Pick<RouteDeps, 'requireActorContext' | 'requireUserActor' | 'config'> as RouteDeps)
  return app
}
const human = { actor: { actorType: 'user', actorId: id }, tenant: { organizationId: id, teamId: id },
  actionContext: {} } as AuthorizedActionContext

test('finite read HTTP doorway requires existing user ingress and a selected team', async t => {
  for (const [actor, status] of [[null, 401],
    [{ ...human, actor: { actorType: 'agent', actorId: id } }, 403],
    [{ ...human, tenant: { ...human.tenant, teamId: null } }, 403]] as const) {
    const app = fixture(actor as AuthorizedActionContext | null)
    t.after(() => app.close())
    const response = await app.inject({ method: 'POST', url, payload })
    assert.equal(response.statusCode, status, response.body)
    assert.match(response.headers['cache-control'] ?? '', /no-store/u)
  }
})

test('actual route refuses command, stream and client authority input before any broker services', async t => {
  const app = fixture(human)
  t.after(() => app.close())
  for (const body of [{ ...payload, method: 'orchestration.dispatchCommand' },
    { ...payload, method: 'orchestration.subscribeThread' }, { ...payload, method: 'vcs.listRefs' },
    { ...payload, actor: human }, { ...payload, token: 'not-an-authority' },
    { ...payload, connectionEpoch: '1' }, { ...payload, commandId: 'forbidden' }]) {
    const response = await app.inject({ method: 'POST', url, payload: body })
    assert.equal(response.statusCode, 400, response.body)
  }
  assert.equal((await app.inject({ method: 'POST', url: `${url}?scope=all`, payload })).statusCode, 400)
  assert.equal((await app.inject({ method: 'POST', url, payload: { ...payload,
    input: { threadIds: [42], secret: 'must-not-echo' } } })).statusCode, 400)
  const invalid = await app.inject({ method: 'POST', url, payload: { ...payload, input: 'must-not-echo' } })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.body.includes('must-not-echo'), false)
  assert.equal((await app.inject({ method: 'POST', url,
    payload: { ...payload, input: 'x'.repeat(131_072) } })).statusCode, 413)
})

test('UI endpoint reaches the actual producer and refuses delegated actor context without inventing a grant', async t => {
  const app = fixture({ ...human, actionContext: { agentCredentialId: id } } as AuthorizedActionContext)
  t.after(() => app.close())
  const response = await app.inject({ method: 'POST', url, payload })
  assert.equal(response.statusCode, 200)
  const result = response.json<{ data: { isError: boolean; content: { text: string }[] } }>().data
  assert.equal(result.isError, true)
  assert.equal(JSON.parse(result.content[0]!.text).error, 'CODING_SESSION_READ_UNAVAILABLE')
})
