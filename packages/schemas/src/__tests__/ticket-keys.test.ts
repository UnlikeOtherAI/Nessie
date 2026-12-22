import assert from 'node:assert/strict'
import test from 'node:test'

import { ProjectRecordSchema } from '../project-records.js'
import { parseTicketReference, ProjectAbbreviationSchema, ticketKey } from '../ticket-keys.js'

test('an abbreviation is trimmed, upper-cased and then checked', () => {
  assert.equal(ProjectAbbreviationSchema.parse(' erp '), 'ERP')
  assert.equal(ProjectAbbreviationSchema.parse('w2'), 'W2')
  assert.equal(ProjectAbbreviationSchema.parse('ABCDEFGHIJ'), 'ABCDEFGHIJ')
  for (const refused of ['', 'E', '2ND', 'ABCDEFGHIJK', 'ER P', 'ER-P', 'ČRP', 'ЕРП']) {
    assert.equal(ProjectAbbreviationSchema.safeParse(refused).success, false, refused)
  }
})

test('a key needs a project and a number', () => {
  assert.equal(ticketKey('ERP', 42), 'ERP-42')
  assert.equal(ticketKey('ERP', null), null)
  assert.equal(ticketKey(null, 42), null)
  assert.equal(ticketKey(undefined, undefined), null)
})

test('a search text names a ticket only when it is nothing but a number or a key', () => {
  assert.deepEqual(parseTicketReference('42'), { abbreviation: null, number: 42 })
  assert.deepEqual(parseTicketReference('#42'), { abbreviation: null, number: 42 })
  assert.deepEqual(parseTicketReference(' erp-42 '), { abbreviation: 'ERP', number: 42 })
  assert.deepEqual(parseTicketReference('W2-007'), { abbreviation: 'W2', number: 7 })
  for (const text of ['', '0', 'ERP', 'ERP-', 'ERP-0', '-42', 'ERP 42', 'fix ERP-42', 'ERP-42 now', '4.2', 'E-42',
    '1234567890', 'опл-42']) {
    assert.equal(parseTicketReference(text), null, text)
  }
})

test('a project from an older replica parses without an abbreviation or shared teams', () => {
  const record = ProjectRecordSchema.parse({
    id: '3f0b8d3e-2c0e-4a4e-9d55-0c5b9c1f7a10', name: 'ERP', avatarEmoji: null, avatarAttachmentId: null,
    organizationId: '3f0b8d3e-2c0e-4a4e-9d55-0c5b9c1f7a11', memberCount: 1, createdAt: '2026-12-22T00:00:00.000Z',
  })
  assert.equal(record.abbreviation, undefined)
  assert.equal(record.sharedTeams, undefined)
})
