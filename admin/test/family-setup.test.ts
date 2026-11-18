import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseFirstRunProgress, type MeResponse } from '@nessie/schemas'

import {
  accessToGrant, familySetupStepPath, familySetupViewer, initialAccessChoice, nextSetupStep, setupFinished,
  setupStepsFor, stepAfter, stepBefore, stepCount, suggestedHelpers, withStep, SETUP_STEPS_THAT_CAN_WAIT,
} from '../src/family/setup/steps'
import { accessStartsAllowed } from '../src/family/helpers/helper-access'
import { familySetupSurfaces } from '../src/family/setup/surfaces'

/**
 * The family's Setup, its pure parts: which steps each kind of person gets,
 * where a person who left comes back, the count, the helpers it suggests, and
 * that using the web is never granted unless a parent switched it on.
 */

const me = (roleIds: string[], supervised = false) =>
  ({ user: { roleIds }, context: { supervised } } as unknown as MeResponse)

const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as Record<string, unknown>
const keys = (value: unknown, prefix = ''): string[] => typeof value === 'object' && value !== null
  ? Object.entries(value).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key))
  : [prefix]

test('the parent who made the family gets every step; a grown-up who joined gets the short version; a child two', () => {
  assert.deepEqual(setupStepsFor(familySetupViewer(me(['owner']))), ['welcome', 'email', 'helpers', 'people', 'done'])
  // A parent invited by the one who made the family joined by invitation.
  assert.deepEqual(setupStepsFor(familySetupViewer(me(['admin']))), ['welcome', 'email', 'done'])
  assert.deepEqual(setupStepsFor(familySetupViewer(me(['member']))), ['welcome', 'email', 'done'])
  // A supervised member never sees the email step, whatever role they hold.
  assert.deepEqual(setupStepsFor(familySetupViewer(me(['member'], true))), ['welcome', 'done'])
  assert.deepEqual(setupStepsFor(familySetupViewer(me(['owner'], true))), ['welcome', 'done'])
  // Signed out reads as somebody who joined, never as the family's maker.
  assert.deepEqual(setupStepsFor(familySetupViewer(null)), ['welcome', 'email', 'done'])
})

test('a person who leaves comes back to the first step they have neither finished nor put off', () => {
  const steps = setupStepsFor(familySetupViewer(me(['owner'])))
  let progress = parseFirstRunProgress(null)
  assert.equal(nextSetupStep(steps, progress), 'welcome')
  progress = withStep(progress, 'welcome', 'done')
  assert.equal(nextSetupStep(steps, progress), 'email')
  progress = withStep(progress, 'email', 'later')
  assert.equal(nextSetupStep(steps, progress), 'helpers')
  assert.equal(setupFinished(steps, progress), false)
  for (const step of ['helpers', 'people', 'done'] as const) progress = withStep(progress, step, 'done')
  assert.equal(setupFinished(steps, progress), true)
  // Reopened from Me once finished, it starts again at Welcome.
  assert.equal(nextSetupStep(steps, progress), 'welcome')
  // A step recorded for a longer setup counts for a shorter one, and nothing else is lost.
  const child = setupStepsFor(familySetupViewer(me(['member'], true)))
  assert.equal(nextSetupStep(child, withStep(parseFirstRunProgress(null), 'welcome', 'done')), 'done')
  assert.deepEqual(withStep({ steps: { email: 'later' } }, 'welcome', 'done').steps, { email: 'later', welcome: 'done' })
})

test('Back and the way on follow the person\'s own steps, and every step is an address', () => {
  const joined = setupStepsFor(familySetupViewer(me(['member'])))
  assert.equal(stepAfter(joined, 'email'), 'done')
  assert.equal(stepBefore(joined, 'done'), 'email')
  assert.equal(stepBefore(joined, 'welcome'), null)
  assert.equal(stepAfter(joined, 'done'), null)
  assert.equal(familySetupStepPath('helpers'), '/family/setup/helpers')
  const [stepRow, rootRow] = familySetupSurfaces
  assert.ok(stepRow?.pattern.test('/family/setup/helpers') && rootRow?.pattern.test('/family/setup'))
  assert.equal(stepRow?.depth, 0, 'a step has no header Back to somewhere else')
})

