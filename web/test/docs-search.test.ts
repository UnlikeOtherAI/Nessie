import assert from 'node:assert/strict'
import test from 'node:test'

import { searchIndex, type SearchIndex } from '../src/pages/docs-search-index'

const page = (path: string, title: string, kind: 'docs' | 'article', sections: Array<[string | null, string, string]>) => ({
  kind, path, title,
  sections: sections.map(([id, heading, text]) => ({ heading, id, text })),
})

const index: SearchIndex = {
  pages: [
    page('/browsers', 'Agents that use a browser', 'article', [
      [null, 'Agents that use a browser', 'Agents use a browser like anyone else.'],
      ['control', 'Watch it, take over', 'Take control at any moment and hand it back.'],
    ]),
    page('/docs/browsers', 'Work alongside an agent’s browser', 'docs', [
      [null, 'Work alongside an agent’s browser', 'Watch the agent browse from the corner.'],
      ['take-control', 'Take control', 'Press Take control; the agent waits until you hand back.'],
      ['pop-out', 'Pop it out', 'The browser opens in a window of its own.'],
      ['sizes', 'Window sizes', 'Small shows the page alone.'],
      ['secure', 'Passwords', 'Secure entry keeps passwords from the agent.'],
    ]),
    page('/docs/projekty', 'Projekty a nástěnky', 'docs', [
      [null, 'Projekty a nástěnky', 'Nastavení sloupců a tiketů.'],
    ]),
    page('/docs/ja', 'ブラウザ', 'docs', [
      ['b', 'エージェントのブラウザ', 'エージェントがブラウザを操作します。'],
    ]),
  ],
}

test('every word must match, and the closer match ranks first', () => {
  const results = searchIndex(index, 'take control')
  assert.ok(results.length > 0)
  assert.equal(results[0]!.to, '/docs/browsers#take-control')
  assert.ok(results.every((result) => /take|control/i.test(`${result.title} ${result.heading} ${result.snippet}`)))
  assert.deepEqual(searchIndex(index, 'take spreadsheet'), [])
})

test('a docs page outranks an article on a tie, and a page opening links to the page itself', () => {
  // "agent" is in both pages' titles, headings and opening text: a tie.
  const [first] = searchIndex(index, 'agent')
  assert.equal(first!.to, '/docs/browsers')
  assert.equal(first!.heading, null)
})

test('one page contributes at most three sections', () => {
  const results = searchIndex(index, 'the')
  const fromGuide = results.filter((result) => result.to.startsWith('/docs/browsers'))
  assert.ok(fromGuide.length <= 3)
})

test('accents and case do not matter, and unspaced scripts still match', () => {
  assert.equal(searchIndex(index, 'NASTAVENI')[0]?.to, '/docs/projekty')
  assert.equal(searchIndex(index, 'ブラウザ')[0]?.to, '/docs/ja#b')
  assert.deepEqual(searchIndex(index, '   '), [])
})
