import assert from 'node:assert/strict'
import test from 'node:test'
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
