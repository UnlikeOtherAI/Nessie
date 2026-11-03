import assert from 'node:assert/strict'
import test from 'node:test'

import type { AppLockRecord, LockedAppRecord } from '@nessie/schemas'
import { appText } from '../src/i18n/apps.js'
import i18n from '../src/i18n/i18n.js'
import { loadAllTestLanguages } from './support/localization-assertions.js'

import {
  heldLockReason,
  heldLocks,
  lockActionLabel,
  lockActions,
  lockControlModel,
  lockDateLabel,
  lockedAppRow,
  lockSentence,
  type LockerName,
} from '../src/components/features/apps/app-lock-presentation.js'

/**
 * The app page's Lock and Company connections' Locked apps say one thing two
 * ways: what holds an app for this organisation — the instance
 * administrator's lock for every organisation, or the organisation's own —
 * since when and by whom, what the viewer may change, and who may change the
 * rest.
 */

const ADA = '00000000-0000-4000-8000-0000000000a1'
const STRANGER = '00000000-0000-4000-8000-0000000000a2'
const SEPT_12 = '2026-09-12T10:00:00.000Z'
const SEPT_20 = '2026-09-20T09:30:00.000Z'

const names: LockerName = (userId) => (userId === ADA ? 'Ada Admin' : null)

const instanceLock: AppLockRecord = { lockedAt: SEPT_12, lockedBy: null, scope: 'instance' }
const organisationLock: AppLockRecord = { lockedAt: SEPT_20, lockedBy: ADA, scope: 'organization' }

const lockedApp = (overrides: Partial<LockedAppRecord> = {}): LockedAppRecord => ({
  aliases: [],
  appSource: 'nessie',
  authMethod: 'oauth2',
  canLock: true,
  categories: ['development'],
  connectionCount: 0,
  displayName: 'Linear',
  distribution: 'remote',
  featured: false,
  featuredOrder: null,
  iconUrl: null,
  id: '11111111-1111-4111-8111-111111111111',
  locked: true,
  lockScopes: ['organization'],
  locks: [organisationLock],
  managedByIntegration: false,
  name: 'linear',
  primaryCategory: 'development',
  promptCount: null,
  resourceCount: null,
  shortDescription: 'Issues and projects.',
  slug: 'linear',
  state: 'disabled',
  tags: [],
  toolCount: null,
  trustLevel: 'verified',
  vendor: null,
  ...overrides,
})

test('the two sentences: every organisation on this Nessie, or your organisation', () => {
  const since12 = lockDateLabel(SEPT_12)
  const since20 = lockDateLabel(SEPT_20)
  assert.ok(since12 && since20)
  assert.equal(lockSentence(instanceLock, names), appText('locks.sentence.instance', { datePart: ` ${appText('locks.since', { date: since12 })}`, byPart: '' }))
  assert.equal(lockSentence(organisationLock, names), appText('locks.sentence.organization', { datePart: ` ${appText('locks.since', { date: since20 })}`, byPart: ` ${appText('locks.by', { name: 'Ada Admin' })}` }))
})

test('a lock names who set it only where the people read can', () => {
  const since20 = lockDateLabel(SEPT_20)
  assert.equal(
    lockSentence({ ...organisationLock, lockedBy: STRANGER }, names),
    appText('locks.sentence.organization', { datePart: ` ${appText('locks.since', { date: since20 })}`, byPart: '' }),
  )
  assert.equal(lockSentence({ ...organisationLock, lockedAt: null }, names), appText('locks.sentence.organization', { datePart: '', byPart: ` ${appText('locks.by', { name: 'Ada Admin' })}` }))
  assert.equal(lockDateLabel('not a date'), null)
})

test('each control says which way it goes and for whom', () => {
  assert.equal(lockActionLabel('organization', false), appText('locks.action.lock.organization'))
  assert.equal(lockActionLabel('organization', true), appText('locks.action.unlock.organization'))
  assert.equal(lockActionLabel('instance', false), appText('locks.action.lock.instance'))
  assert.equal(lockActionLabel('instance', true), appText('locks.action.unlock.instance'))
})

test('Manage: an organisation admin on an open shared app locks it for their organisation', () => {
  const model = lockControlModel(lockedApp({ canLock: true, locked: false, locks: [] }), names)
  assert.deepEqual(model.lines, [appText('locks.openSentence')])
  assert.equal(model.consequence, null)
  assert.deepEqual(model.actions, [{ label: appText('locks.action.lock.organization'), locked: false, scope: 'organization' }])
  assert.deepEqual(model.held, [])
  assert.equal(model.unavailable, null)
})

