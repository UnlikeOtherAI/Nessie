import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { commsContactKeys } from '../src/facades/comms-contacts/keys'
import { commsCrmKeys, isDeletedRecordSubresourceQuery, isValidWatchTarget } from '../src/facades/comms-crm/keys'

const TEAM_UUID = '00000000-0000-4000-8000-0000000000aa'
const RECORD_UUID = '447899b6-8b91-4313-a9a7-4b7d0872e130'
const OTHER_RECORD_UUID = '447899b6-8b91-4313-a9a7-4b7d0872e131'
const LEGACY_EXTERNAL_TEAM_ID = 'cmunblx0701tcs6017e3u7h2m'

test('BUG-021: watch target validation rejects legacy externalTeamId CUIDs and non-DeepCRM scopes', () => {
  assert.equal(isValidWatchTarget({ provider: 'deepcrm', teamId: LEGACY_EXTERNAL_TEAM_ID }, RECORD_UUID), false)
  assert.equal(isValidWatchTarget({ provider: 'hubspot', teamId: TEAM_UUID }, RECORD_UUID), false)
  assert.equal(isValidWatchTarget({ provider: 'deepcrm', teamId: TEAM_UUID }, 'not-a-uuid'), false)
  assert.equal(isValidWatchTarget(null, RECORD_UUID), false)
  assert.equal(isValidWatchTarget({ provider: 'deepcrm', teamId: TEAM_UUID }, RECORD_UUID), true)
})

test('BUG-022: soft-delete subresource matcher identifies active-only queries without skipping deleted detail', async () => {
  const identity = 'user:org:team'
  const scope = { authorityId: 'auth-1', authorityVersion: 'v1', objectId: 'person' }
  const timelineKey = commsCrmKeys.journal(identity, 'timeline', scope, RECORD_UUID)
  const contextKey = commsCrmKeys.journal(identity, 'context', scope, RECORD_UUID)
  const assignmentsKey = commsContactKeys.recordAssignments(identity, {
    kind: 'person',
    provider: 'deepcrm',
    objectId: 'person',
    recordId: RECORD_UUID,
    teamId: TEAM_UUID,
  })
  const relationsKey = commsCrmKeys.relations(identity, 'auth-1', 'v1', 'person', RECORD_UUID, 'rel-1', 'from')
  const affiliationsKey = commsCrmKeys.personAffiliations(
    identity, 'auth-1', 'v1', 's1', 'person', RECORD_UUID, ['rel-1'],
  )
  const deletedDetailKey = commsCrmKeys.recordDetailView(
    true, identity, 'contacts', 'deepcrm', TEAM_UUID, RECORD_UUID, 'person', 'auth-1', 'v1',
  )
  const otherTimelineKey = commsCrmKeys.journal(identity, 'timeline', scope, OTHER_RECORD_UUID)

  assert.equal(isDeletedRecordSubresourceQuery(timelineKey, RECORD_UUID), true)
  assert.equal(isDeletedRecordSubresourceQuery(contextKey, RECORD_UUID), true)
  assert.equal(isDeletedRecordSubresourceQuery(assignmentsKey, RECORD_UUID), true)
  assert.equal(isDeletedRecordSubresourceQuery(relationsKey, RECORD_UUID), true)
  assert.equal(isDeletedRecordSubresourceQuery(affiliationsKey, RECORD_UUID), true)
  assert.equal(isDeletedRecordSubresourceQuery(deletedDetailKey, RECORD_UUID), false)
  assert.equal(isDeletedRecordSubresourceQuery(otherTimelineKey, RECORD_UUID), false)

  // Verify the invalidation pattern marks subresources stale without refetching while invalidating detail normally.
  const client = new QueryClient()
  try {
    client.setQueryData(timelineKey, { pages: [], pageParams: [''] })
    client.setQueryData(contextKey, { pages: [], pageParams: [''] })
    client.setQueryData(assignmentsKey, { identities: [] })
    client.setQueryData(deletedDetailKey, { record: { id: RECORD_UUID, deletedAt: null } })

    const isSkipped = (query: { queryKey: readonly unknown[] }) =>
      isDeletedRecordSubresourceQuery(query.queryKey, RECORD_UUID)
    await client.invalidateQueries({ predicate: isSkipped, refetchType: 'none' })
    await Promise.all([
      client.invalidateQueries({ queryKey: commsCrmKeys.all, predicate: (q) => !isSkipped(q), refetchType: 'none' }),
      client.invalidateQueries({ queryKey: commsContactKeys.all, predicate: (q) => !isSkipped(q), refetchType: 'none' }),
    ])

    assert.equal(client.getQueryState(timelineKey)?.isInvalidated, true)
    assert.equal(client.getQueryState(contextKey)?.isInvalidated, true)
    assert.equal(client.getQueryState(assignmentsKey)?.isInvalidated, true)
    assert.equal(client.getQueryState(deletedDetailKey)?.isInvalidated, true)
  } finally {
    client.clear()
  }
})
