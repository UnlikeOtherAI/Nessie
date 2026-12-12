import assert from 'node:assert/strict'
import test from 'node:test'
import { createAdmissionRecovery } from '@nessie/client-core'
import { createApiClient } from '../src/lib/api-client'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'

const identity = { apiOrigin: 'https://api.test', userId: 'person', organizationId: 'org', teamId: 'B' }

for (const changeTeam of [true, false]) {
  test(`a refused POST ${changeTeam ? 'never replays across B to A' : 'retries after same-context token renewal'}`, async () => {
    const originalFetch = globalThis.fetch
    let requests = 0
    let token = 'B-token'
    let renewals = 0
    activateTeamContent(identity)
    const context = readTeamContentContext()
    const bodies: unknown[] = []
    globalThis.fetch = async (_url, init) => {
      requests += 1
      bodies.push(JSON.parse(String(init?.body)))
      return requests === 1
        ? Response.json({ error: { code: 'UOA_SELECTED_TEAM_REQUIRED', message: 'Renew selected team' } }, { status: 403 })
        : Response.json({ data: { id: 'created' } })
    }
    try {
      const admission = createAdmissionRecovery({
        current: () => ({ renewable: true, token }),
        refuse: () => { throw new Error('the source credential is still valid') },
        renew: async () => {
          renewals += 1
          if (changeTeam) {
            retireTeamContent()
            activateTeamContent({ ...identity, teamId: 'A' })
          }
          token = changeTeam ? 'A-token' : 'B-renewed'
          return token
        },
      })
      const pending = createApiClient('B-token', undefined, admission).post('/api/v1/tasks', { title: 'Product write' })
      if (changeTeam) {
        await assert.rejects(pending, { name: 'AbortError' })
        assert.equal(context.signal.aborted, true)
        assert.equal(requests, 1, 'the team-less POST body is never sent with the new A token')
      } else {
        assert.deepEqual(await pending, { id: 'created' })
        assert.equal(requests, 2)
        assert.deepEqual(bodies[0], bodies[1])
      }
      assert.equal(renewals, 1)
    } finally {
      globalThis.fetch = originalFetch
      retireTeamContent()
    }
  })
}


test('startup retirement removes only the current credential scope read snapshot', async () => {
  const { retireSessionReadSnapshot } = await import('../src/providers/read-cache-policy')
  const { READ_CACHE_KEY } = await import('../src/lib/read-query-cache')
  const { scopedContentStorageKey, teamContentKey } = await import('../src/lib/team-content-context')
  const key = (scope: typeof identity, name = READ_CACHE_KEY) =>
    scopedContentStorageKey(name, { key: teamContentKey(scope) })!
  const token = `header.${Buffer.from(JSON.stringify({ sub: 'person', org: 'org', team: 'B' }))
    .toString('base64url')}.signature`
  const victim = key(identity)
  const preserved = [
    key({ ...identity, apiOrigin: 'https://other.test' }),
    key({ ...identity, userId: 'someone-else' }),
    key({ ...identity, organizationId: 'other-org' }),
    key({ ...identity, teamId: 'A' }),
    key(identity, 'draft-recovery'), 'nessie.token', 'source-refresh-credential',
  ]
  const values = new Map([victim, ...preserved].map((entry) => [entry, 'retained']))
  const storage = () => ({ removeItem: (entry: string) => { values.delete(entry) } })
  retireSessionReadSnapshot(storage, `${identity.apiOrigin}/`, token, 'new-A-token')
  assert.equal(values.has(victim), true, 'a stale refusal cannot clear the replacement session')
  for (const malformed of ['opaque', 'a.not-json.c', 'a.e30.c']) {
    retireSessionReadSnapshot(storage, identity.apiOrigin, malformed, malformed)
    assert.equal(values.has(victim), true)
  }
  retireSessionReadSnapshot(storage, `${identity.apiOrigin}/`, token, token)
  assert.equal(values.has(victim), false)
  assert.deepEqual([...values.keys()], preserved)
  assert.doesNotThrow(() => retireSessionReadSnapshot(() => { throw new Error('blocked storage') },
    identity.apiOrigin, token, token))
})

test('retirement fences pending work even before any content context was admitted', async () => {
  const { isCurrentTeamContent, runInTeamContent } = await import('../src/lib/team-content-context')
  retireTeamContent()
  const initial = readTeamContentContext()
  assert.equal(initial.key, null)
  let finish!: () => void
  const pending = runInTeamContent(initial, () => new Promise<void>((resolve) => { finish = resolve }))
  const rejected = assert.rejects(pending, { name: 'AbortError' })
  retireTeamContent()
  const next = readTeamContentContext()
  assert.equal(initial.signal.aborted, true)
  assert.equal(isCurrentTeamContent(initial), false)
  assert.notEqual(initial.generation, next.generation)
  finish()
  await rejected
  retireTeamContent()
  assert.equal(next.signal.aborted, true)
  assert.equal(readTeamContentContext().key, null)
})
