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
      const pending = createApiClient('B-token', undefined, admission).post('/api/tasks', { title: 'Product write' })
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