test('Manage: after locking, it says so and offers the unlock', () => {
  const model = lockControlModel(lockedApp(), names)
  assert.deepEqual(model.lines, [lockSentence(organisationLock, names)])
  assert.equal(model.consequence, appText('locks.consequence'))
  assert.deepEqual(model.actions, [{ label: appText('locks.action.unlock.organization'), locked: true, scope: 'organization' }])
})

test('Manage: the instance administrator\'s lock is shown, inert, naming who can lift it', () => {
  const model = lockControlModel(lockedApp({ locks: [instanceLock] }), names)
  assert.deepEqual(model.lines, [lockSentence(instanceLock, names)])
  // The admin can still add their organisation's own lock beneath it.
  assert.deepEqual(model.actions, [{ label: 'Lock for your organisation', locked: false, scope: 'organization' }])
  assert.deepEqual(model.held, [{
    label: appText('locks.action.unlock.instance'),
    reason: appText('locks.held.instance'),
    scope: 'instance',
  }])
})

test('Manage: the instance administrator locks for every organisation, as before', () => {
  const model = lockControlModel(lockedApp({ locked: false, lockScopes: ['instance'], locks: [] }), names)
  assert.deepEqual(model.actions, [{ label: appText('locks.action.lock.instance'), locked: false, scope: 'instance' }])
  const both = lockControlModel(lockedApp({ lockScopes: ['instance', 'organization'], locks: [instanceLock] }), names)
  assert.deepEqual(both.actions.map((action) => action.label), [
    appText('locks.action.unlock.instance'),
    appText('locks.action.lock.organization'),
  ])
  assert.deepEqual(both.held, [])
})

test('Manage: an app its product manages has no lock to change', () => {
  const model = lockControlModel(
    lockedApp({ canLock: false, locked: false, lockScopes: [], locks: [], managedByIntegration: true }),
    names,
  )
  assert.deepEqual(model.actions, [])
  assert.equal(model.unavailable, appText('locks.unavailable.integration'))
  assert.equal(
    heldLockReason({ managedByIntegration: true }, 'organization'),
    appText('locks.held.integration'),
  )
})

test('Locked apps: a row names the app, each lock and the accounts that keep working, and links to its page', () => {
  const row = lockedAppRow(lockedApp({ connectionCount: 2, locks: [instanceLock, organisationLock] }), names)
  assert.equal(row.title, 'Linear')
  assert.equal(row.href, '/admin/apps/linear')
  assert.deepEqual(row.lines, [
    lockSentence(instanceLock, names),
    lockSentence(organisationLock, names),
    appText('locks.accountsConnected', { count: 2 }),
  ])
  // The organisation's own lock is the admin's to lift; the other is not.
  assert.deepEqual(row.unlock, [{ label: appText('locks.action.unlock.organization'), locked: true, scope: 'organization' }])
  assert.deepEqual(row.held.map((held) => held.reason), [
    appText('locks.held.instance'),
  ])
})

test('Locked apps: a row never offers to lock what it lists', () => {
  const instanceOnly = lockedAppRow(lockedApp({ locks: [instanceLock] }), names)
  assert.deepEqual(instanceOnly.unlock, [], 'no "Lock for your organisation" on a list of locks')
  assert.equal(instanceOnly.held.length, 1)
  assert.deepEqual(lockedAppRow(lockedApp({ connectionCount: 1 }), names).lines.at(-1), appText('locks.accountsConnected', { count: 1 }))
  // For the instance administrator the same row is theirs to lift.
  const operator = lockedAppRow(lockedApp({ lockScopes: ['instance'], locks: [instanceLock] }), names)
  assert.deepEqual(operator.unlock.map((action) => action.label), [appText('locks.action.unlock.instance')])
  assert.deepEqual(operator.held, [])
})

test('what is held and what is the viewer\'s never overlap', () => {
  const app = lockedApp({ lockScopes: ['organization'], locks: [instanceLock, organisationLock] })
  const mine = new Set(lockActions(app).map((action) => action.scope))
  for (const held of heldLocks(app)) assert.equal(mine.has(held.scope), false)
})

test('lock copy follows a language change without reloading the module', async () => {
  await loadAllTestLanguages()
  const original = i18n.language
  const open = lockedApp({ locked: false, locks: [] })
  try {
    await i18n.changeLanguage('en-GB')
    const english = lockControlModel(open, names)
    await i18n.changeLanguage('cs')
    const czech = lockControlModel(open, names)
    assert.notEqual(czech.lines[0], english.lines[0])
    assert.notEqual(czech.actions[0]?.label, english.actions[0]?.label)
  } finally {
    await i18n.changeLanguage(original)
  }
})
