import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context.js'
import { finishCreation, pendingCreation, recoverCreation, retainCreation, runCreationOnce,
  type PendingCreation } from '../src/facades/team/creation-recovery.js'

test('creation retains exact input for reload, isolates accounts, and never overwrites another intent', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return values.size }, key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } })
  const person = { apiOrigin: 'https://api.example.test', userId: 'person', organizationId: 'org', teamId: 'team' }
  try {
    activateTeamContent(person)
    const context = readTeamContentContext()
    const request: PendingCreation = { version: 1, path: '/api/teams/organizations', createdAt: 1,
      input: { idempotencyKey: 'a-durable-original-key', name: 'My organisation', region: 'EUROPE' } }
    retainCreation(context, request)
    retainCreation(context, request)
    assert.equal(values.size, 1)
    assert.deepEqual(pendingCreation(context), request)
    assert.throws(() => retainCreation(context, { ...request, input: { ...request.input, name: 'Different' } }))
    activateTeamContent({ ...person, userId: 'other-person' })
    assert.equal(pendingCreation(readTeamContentContext()), null)
    retireTeamContent()
    activateTeamContent(person)
    const resumed = readTeamContentContext()
    assert.deepEqual(pendingCreation(resumed), request, 'a reload can recover the same intent, with no stored bearer')
    retainCreation(resumed, { ...request, createdAt: 2, input: { ...request.input, idempotencyKey: 'another-intent-key' } })
    finishCreation(resumed, request.input.idempotencyKey)
    assert.equal(pendingCreation(resumed)?.input.idempotencyKey, 'another-intent-key')
    assert.doesNotMatch(JSON.stringify([...values]), /bearer|token|authorization/i)
  } finally {
    retireTeamContent()
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('lost responses and outages retry with bounded pacing; authority changes stop the original request', async () => {
  activateTeamContent({ apiOrigin: 'https://api.example.test', userId: 'person', organizationId: 'org', teamId: 'team' })
  const context = readTeamContentContext()
  const delays: number[] = []
  let attempts = 0
  try {
    const result = await recoverCreation(context, async () => {
      attempts += 1
      if (attempts === 1) throw new TypeError('response interrupted')
      if (attempts === 2) throw new ApiClientError('temporary outage', 'UOA_DIRECTORY_UNAVAILABLE', 502)
      return { externalOrgId: 'one-organisation', externalTeamId: 'one-team' }
    }, async delay => { delays.push(delay) })
    assert.equal(result.externalOrgId, 'one-organisation')
    assert.equal(attempts, 3)
    assert.deepEqual(delays, [1000, 2000])
    const refused = new ApiClientError('original sign-in changed', 'CREATION_REGISTRATION_CHANGED', 409)
    await assert.rejects(recoverCreation(context, async () => { throw refused }), error => error === refused)
    let afterSwitch = 0
    await assert.rejects(recoverCreation(context, async () => {
      afterSwitch += 1
      throw new TypeError('lost response')
    }, async () => { retireTeamContent() }), { name: 'AbortError' })
    assert.equal(afterSwitch, 1)
  } finally { retireTeamContent() }
})

test('two mounted doorways share the whole creation and team-switch operation', async () => {
  activateTeamContent({ apiOrigin: 'https://api.example.test', userId: 'person', organizationId: 'org', teamId: 'team' })
  const context = readTeamContentContext()
  let finish!: () => void
  const barrier = new Promise<void>(resolve => { finish = resolve })
  let calls = 0
  const operation = async () => { calls += 1; await barrier; return 'created-and-switched' }
  try {
    const a = runCreationOnce(context, 'one-key', operation)
    const b = runCreationOnce(context, 'one-key', operation)
    assert.equal(calls, 1)
    finish()
    assert.deepEqual(await Promise.all([a, b]), ['created-and-switched', 'created-and-switched'])
  } finally { retireTeamContent() }
})