test('the count says where the person is, without counting Done or counting a setup of one step', () => {
  const maker = setupStepsFor(familySetupViewer(me(['owner'])))
  assert.deepEqual(stepCount(maker, 'welcome'), { number: 1, total: 4 })
  assert.deepEqual(stepCount(maker, 'people'), { number: 4, total: 4 })
  assert.equal(stepCount(maker, 'done'), null)
  assert.deepEqual(stepCount(setupStepsFor(familySetupViewer(me(['member']))), 'email'), { number: 2, total: 2 })
  assert.equal(stepCount(setupStepsFor(familySetupViewer(me(['member'], true))), 'welcome'), null)
  assert.deepEqual([...SETUP_STEPS_THAT_CAN_WAIT].sort(), ['email', 'helpers', 'people'])
})

test('the helpers suggested follow what the person asked the family website for', () => {
  assert.deepEqual(suggestedHelpers(['shopping', 'calendar']), ['basil', 'tick'])
  assert.deepEqual(suggestedHelpers(['homework', 'paperwork']), ['digit', 'coach', 'clip'])
  assert.deepEqual(suggestedHelpers(['chat']), [])
  // No answers kept (made in the app, or another tab): the three household helpers.
  assert.deepEqual(suggestedHelpers(null), ['basil', 'tick', 'clip'])
  assert.deepEqual(suggestedHelpers([]), ['basil', 'tick', 'clip'])
})

test('using the web is offered switched off, and Add grants only what is switched on and may be granted', () => {
  const basil = [
    { access: 'lists', canGrant: true }, { access: 'calendar_read', canGrant: true }, { access: 'browser', canGrant: true },
  ] as const
  // The shelf's Add grants by the same rule, so a helper starts the same wherever it is added.
  assert.deepEqual(basil.filter(accessStartsAllowed).map((offer) => offer.access), ['lists', 'calendar_read'])
  const initial = initialAccessChoice(basil)
  assert.deepEqual(initial, { lists: true, calendar_read: true, browser: false })
  assert.deepEqual(accessToGrant(basil, initial), ['lists', 'calendar_read'])
  // Switched on by hand, it is granted; something that may not be granted never is.
  assert.deepEqual(accessToGrant(basil, { ...initial, browser: true }), ['lists', 'calendar_read', 'browser'])
  const notMine = [{ access: 'email_read', canGrant: false }, { access: 'browser', canGrant: false }] as const
  assert.deepEqual(initialAccessChoice(notMine), { email_read: false, browser: false })
  assert.deepEqual(accessToGrant(notMine, { email_read: true, browser: true }), [])
  assert.deepEqual(accessToGrant(basil, {}), [])
})

test('Setup speaks English and Czech with the same keys, in family words', () => {
  const en = readJson('../src/i18n/locales/en-GB/family-setup.json')
  const cs = readJson('../src/i18n/locales/cs/family-setup.json')
  assert.deepEqual(keys(cs).sort(), keys(en).sort())
  const words = JSON.stringify(en).toLowerCase()
  for (const forbidden of ['team', 'organisation', 'organization', 'agent', 'channel', 'board', 'secret']) {
    assert.equal(words.includes(forbidden), false, forbidden)
  }
})

test('the Add your family step places the Parents section\'s invitation forms and builds none', () => {
  const slot = readFileSync(new URL('../src/family/setup/FamilyInvitationsSlot.tsx', import.meta.url), 'utf8')
  for (const part of ['AddChildDialog', 'InviteGrownUpDialog', 'invitations', 'useFamilyMembers']) {
    assert.ok(slot.includes(`from '../parents/${part}'`), part)
  }
  assert.doesNotMatch(slot, /useInviteMember|<form|<input/u)
})
