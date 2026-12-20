import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { TableColumn } from '@nessie/schemas'

import { checkCell, choiceCodeFromLabel, keyFromName, tableAccess, uniqueKey } from '../src/index.js'
import { fakeViewer } from './tables-fixture.js'

// Pure checks: value normalisation per kind, keys made from names, and the
// one access decision.

const column = (kind: TableColumn['kind'], options: TableColumn['options'] = {}, required = false) =>
  ({ key: 'c', name: 'C', kind, options, required }) as Pick<TableColumn, 'key' | 'name' | 'kind' | 'options' | 'required'>

const value = (check: ReturnType<typeof checkCell>) => (check.ok ? check.value : check.refusal.code)

describe('a cell is its kind or refused', () => {
  it('normalises every kind', () => {
    assert.equal(value(checkCell(column('text', { format: 'plain' }), 'Café', '/c')), 'Café')
    assert.equal(value(checkCell(column('text', { format: 'plain' }), '', '/c')), null)
    assert.equal(value(checkCell(column('integer'), '42', '/c')), 42)
    assert.equal(value(checkCell(column('integer'), 2 ** 60, '/c')), 'invalid_value')
    assert.equal(value(checkCell(column('decimal'), 0.1, '/c')), '0.1')
    assert.equal(value(checkCell(column('decimal'), '1,5', '/c')), 'invalid_value')
    assert.equal(value(checkCell(column('boolean'), 'yes', '/c')), 'invalid_value')
    assert.equal(value(checkCell(column('date'), '2028-02-29', '/c')), '2028-02-29')
    assert.equal(value(checkCell(column('date'), '2027-02-29', '/c')), 'invalid_value')
    assert.equal(value(checkCell(column('instant'), '2026-11-17T09:30:00Z', '/c')), '2026-11-17T09:30:00.000Z')
    assert.equal(value(checkCell(column('instant'), '2026-11-17 09:30', '/c')), 'invalid_value')
  })

  it('checks shapes, choices and required', () => {
    assert.equal(value(checkCell(column('text', { format: 'email' }), 'a@b.cz', '/c')), 'a@b.cz')
    assert.equal(value(checkCell(column('text', { format: 'email' }), 'a@b', '/c')), 'invalid_value')
    assert.equal(value(checkCell(column('text', { format: 'url' }), 'javascript:alert(1)', '/c')), 'invalid_value')
    const choice = column('enum', { choices: [{ code: 'bar', label: 'Bar' }] })
    assert.equal(value(checkCell(choice, 'Bar', '/c')), 'unknown_choice')
    assert.equal(value(checkCell(column('text', { format: 'plain' }, true), null, '/c')), 'required_value')
  })
})

describe('keys made from names', () => {
  it('follows the key grammar and never takes a reserved key', () => {
    assert.equal(keyFromName('Příjmení a jméno', 'column'), 'prijmeni_a_jmeno')
    assert.equal(keyFromName('2026 venues', 'table'), 't_2026_venues')
    assert.equal(keyFromName('!!!', 'column'), 'column')
    assert.equal(uniqueKey('id', new Set(), 'column'), 'id_2')
    assert.equal(uniqueKey('name', new Set(['name', 'name_2']), 'column'), 'name_3')
    assert.equal(choiceCodeFromLabel('Café', new Set(['cafe'])), 'cafe_2')
  })
})

describe('who may read a table', () => {
  const base = { teamId: 'team', organizationId: 'org' }
  it('the team\'s table is every member\'s; a project\'s is its readers\'', async () => {
    const outsider = fakeViewer(base)
    assert.deepEqual(await tableAccess(outsider, { projectId: null }),
      { canRead: true, canEdit: true, canWidenToTeam: false })
    assert.equal((await tableAccess(outsider, { projectId: 'p' })).canRead, false)
    const reader = fakeViewer(base, { reads: ['p'] })
    assert.deepEqual(await tableAccess(reader, { projectId: 'p' }), { canRead: true, canEdit: true, canWidenToTeam: false })
    const modifier = fakeViewer(base, { reads: ['p'], widens: ['p'] })
    assert.equal((await tableAccess(modifier, { projectId: 'p' })).canWidenToTeam, true)
    const guest = fakeViewer(base, { reads: ['p'], widens: ['p'], guest: true })
    assert.deepEqual(await tableAccess(guest, { projectId: 'p' }), { canRead: true, canEdit: true, canWidenToTeam: false })
    const agent = fakeViewer(base, { reads: ['p'], widens: ['p'], actor: { kind: 'agent', agentId: 'a', runId: null } })
    assert.equal((await tableAccess(agent, { projectId: 'p' })).canWidenToTeam, false)
  })
})
