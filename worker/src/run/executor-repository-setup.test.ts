import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { RepositorySetup } from '@nessie/schemas'
import { HostFailure, repositoryRefusal, type HostRequest } from '../repository-hooks/host.js'
import { inspect, install } from '../repository-hooks/sender.js'
import { offerRepositoryComputer, repositoryComputer } from './repository-computer.js'
import { connectRepository } from './pa-tools/repository-setup.js'

const setup: RepositorySetup = { action: 'connect', host: 'github.com', provider: 'github',
  repository: 'org/repo', pr: 5, ticketId: randomUUID() }
const origin = 'https://api.example'
const url = origin + '/api/triggers/' + randomUUID() + '/webhook'
const actor = { actor: 'owner', repositoryId: '3' }
const unrelated = { name: 'web', id: 10, active: true, events: ['push'], config: { url: 'https://example.net' } }
const read: HostRequest = async path => {
  if (path === '/user') return { login: actor.actor }
  if (path === '/repos/org/repo') return { id: 3, full_name: setup.repository }
  if (path.includes('/hooks?')) return path.endsWith('page=2') ? [] : [unrelated]
  throw new Error('Unexpected read')
}

test('missing hook rights and revoked sign-in return repair instructions without host output or writes', async () => {
  for (const [status, remedy] of [[403, /webhook read and write/], [401, /Sign in again/]] as const) {
    const sensitive = randomUUID()
    const request: HostRequest = async (path, method) => {
      assert.equal(method, undefined)
      if (path.includes('/hooks?')) throw Object.assign(new HostFailure(status), { message: sensitive })
      return read(path)
    }
    const result = await connectRepository({} as never, {} as never, setup, async () => {
      try { await inspect(request, setup) } catch (error) { return repositoryRefusal(error) }
      throw new Error('Expected a refusal')
    }, origin, async () => { throw new Error('Inspection must fail before reserving a trigger') })
    assert.ok(!result.includes(sensitive))
    assert.match(result, remedy)
  }
})

test('refused hook creation never patches a neighbour or exposes the rejected body', async () => {
  const sensitive = randomUUID()
  const writes: string[] = []
  const request: HostRequest = async (path, method, body) => {
    if (!method) return read(path)
    writes.push(method + ' ' + path)
    throw Object.assign(new HostFailure(403), { message: JSON.stringify(body) })
  }
  const result = await install(request, setup, actor, url, sensitive).catch(repositoryRefusal)
  assert.ok(!JSON.stringify(result).includes(sensitive))
  assert.deepEqual(result, { kind: 'refused', reason: 'rights' })
  assert.deepEqual(writes, ['POST /repos/org/repo/hooks'])
  writes.length = 0
  assert.deepEqual(await install(request, { ...setup, action: 'repair' },
    { ...actor, hookId: String(unrelated.id) }, url, sensitive).catch(repositoryRefusal),
  { kind: 'refused', reason: 'conflict' })
  assert.deepEqual(writes, [])
})

test('only the owner can use the reviewed app and malformed or offline responses stay private', async () => {
  const id = randomUUID()
  const bad = randomUUID()
  const target = { bindingId: id, operationKey: 'mcp.call', sessionId: null, sessionProfile: null, codingSessionsServer: null }
  const dispatch = async () => ({ kind: 'result' as const, result: { output: bad, inputSummary: '', success: false } })
  const finish = async () => {}
  assert.equal(offerRepositoryComputer([{ id, operationKey: 'mcp.call', executorId: id,
    executor: { pairingOwnerUserId: randomUUID() }, capabilityRevision: { descriptor: {} } }],
  randomUUID(), () => ['nessie-repository'], dispatch, finish), undefined)
  const computer = repositoryComputer(target, id, dispatch, finish)
  const result = await connectRepository({} as never, {} as never, setup, computer, origin, async () => {})
  assert.ok(!result.includes(bad))
  assert.match(result, /Computer owner to reconnect/)
  assert.deepEqual(await computer({ setup: { ...setup, executorId: randomUUID() } }), { kind: 'refused', reason: 'offline' })
})
