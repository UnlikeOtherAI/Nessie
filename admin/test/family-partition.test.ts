import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import type { MeResponse } from '@nessie/schemas'

import { selectedTeamInterface, sessionApp, sessionOutsideApp } from '../src/facades/team/interface'

/**
 * Two apps, one sign-in (docs/standards/team-hosts.md, "Two apps, one
 * sign-in"): the admin mounts no shell for a session whose team is of the
 * other app, and the work app offers no way to make a family.
 */
const me = (session: Partial<MeResponse['session']>, context: Partial<MeResponse['context']>) =>
  ({ session, context } as unknown as MeResponse)

test('a session whose team is of the other app is told so; an older answer is in its app', () => {
  assert.equal(sessionOutsideApp(me({ interface: 'family' }, { teamInterface: 'work', outsideApp: true })), true)
  assert.equal(sessionOutsideApp(me({ interface: 'work' }, { teamInterface: 'family', outsideApp: true })), true)
  assert.equal(sessionOutsideApp(me({ interface: 'family' }, { teamInterface: 'family', outsideApp: false })), false)
  assert.equal(sessionOutsideApp(me({}, {})), false)
  assert.equal(sessionOutsideApp(null), false)
  assert.equal(sessionApp(me({}, {})), 'work')
  assert.equal(sessionApp(me({ interface: 'family' }, {})), 'family')
  // Without two apps a family team is the shell's choice, as before.
  assert.equal(selectedTeamInterface(me({ interface: 'work' }, { teamInterface: 'family' })), 'family')
})

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('the shell is held back for a session with no team in its app, before anything of its team mounts', () => {
  const layout = source('../src/layouts/AdminShellLayout.tsx')
  const gate = layout.indexOf('sessionOutsideApp(me)) return <AppTeamEntry />')
  assert.ok(gate > 0, 'the gate exists')
  assert.ok(gate < layout.indexOf('<SectionFeatureGate>'), 'and comes before the shell')
})

test('the work app makes no family: no Family choice, no family request, no question at first sign-in', () => {
  const dialog = source('../src/layouts/admin-shell/CreateTeamDialog.tsx')
  assert.doesNotMatch(dialog, /useCreateFamily|'family'/u)
  assert.doesNotMatch(source('../src/facades/team/provisioning.ts'), /interface: 'family'/u)
  assert.doesNotMatch(source('../src/lib/external-auth-completion.ts'), /choose-use|CHOOSE_USE/u)
  // The family website's sign-up acts only in the family app.
  assert.match(source('../src/pages/LoginPage.tsx'), /const familySignUp = family && /u)
})

test('an invitation link opened in the wrong app asks where it opens before entering anything', () => {
  const entry = source('../src/pages/login/InvitationTeamEntry.tsx')
  const asked = entry.indexOf('fetchInvitationApp(')
  assert.ok(asked > 0, 'it asks')
  assert.ok(asked < entry.indexOf('switchUoaTeam({ organizationId, teamId'), 'before the switch into the team')
  const leaves = /if \(elsewhere\) \{\n\s+if \(isCurrent\(\)\) depart\(elsewhere, \{ replace: true \}\)\n\s+return/u
  assert.match(entry, leaves, 'and leaves for the other app without switching')
})
