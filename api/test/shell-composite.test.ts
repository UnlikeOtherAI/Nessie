import assert from 'node:assert/strict'
import test from 'node:test'
import type { FastifyRequest } from 'fastify'
import { ApiReadRefusal } from '../src/lib/api.js'
import { readShellComposite } from '../src/routes/shell-composite.js'
import { shellReadContext, type ShellRead } from '../src/routes/shell-operation.js'

const fixture = () => {
  let faults = 0
  const request = { url: '/api/shell/directory', method: 'GET', id: 'synthetic-composite',
    query: { limit: 99 }, routeOptions: { url: '/api/shell/directory' },
    log: { error: () => { faults += 1 } } } as unknown as FastifyRequest
  return { request, faults: () => faults }
}

test('a refused directory member preserves every unrelated DTO, including null', async () => {
  const { request, faults } = fixture()
  const answer = await readShellComposite(request, {
    people: async () => { throw new ApiReadRefusal({ status: 403, code: 'UOA_SESSION_REQUIRED', message: 'Sign in again' }) },
    channels: async () => [{ id: 'selected-team-channel' }], personalAssistant: async () => null,
  }, { people: '/api/users' })
  assert.deepEqual(answer, { channels: [{ id: 'selected-team-channel' }], personalAssistant: null,
    refusals: { people: { status: 403, code: 'UOA_SESSION_REQUIRED', message: 'Sign in again' } } })
  assert.equal(faults(), 0)
})

test('an unknown member error takes the normal server fault path once and preserves other badges', async () => {
  const { request, faults } = fixture()
  const answer = await readShellComposite(request, {
    presence: async () => { throw new Error('Private diagnostic must not reach the DTO') },
    news: async () => ({ unreadCount: 7 }),
  }, { presence: '/api/presence' })
  assert.deepEqual(answer, { news: { unreadCount: 7 }, refusals: { presence: {
    status: 500, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred',
  } } })
  assert.equal(faults(), 1)
})

test('an operation receives explicit input and the admitted actor, never composite query or reply', async () => {
  const { request } = fixture()
  const actor = { actor: { actorId: 'viewer', actorType: 'user' }, tenant: {}, actionContext: {} } as Parameters<typeof shellReadContext>[0]
  const read = shellReadContext(actor, request, { limit: 7 })
  const operation: ShellRead = async context => {
    assert.equal(context.actor, actor)
    assert.deepEqual(context.input, { limit: 7 })
    assert.equal('reply' in context, false)
    assert.equal('query' in context, false)
    return { items: [] }
  }
  assert.deepEqual(await readShellComposite(request, { activity: () => operation(read) }, {}),
    { activity: { items: [] }, refusals: {} })
})
