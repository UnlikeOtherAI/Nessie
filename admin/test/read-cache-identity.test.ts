import assert from 'node:assert/strict'
import test from 'node:test'
import { purgeLegacyReadSnapshots } from '../src/lib/read-query-cache'
import { projectCachedRead, readCacheScope } from '../src/providers/read-cache-policy'
import { makeMe } from '../e2e/live-entitlements/data'
import { userKeys } from '../src/facades/users/keys'
import { teamKeys } from '../src/facades/team/keys'
import { organizationKeys } from '../src/facades/organization/keys'
import { agentKeys } from '../src/facades/agents/keys'
import { projectKeys } from '../src/facades/projects/keys'

test('identity directories and embedded profile projections are never written to disk', () => {
  const profile = { email: 'person@example.test', displayName: 'Person', role: 'owner' }
  for (const key of [userKeys.all, teamKeys.all, organizationKeys.current, agentKeys.all,
    agentKeys.allScopes, projectKeys.directory, projectKeys.all]) {
    assert.equal(projectCachedRead(key, [profile]), undefined, JSON.stringify(key))
  }
  const scope = readCacheScope('https://api.example', makeMe())
  assert.match(scope, /^[a-f0-9]{64}$/u)
  for (const value of [makeMe().user.id, 'person@example.test', 'owner']) assert(!scope.includes(value))
})

test('migration deletes legacy snapshots in every account/team slot and preserves drafts and preferences', () => {
  const legacy = ['nessie.read-cache.v1',
    'nessie.content.v1:account-a:nessie.read-cache.v1', 'nessie.content.v1:account-b:nessie.read-cache.v1']
  const retained = ['nessie.draft:page', 'nessie.preferences', 'nessie.content.v1:account-a:nessie.read-cache.v2']
  const values = new Map([...legacy, ...retained].map((key) => [key, 'saved']))
  const storage = { get length() { return values.size }, key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key) } }
  purgeLegacyReadSnapshots(storage)
  assert.deepEqual([...values.keys()], retained)
  purgeLegacyReadSnapshots(storage)
  assert.deepEqual([...values.keys()], retained, 'migration is idempotent')
})
