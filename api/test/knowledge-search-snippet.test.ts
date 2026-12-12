import assert from 'node:assert/strict'
import test from 'node:test'
import { knowledgeVersionCaption, publishedKnowledgeText } from '@nessie/knowledge'
import { publishedKnowledgeSnippet } from '../src/services/knowledge-search-snippet.js'

test('search quotes the published text across lines and only the API caps it at 280 characters', () => {
  const first = 'a'.repeat(150)
  const second = 'b'.repeat(180)
  const body = '<strong>' + first + '</strong>\n' + second
  const page = { publishedVersion: { body }, latestVersion: { body: 'draft only' } }
  assert.equal(knowledgeVersionCaption(body), first.slice(0, 120))
  assert.equal(publishedKnowledgeText(page), first + '\n' + second)
  assert.equal(publishedKnowledgeSnippet(page), first + '\n' + second.slice(0, 129))
})

test('a missing publication or body never falls back to a draft', () => {
  const latestVersion = { body: 'private draft' }
  for (const publishedVersion of [null, { body: null }]) {
    const page = { latestVersion, publishedVersion }
    assert.equal(publishedKnowledgeText(page), '')
    assert.equal(publishedKnowledgeSnippet(page), '')
  }
})
