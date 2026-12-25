import assert from 'node:assert/strict'
import test from 'node:test'
import type { AdminHostEntry } from '../src/pages/admin/native-admin/host/contract'
import { addressOf, createHostHistory } from '../src/pages/admin/native-admin/host/host-history'

const open = (first: AdminHostEntry) => {
  const asked: string[] = []
  const history = createHostHistory(first, () => ({
    navigate: (address, intent) => { asked.push(intent + ' ' + address) },
    back: () => { asked.push('back') },
  }))
  return { asked, history, at: () => addressOf(history.snapshot()), key: () => history.snapshot().key }
}

test('a one-time part reaches the controller and its removal does not move the native stack', () => {
  const visit = open({ key: 'v1', address: '/settings/security', intent: '/settings/security?code=ABCD' })
  assert.equal(visit.at(), '/settings/security?code=ABCD')
  visit.history.navigator.replace('/settings/security', null)
  assert.equal(visit.at(), '/settings/security')
  assert.notEqual(visit.key(), 'v1', 'a deferred redirect has to see that the location moved')
  visit.history.navigator.replace('/settings/security?tab=programs', null)
  assert.deepEqual(visit.asked, ['replace /settings/security?tab=programs'])
})

test('an instruction runs once, however long its visit stays open', () => {
  const intent = '/admin/computers?create=1&code=12345678'
  const visit = open({ key: 'v1', address: '/admin/computers?create=1', intent })
  visit.history.arrive({ key: 'v1', address: '/admin/computers?page=2', intent })
  assert.equal(visit.at(), '/admin/computers?page=2')
  // The same link again, on the screen that is already open.
  visit.history.arrive({ key: 'v1', address: '/admin/computers?page=2' })
  const before = visit.key()
  visit.history.arrive({ key: 'v1', address: '/admin/computers?page=2', intent })
  assert.equal(visit.at(), intent)
  assert.notEqual(visit.key(), before)
})

test('router state follows a visit whose one-time part the stack left out', () => {
  const visit = open({ key: 'v1', address: '/admin/apps' })
  visit.history.navigator.push('/settings/profile#telephoneChallenge=one', { from: 'apps' })
  visit.history.arrive({ key: 'v2', address: '/settings/profile' })
  assert.deepEqual(visit.history.snapshot().state, { from: 'apps' })
})
