import assert from 'node:assert/strict'
import test from 'node:test'
import type { SecretRecord } from '@nessie/schemas'

import { matchesNoteSearch, noteLine, shelfNotes, NOTE_LINE_LENGTH } from '../src/family/notes/note-model'
import { familyNotesSurfaces } from '../src/family/notes/surfaces'
import { loginDescription, loginHref, loginSecretName, parseLoginDescription } from '../src/family/safe/login-record'
import { safeDocuments, safeLogins, safePeople } from '../src/family/safe/safe-model'
import { FAMILY_SECTIONS, familySectionVisible, familyViewer } from '../src/navigation/family-sections'
import { matchSurface } from '../src/navigation/surfaces'

const row = (id: string, updatedAt: string, extra: Partial<Parameters<typeof shelfNotes>[0][number]> = {}) => ({
  id, kind: 'document', status: 'draft', summary: null, title: id, updatedAt, ...extra,
})

test('a shelf lists live documents only, newest change first', () => {
  const notes = shelfNotes([
    row('old', '2026-11-01T10:00:00Z', { summary: 'Bins on Tuesday' }),
    row('new', '2026-11-17T10:00:00Z'),
    row('folder', '2026-11-18T10:00:00Z', { kind: 'folder' }),
    row('file', '2026-11-18T10:00:00Z', { kind: 'file' }),
    row('gone', '2026-11-18T10:00:00Z', { status: 'archived' }),
    row('deleted', '2026-11-18T10:00:00Z', { deletedAt: '2026-11-18T11:00:00Z' }),
  ], 'family')
  assert.deepEqual(notes.map((note) => note.id), ['new', 'old'])
  assert.equal(notes[1]?.line, 'Bins on Tuesday')
  assert.equal(notes[0]?.shelf, 'family')
})

test('search needs every word, in any order and case, in the title or the line', () => {
  const note = { line: 'Router je ve skříni v chodbě', title: 'Wi-Fi doma' }
  assert.equal(matchesNoteSearch(note, ''), true)
  assert.equal(matchesNoteSearch(note, 'wi-fi SKŘÍNI'), true)
  assert.equal(matchesNoteSearch(note, 'chodbě router'), true)
  assert.equal(matchesNoteSearch(note, 'heslo'), false)
})

test('a note card shows the first line of the text, without markup', () => {
  assert.equal(noteLine(''), null)
  assert.equal(noteLine('<p></p><p>  </p>'), null)
  assert.equal(noteLine('<h1>House&nbsp;info</h1><p>Second</p>'), 'House info')
  assert.equal(noteLine('<p><strong>Wi-Fi</strong>: Carters &amp; co</p>'), 'Wi-Fi: Carters & co')
  const long = noteLine(`<p>${'a'.repeat(400)}</p>`)
  assert.equal(long?.length, NOTE_LINE_LENGTH)
  assert.ok(long?.endsWith('…'))
})

test('a note is its own screen on a phone and part of the shelves beside them', () => {
  const note = matchSurface('/family/notes/0b2b2f49-0000-4000-8000-000000000001')
  assert.equal(note?.surface.section, 'family-notes')
  assert.equal(note?.surface.splitInline, true)
  assert.equal(matchSurface('/family/notes')?.surface.type, 'root')
  assert.equal(familyNotesSurfaces.length, 2)
})

test('a login keeps its details in the description and reads them back', () => {
  const details = { for: 'Broadband', note: 'Router in the hall.\nCall 0800 if down.', url: 'example.net', userName: 'carter.family' }
  const description = loginDescription(details)
  assert.equal(description, 'Broadband\nUser name: carter.family\nWeb address: example.net\nNote: Router in the hall.\nCall 0800 if down.')
  assert.deepEqual(parseLoginDescription(description, 'X'), details)
  assert.deepEqual(parseLoginDescription(loginDescription({ for: 'Council', note: '', url: '', userName: '' }), 'X'),
    { for: 'Council', note: '', url: '', userName: '' })
  // A key saved on Access keys reads as a login whose purpose is its description.
  assert.deepEqual(parseLoginDescription('Shared printer key', 'PRINTER'), { for: 'Shared printer key', note: '', url: '', userName: '' })
  assert.equal(parseLoginDescription(null, 'PRINTER').for, 'PRINTER')
})

