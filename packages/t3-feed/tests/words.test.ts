import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { wordsFor } from '../src/index'
import { fill, phrases } from '../upstream/t3.js'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const english = read('../upstream/words/en.json') as string[]

test('Czech and Italian say everything T3 can say', () => {
  for (const locale of ['cs', 'it']) {
    const words = read(`../words/${locale}.json`) as Record<string, unknown>
    assert.deepEqual(english.filter((message) => !(message in words)), [], locale)
    assert.deepEqual(Object.keys(words).filter((message) => !english.includes(message)), [], locale)
  }
})

test('a translation names only values its English message has', () => {
  const values = (node: unknown): string[] => {
    if (!Array.isArray(node)) return []
    if (node.length === 1 && typeof node[0] === 'string') return [node[0]]
    if (node[1] === 'plural' || node[1] === 'select') {
      return [String(node[0]), ...Object.values(node[2] as object).flatMap(values)]
    }
    return node.flatMap(values)
  }
  for (const locale of ['cs', 'it']) {
    const words = read(`../words/${locale}.json`) as Record<string, unknown>
    for (const message of english) {
      const known = new Set(values(JSON.parse(message)))
      assert.deepEqual(values(words[message]).filter((name) => !known.has(name)), [], `${locale} ${message}`)
    }
  }
})

test('Czech counts have three forms', async () => {
  const { say } = await wordsFor('cs')
  assert.deepEqual([1, 3, 5].map((count) => say(phrases.agents(count))), ['1 agent', '3 agenti', '5 agentů'])
  assert.equal(fill(phrases.agents(2)), '2 agents')
})
