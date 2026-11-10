import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import {
  keptOnRefusal, sameValue, savesWhenPicked, withoutKeys,
} from '../src/components/features/comms/crm-records/record-autosave'
import { commsCrmKeys, sameRecordAtAnyRevision } from '../src/facades/comms-crm/keys'

// A client record saves as it changes (docs/standards/clients-crm-records.md).

test('a pick saves when it is made; typing and multi-part fields wait for a rest, a leave or Enter', () => {
  for (const type of ['select', 'boolean', 'reference']) assert.equal(savesWhenPicked({ type }), true, type)
  for (const type of ['text', 'textarea', 'number', 'email', 'date', 'datetime', 'personal_name', 'location',
    'currency', 'hours', 'json']) assert.equal(savesWhenPicked({ type }), false, type)
})

test('only a long text keeps what was typed when its save is refused', () => {
  assert.equal(keptOnRefusal({ type: 'textarea' }), true)
  for (const type of ['text', 'select', 'number', 'location']) assert.equal(keptOnRefusal({ type }), false, type)
})

test('an unchanged value is recognised however it was built, and absent is empty', () => {
  assert.equal(sameValue({ city: 'Bath', line1: '12 Harbour Street' }, { city: 'Bath', line1: '12 Harbour Street' }), true)
  assert.equal(sameValue(undefined, null), true)
  assert.equal(sameValue('', null), false)
  assert.equal(sameValue(['a', 'b'], ['b', 'a']), false)
})

test('dropping keys leaves the values untouched when none of them is there', () => {
  const values = { name: 'Casey', notes: 'Morning calls' }
  assert.equal(withoutKeys(values, ['loyalty']), values)
  assert.deepEqual(withoutKeys(values, ['notes', 'loyalty']), { name: 'Casey' })
})

test('a record read at a new revision may stand in for the same read at the previous one, and nothing else', () => {
  const key = (identity: string, recordId: string, revision: string, authorityId = 'authority') =>
    commsCrmKeys.recordDetail(identity, 'businesses', 'deepcrm', 'team', recordId, 'company', authorityId, revision)
  assert.equal(sameRecordAtAnyRevision(key('me', 'record-1', '1'), key('me', 'record-1', '2')), true)
  assert.equal(sameRecordAtAnyRevision(key('me', 'record-1', '1'), key('someone-else', 'record-1', '2')), false)
  assert.equal(sameRecordAtAnyRevision(key('me', 'record-1', '1'), key('me', 'record-2', '2')), false)
  assert.equal(sameRecordAtAnyRevision(key('me', 'record-1', '1'), key('me', 'record-1', '2', 'other')), false)
  assert.equal(sameRecordAtAnyRevision(commsCrmKeys.recordFields('me', 'businesses', 'deepcrm', 'team', 'company',
    'authority', '1'), key('me', 'record-1', '1')), false)
})

test('active and deleted record views retain the same scoped root and separate cache entries', async () => {
  const scope = ['me', 'businesses', 'deepcrm', 'team', 'record-1', 'company', 'authority', '1'] as const
  const root = commsCrmKeys.recordDetail(...scope)
  const active = commsCrmKeys.recordDetailView(false, ...scope)
  const deleted = commsCrmKeys.recordDetailView(true, ...scope)
  assert.deepEqual(active, [...root, false])
  assert.deepEqual(deleted, [...root, true])
  const foreign = commsCrmKeys.recordDetailView(false,
    'other-person', 'businesses', 'deepcrm', 'other-team', 'record-1', 'company', 'other-authority', '1')
  const client = new QueryClient()
  try {
    client.setQueryData(active, { state: 'active' })
    client.setQueryData(deleted, { state: 'deleted' })
    client.setQueryData(foreign, { state: 'foreign' })
    assert.deepEqual(client.getQueryData(active), { state: 'active' })
    assert.deepEqual(client.getQueryData(deleted), { state: 'deleted' })
    await client.invalidateQueries({ queryKey: root, refetchType: 'none' })
    assert.equal(client.getQueryState(active)?.isInvalidated, true)
    assert.equal(client.getQueryState(deleted)?.isInvalidated, true)
    assert.equal(client.getQueryState(foreign)?.isInvalidated, false)
    client.setQueryData(active, { state: 'active' })
    client.setQueryData(deleted, { state: 'deleted' })
    await client.invalidateQueries({ queryKey: commsCrmKeys.all, refetchType: 'none' })
    assert.equal(client.getQueryState(active)?.isInvalidated, true)
    assert.equal(client.getQueryState(deleted)?.isInvalidated, true)
  } finally { client.clear() }
})

test('record placeholders cross revisions only within the same view and authority bindings', () => {
  const scope = ['me', 'businesses', 'deepcrm', 'team', 'record-1', 'company', 'authority', '1'] as const
  const active = commsCrmKeys.recordDetailView(false, ...scope)
  const changed = (parts: Partial<Record<number, string>>) => commsCrmKeys.recordDetailView(false,
    scope[0], scope[1], parts[2] ?? scope[2], parts[3] ?? scope[3], parts[4] ?? scope[4],
    parts[5] ?? scope[5], parts[6] ?? scope[6], '2')
  assert.equal(sameRecordAtAnyRevision(active, changed({})), true)
  assert.equal(sameRecordAtAnyRevision(active, commsCrmKeys.recordDetailView(true, ...scope)), false)
  for (const index of [2, 3, 4, 5, 6]) {
    assert.equal(sameRecordAtAnyRevision(active, changed({ [index]: 'different' })), false, String(index))
  }
})
