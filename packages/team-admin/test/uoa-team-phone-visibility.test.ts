import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOrgMembers, parseTeamRosterMembers } from '../src/uoa-org-roster.js'

test('team roster relays only UOA-disclosed canonical telephone numbers', () => {
  const payload = { data: [
    { subject: 'owner', identity: { telephoneNumber: '+447700900123' } },
    { subject: 'private', identity: {} },
    { subject: 'invalid', identity: { telephoneNumber: '+44 7700 900123' } },
  ] }
  const members = parseTeamRosterMembers(payload)
  assert.equal(members[0]?.telephoneNumber, '+447700900123')
  assert.equal(members[1]?.telephoneNumber, undefined)
  assert.equal(members[2]?.telephoneNumber, undefined)
  assert.equal(parseOrgMembers(payload).get('owner')?.telephoneNumber, undefined)
})
