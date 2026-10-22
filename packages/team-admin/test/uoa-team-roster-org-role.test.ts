import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOrgMembers, parseTeamRosterMembers } from '../src/uoa-org-roster.js'

test('team roster preserves explicit inactive organisation membership without borrowing team roles', () => {
  const rows = parseTeamRosterMembers({ data: [
    { subject: 'active', orgRole: 'admin', teamRole: 'member' },
    { subject: 'inactive', orgRole: null, teamRole: 'admin' },
    { subject: 'missing', role: 'admin' },
    { subject: 'unknown', orgRole: 'future-role', teamRole: 'member' },
  ] })
  assert.equal(rows[0]?.orgRole, 'admin')
  assert.equal(rows[1]?.orgRole, null)
  assert.equal(Object.hasOwn(rows[2]!, 'orgRole'), false)
  assert.equal(rows[3]?.orgRole, 'future-role')
  const organisation = parseOrgMembers({ data: [{ subject: 'inactive', orgRole: null, role: 'admin' }] })
  assert.equal(organisation.get('inactive')?.orgRole, null)
})
