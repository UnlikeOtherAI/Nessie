import assert from 'node:assert/strict'
import test from 'node:test'

import { buildLexicalTsQuery, lexicalCoverageTerms, lexicalWords, parseExactReferences, searchTerms } from '../src/index.js'

// Nothing here detects a language: Czech, German, Cyrillic and a typo take the same path.
test('words in every script survive, lower-cased and composed, as any-of prefixes', () => {
  assert.deepEqual(searchTerms('Opravit  PŘIHLÁŠENÍ'), ['opravit', 'přihlášení'])
  assert.equal(buildLexicalTsQuery('Größe der Rechnung'), 'größe:* | der:* | rechnung:*')
  assert.equal(buildLexicalTsQuery('привет мир'), 'привет:* | мир:*')
  // A decomposed "é" composes to the same word as the precomposed one.
  assert.equal(buildLexicalTsQuery('café'), buildLexicalTsQuery('café'))
  assert.equal(buildLexicalTsQuery('chekout totl'), 'chekout:* | totl:*')
})

test('a query of one word is the same in either mode, and `all` still requires every word', () => {
  assert.equal(buildLexicalTsQuery('invoice'), 'invoice:*')
  assert.equal(buildLexicalTsQuery('invoice', 'all'), 'invoice:*')
  assert.equal(buildLexicalTsQuery('open invoice', 'all'), 'open:* & invoice:*')
})

test('stopwords are kept: no language is detected, the coverage order puts them behind the rest', () => {
  assert.equal(buildLexicalTsQuery('the harbor'), 'the:* | harbor:*')
})

test('the coverage terms and words read back from either spelling', () => {
  assert.deepEqual(lexicalCoverageTerms(buildLexicalTsQuery('Harbor Lantern')), ['harbor:*', 'lantern:*'])
  assert.deepEqual(lexicalCoverageTerms(buildLexicalTsQuery('Harbor Lantern', 'all')), ['harbor:*', 'lantern:*'])
  assert.deepEqual(lexicalWords('harbor:* | lantern:*'), ['harbor', 'lantern'])
  assert.deepEqual(lexicalCoverageTerms(null), [])
})

test('operators and punctuation never reach the tsquery', () => {
  assert.equal(buildLexicalTsQuery("a & b | !c <-> (d):*'"), 'a:* | b:* | c:* | d:*')
  assert.equal(buildLexicalTsQuery('&|!()'), null)
  assert.equal(buildLexicalTsQuery('ENG-2001'), 'eng:* | 2001:*')
})

test('exact references are taken out of the words and kept per kind', () => {
  const parsed = parseExactReferences('see ticket:6a1f document:9c2e@v3 4F6A0A4E-1C2B-4D3E-8F90-0A1B2C3D4E5F now')
  assert.deepEqual(parsed.anyKind, ['4f6a0a4e-1c2b-4d3e-8f90-0a1b2c3d4e5f'])
  assert.deepEqual(parsed.byKind, { ticket: ['6a1f'], document: ['9c2e'] })
  assert.equal(parsed.remainder, 'see now')
  // A kind outside the search is ordinary text, and the old spelling of a kind still parses.
  assert.equal(parseExactReferences('dashboard:42').remainder, 'dashboard:42')
  assert.deepEqual(parseExactReferences('executor:7').byKind, {})
})

test('a pasted Nessie link is parsed as an exact reference for its kind', () => {
  const parsed = parseExactReferences(
    'https://acme.nessie.works/projects/p1/board?task=6a1f /knowledge-base/spaces/s1?pageId=9c2e checkout',
  )
  assert.deepEqual(parsed.byKind, { ticket: ['6a1f'], document: ['9c2e'] })
  assert.equal(parsed.remainder, 'checkout')
  assert.deepEqual(parseExactReferences('/channels/c1/threads/t1/replies/m1').byKind, { message: ['m1'] })
  assert.equal(parseExactReferences('/admin/automations/triggers/tr1').remainder, '/admin/automations/triggers/tr1')
})