test('a login links only to http and https addresses', () => {
  assert.equal(loginHref('example.net'), 'https://example.net/')
  assert.equal(loginHref('http://router.local/admin'), 'http://router.local/admin')
  assert.equal(loginHref('javascript:alert(1)'), null)
  assert.equal(loginHref('data:text/html,hi'), null)
})

test('a login secret name is a valid key the family never sees', () => {
  const name = loginSecretName('Školní systém – Bakaláři', () => 'ab12cd')
  assert.equal(name, 'LOGIN_SKOLNI_SYSTEM_BAKALARI_AB12CD')
  assert.match(loginSecretName('!!!'), /^[A-Z][A-Z0-9_]*$/)
  assert.ok(loginSecretName('x'.repeat(300)).length <= 120)
})

const secret = (overrides: Partial<SecretRecord>): SecretRecord => ({
  createdAt: '2026-11-18T09:00:00.000Z', description: 'Broadband', expiresAt: null, locked: false, name: 'LOGIN_A',
  provider: null, reference: 'ref-a', rotatedAt: null, scopeId: 'parents', scopeType: 'project', status: 'active',
  updatedAt: '2026-11-18T09:00:00.000Z', ...overrides,
} as SecretRecord)

test('the Safe lists the live secrets of the parents\' project and carries no value', () => {
  const logins = safeLogins([
    secret({ reference: 'b', description: 'Council tax' }),
    secret({ reference: 'a', description: 'Broadband\nUser name: carter' }),
    secret({ reference: 'revoked', status: 'revoked' }),
    secret({ reference: 'family', scopeId: 'family-project' }),
    secret({ reference: 'team', scopeType: 'team', scopeId: 'parents' }),
    secret({ reference: 'mine', scopeType: 'personal' }),
  ], 'parents')
  assert.deepEqual(logins.map((login) => login.reference), ['a', 'b'])
  assert.equal(logins[0]?.userName, 'carter')
  for (const login of logins) assert.equal('value' in login, false)
})

test('the Safe shows to parents and to a grown-up let in, never to a child', () => {
  const safe = FAMILY_SECTIONS.find((entry) => entry.id === 'safe')!
  const parents = FAMILY_SECTIONS.find((entry) => entry.id === 'parents')!
  const me = (roleIds: string[], supervised = false) => ({ context: { supervised }, user: { roleIds } }) as never
  assert.equal(familySectionVisible(safe, familyViewer(me(['admin']))), true)
  assert.equal(familySectionVisible(safe, familyViewer(me(['member']))), false)
  assert.equal(familySectionVisible(safe, familyViewer(me(['member']), { keepsSafe: true })), true)
  assert.equal(familySectionVisible(safe, familyViewer(me(['member'], true), { keepsSafe: true })), false)
  // Being let into the Safe opens nothing else a parent has.
  assert.equal(familySectionVisible(parents, familyViewer(me(['member']), { keepsSafe: true })), false)
  assert.equal(familyViewer(me(['member'])).keepsSafe, false)
})

test('who can open it lists signed-in people, parents first', () => {
  const people = safePeople([
    { displayName: 'Grandma', orgRole: 'member', userId: 'g' },
    { displayName: 'Invited', orgRole: 'member' },
    { displayName: 'Mum', orgRole: 'owner', userId: 'm' },
    { displayName: 'Dad', teamRole: 'admin', userId: 'd' },
  ])
  assert.deepEqual(people.map((person) => [person.userId, person.parent]), [['d', true], ['m', true], ['g', false]])
})

test('the Safe documents are its files, newest first, without folders', () => {
  const page = (id: string, kind: string, updatedAt: string, status = 'draft') =>
    ({ deletedAt: null, id, kind, status, updatedAt }) as never
  const listed = safeDocuments([
    page('passport', 'file', '2026-11-01T00:00:00Z'),
    page('policy', 'file', '2026-11-10T00:00:00Z'),
    page('folder', 'folder', '2026-11-12T00:00:00Z'),
    page('old', 'file', '2026-11-12T00:00:00Z', 'archived'),
  ])
  assert.deepEqual(listed.map((entry: { id: string }) => entry.id), ['policy', 'passport'])
})
