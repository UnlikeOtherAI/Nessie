import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

import { PERSON_COLOURS, type MeResponse } from '@nessie/schemas'

import { familiesOf, showsOwnConnections } from '../src/family/me/viewer'

/**
 * The Me page's pure parts: who is offered their own email and calendar, who
 * gets the team switch, the portraits on disk, and the words in every language
 * that shows them.
 */

const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as Record<string, unknown>

const keys = (value: unknown, prefix = ''): string[] => typeof value === 'object' && value !== null
  ? Object.entries(value).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key))
  : [prefix]

const person = (roleIds: string[]) => ({ user: { roleIds } } as unknown as MeResponse)

test('a parent and an ordinary member are both offered their own email and calendar', () => {
  assert.equal(showsOwnConnections(person(['owner'])), true)
  assert.equal(showsOwnConnections(person(['admin'])), true)
  assert.equal(showsOwnConnections(person(['member'])), true)
  // The one place the supervised-member check hides it from a child.
  assert.match(readFileSync(new URL('../src/family/me/viewer.ts', import.meta.url), 'utf8'),
    /SUPERVISED-MEMBER CHECK[\s\S]*familyViewer\(me\)\.supervised/u)
})

test('Your families names families only: a work team is never offered in the family app', () => {
  const team = (id: string, teamInterface: 'work' | 'family') =>
    ({ organizationId: `org-${id}`, teamId: id, label: id, interface: teamInterface, active: false })
  const uoa = (teams: ReturnType<typeof team>[]) =>
    ({ auth: { providerType: 'uoa' }, uoaTeams: teams, memberships: [] } as unknown as MeResponse)
  assert.deepEqual(familiesOf(uoa([team('carters', 'family'), team('acme', 'work'), team('bakers', 'family')]))
    .map((entry) => entry.teamId), ['carters', 'bakers'])
  assert.deepEqual(familiesOf(uoa([team('acme', 'work')])), [])
  const local = {
    auth: { providerType: 'local-bootstrap' },
    memberships: [{ organizationId: 'o', role: 'owner', projects: [{ projectId: 'p', teams: [
      { teamId: 'carters', teamName: 'The Carters', interface: 'family' },
      { teamId: 'acme', teamName: 'Acme', interface: 'work' }] }] }],
  } as unknown as MeResponse
  assert.deepEqual(familiesOf(local).map((entry) => entry.teamId), ['carters'])
  assert.deepEqual(familiesOf(null), [])
})

test('every portrait offered is on disk at both sizes', async () => {
  const { FAMILY_PORTRAITS } = await import('../src/family/me/portraits')
  assert.equal(FAMILY_PORTRAITS.length, 12)
  for (const portrait of FAMILY_PORTRAITS) {
    for (const size of [128, 512]) {
      assert.ok(existsSync(new URL(`../public/family/avatars/${portrait}-${size}.webp`, import.meta.url)), `${portrait}-${size}`)
    }
  }
})

test('English and Czech say the same things on Me, in family words', () => {
  const english = readJson('../src/i18n/locales/en-GB/family-me.json')
  const czech = readJson('../src/i18n/locales/cs/family-me.json')
  assert.deepEqual(keys(czech).sort(), keys(english).sort())
  assert.deepEqual(Object.keys((english.colour as { names: object }).names), [...PERSON_COLOURS])
  const words = JSON.stringify(english)
  assert.doesNotMatch(words, /\b(team|organisation|agent|channel|board|secret)s?\b/iu)
})

test('the work doorway names every colour in every admin language', () => {
  for (const language of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const settings = readJson(`../src/i18n/locales/${language}/settings.json`)
    const section = settings.personSettings as { colours: Record<string, string> } | undefined
    assert.ok(section, language)
    assert.deepEqual(Object.keys(section.colours), [...PERSON_COLOURS], language)
  }
})
