import assert from 'node:assert/strict'
import test from 'node:test'
import { ciPreferenceKey, readCiPreferences, sortCiPullRequests }
  from '../src/components/features/dev/ci/ci-preferences'

const preferences = { repositories: ['owner/first', 'owner/second'], perRepository: 3, sort: 'newest' }
test('device CI choices restore an explicit subset; empty or damaged choices never follow everything', () => {
  assert.deepEqual(readCiPreferences(JSON.stringify(preferences)), preferences)
  assert.deepEqual(readCiPreferences('{broken'), { repositories: [], perRepository: 3, sort: 'newest' })
  assert.deepEqual(readCiPreferences(JSON.stringify({ ...preferences, repositories: [] })).repositories, [])
  const invalid = readCiPreferences(JSON.stringify({ repositories: ['owner/repo', 'owner/repo', 'bad', 1],
    perRepository: 0, sort: 'random' }))
  assert.deepEqual(invalid, { repositories: ['owner/repo'], perRepository: 3, sort: 'newest' })
  assert.notEqual(ciPreferenceKey('org:team-a:person'), ciPreferenceKey('org:team-b:person'))
  assert.notEqual(ciPreferenceKey('org:team:person-a'), ciPreferenceKey('org:team:person-b'))
})

test('sorts by actual updates with a stable repository ordering, without changing the response', () => {
  const rows = [
    { repository: 'owner/z', updatedAt: '2026-11-01T00:00:00.000Z', url: 'https://github.com/owner/z/pull/1' },
    { repository: 'owner/a', updatedAt: '2026-11-02T00:00:00.000Z', url: 'https://github.com/owner/a/pull/2' },
  ].map((row, index) => ({ ...row, number: index + 1, title: 'Fix checks' }))
  assert.deepEqual(sortCiPullRequests(rows, 'newest').map(row => row.repository), ['owner/a', 'owner/z'])
  assert.deepEqual(sortCiPullRequests(rows, 'oldest').map(row => row.repository), ['owner/z', 'owner/a'])
  assert.deepEqual(sortCiPullRequests(rows, 'repository').map(row => row.repository), ['owner/a', 'owner/z'])
  assert.equal(rows[0]?.repository, 'owner/z')
})
