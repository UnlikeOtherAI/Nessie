import assert from 'node:assert/strict'
import test from 'node:test'

import { foldName, matchNamedRows, nameQueryTerms } from '../src/name-search.js'

/**
 * The one name matcher people, agents and projects share
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5): words in
 * any script without case or diacritics, near words only when nothing matched
 * by its words, exact references first, ties by name and then id.
 */

type Row = { id: string; name: string; email?: string }

const ROWS: Row[] = [
  { id: 'a1', name: 'Ada Lovelace', email: 'ada@acme.test' },
  { id: 'b2', name: 'Jiří Dvořák', email: 'jiri@acme.test' },
  { id: 'c3', name: 'Анна Петрова', email: 'anna@acme.test' },
  { id: 'd4', name: 'Ondřej Novák', email: 'ondrej@acme.test' },
  { id: 'e5', name: 'Gisela Groß', email: 'gisela@acme.test' },
  { id: 'f6', name: 'Paweł Łukasz', email: 'pawel@acme.test' },
  { id: 'g7', name: 'Pía Rasmussen', email: 'pia@acme.test' },
  { id: 'h8', name: 'Jana Horká', email: 'hana@acme.test' },
  { id: 'i9', name: 'Dana Smith', email: 'dana@acme.test' },
]

const describe = (row: Row) => ({
  id: row.id,
  fields: [{ field: 'name' as const, text: row.name }, { field: 'email' as const, text: row.email ?? null }],
})
const find = (text: string, exactIds: string[] = [], take = 10, mode: 'any' | 'all' = 'any') =>
  matchNamedRows(ROWS, { text, exactIds }, describe, take, mode)
const ids = (text: string, exactIds: string[] = []) => find(text, exactIds).map((match) => match.row.id)

test('folding drops case and diacritics in any script and keeps the script', () => {
  assert.equal(foldName('Jiří Dvořák'), 'jiri dvorak')
  assert.equal(foldName('Анна Йошкина'), 'анна иошкина')
  assert.equal(foldName('Groß Łukasz Øster'), 'gross lukasz oster')
  assert.deepEqual(nameQueryTerms('person:00000000-0000-4000-8000-000000000001 Pía'), ['pia'])
})

test('Czech, Cyrillic, German and Polish names are found with and without their diacritics', () => {
  assert.deepEqual(ids('jiri'), ['b2'])
  assert.deepEqual(ids('Jiří Dvořák'), ['b2'])
  assert.deepEqual(ids('dvor'), ['b2'])
  assert.deepEqual(ids('анна'), ['c3'])
  assert.deepEqual(ids('Петр'), ['c3'])
  assert.deepEqual(ids('gross'), ['e5'])
  assert.deepEqual(ids('lukasz'), ['f6'])
  assert.deepEqual(ids('pia'), ['g7'])
  // The Cyrillic spelling is not a string match; the Latin email "anna" still matches her in any-word mode.
  assert.deepEqual(ids('anna petrova'), ['c3'])
  assert.deepEqual(find('anna petrova', [], 10, 'all').map((match) => match.row.id), [])
})

test('every word starts a word of the name or the email in all-words mode', () => {
  assert.deepEqual(ids('ada love'), ['a1'])
  assert.deepEqual(find('ada love', [], 10, 'all').map((match) => match.row.id), ['a1'])
  // "acme" matches every email; "ada" gives Ada the fuller coverage in any-word mode.
  assert.deepEqual(ids('ada@acme')[0], 'a1')
  assert.deepEqual(find('ada@acme', [], 10, 'all').map((match) => match.row.id), ['a1'])
  assert.deepEqual(ids('lovelace jiri'), ['a1', 'b2'])
  assert.deepEqual(find('lovelace jiri', [], 10, 'all'), [])
  assert.deepEqual(ids('velace'), [])
})

test('a row matching more distinct words leads, and a row matching none is out', () => {
  const projects = [
    { id: 'harbor', name: 'Harbor', description: null },
    { id: 'full', name: 'Harbor Lantern', description: 'Launch plan' },
    { id: 'lantern', name: 'Lantern', description: null },
    { id: 'other', name: 'Quarterly invoices', description: null },
  ]
  const describeProject = (row: (typeof projects)[number]) => ({
    id: row.id, fields: [{ field: 'name' as const, text: row.name }, { field: 'description' as const, text: row.description }],
  })
  const ranked = matchNamedRows(projects, { text: 'Harbor Lantern readiness', exactIds: [] }, describeProject, 10)
  assert.deepEqual(ranked.map((match) => match.row.id), ['full', 'harbor', 'lantern'])
  const all = matchNamedRows(projects, { text: 'Harbor Lantern readiness', exactIds: [] }, describeProject, 10, 'all')
  assert.deepEqual(all, [])
  const twoWords = matchNamedRows(projects, { text: 'Harbor Lantern', exactIds: [] }, describeProject, 10, 'all')
  assert.deepEqual(twoWords.map((match) => match.row.id), ['full'])
})

test('a misspelt or shortened name is found only when nothing matched by its words', () => {
  assert.deepEqual(ids('Lovelce'), ['a1'])
  assert.deepEqual(ids('ondra'), ['d4'])
  assert.deepEqual(ids('Rasmusen'), ['g7'])
  // "jana" names Jana by her words, so Dana, one letter away, never joins in.
  assert.deepEqual(ids('jana'), ['h8'])
  // A word that names nobody finds both names one letter away, by name.
  assert.deepEqual(ids('xana'), ['i9', 'h8'])
  // Short words have no near matches at all.
  assert.deepEqual(ids('adx'), [])
})

test('the name outranks the email, a whole word outranks a prefix, ties go by name then id', () => {
  const rows: Row[] = [
    { id: 'z9', name: 'Hana Smith', email: 'x@acme.test' },
    { id: 'y8', name: 'Peter Hanak', email: 'y@acme.test' },
    { id: 'x7', name: 'Quinn Doe', email: 'hana@acme.test' },
    { id: 'w6', name: 'Hana Smith', email: 'w@acme.test' },
  ]
  const order = matchNamedRows(rows, { text: 'hana', exactIds: [] }, describe, 10).map((match) => match.row.id)
  assert.deepEqual(order, ['w6', 'z9', 'y8', 'x7'])
})

test('an exact reference leads and is found by its id alone', () => {
  assert.deepEqual(ids('ada', ['G7']), ['g7', 'a1'])
  assert.deepEqual(ids('', ['d4']), ['d4'])
  assert.deepEqual(ids('', ['missing']), [])
  assert.equal(find('', ['d4'])[0]?.exact, true)
})

test('nothing to look for reads nothing and finds nothing', () => {
  assert.deepEqual(find('   '), [])
  assert.deepEqual(find('!!'), [])
})

test('the passage names the field the words are in', () => {
  assert.deepEqual(find('ada')[0]?.passage, { text: 'Ada Lovelace', field: 'name', label: null })
  assert.deepEqual(find('hana')[0]?.passage, { text: 'hana@acme.test', field: 'email', label: null })
  const long = `${'Background on the quarterly planning cycle and its owners. '.repeat(5)}Invoices live here.`
  const [match] = matchNamedRows([{ id: 'p', name: 'Finance', description: long }], { text: 'invoices', exactIds: [] },
    (row) => ({ id: row.id, fields: [{ field: 'name', text: row.name }, { field: 'description', text: row.description }] }),
    5)
  assert.equal(match?.passage?.field, 'description')
  assert.match(match?.passage?.text ?? '', /^….*Invoices live here\.$/)
})

test('at most take rows, best first', () => {
  assert.equal(find('acme', [], 3).length, 3)
})
