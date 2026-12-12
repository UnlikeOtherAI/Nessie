import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const pathOf = (relativePath: string): string => fileURLToPath(new URL(relativePath, import.meta.url))
const readSource = (relativePath: string): string => readFileSync(pathOf(relativePath), 'utf8')

test('the agent home’s own suggestion is a whole sentence in every language', () => {
  const home = readSource('../src/components/features/agents/conversations/AgentSessionHome.tsx')

  // Pressing a suggestion sends it as the person's first message exactly as it
  // is drawn. An agent's short description is whatever somebody typed, in any
  // language, so neither it nor any other value is put into that sentence.
  assert.match(home, /\? suggestions\.data\.questions : \[t\('home\.starterQuestion'\)\]/)
  assert.doesNotMatch(home, /agent\.role/)

  const locales = readdirSync(pathOf('../src/i18n/locales'))
  assert.equal(locales.length, 7)
  for (const locale of locales) {
    const words = JSON.parse(readSource(`../src/i18n/locales/${locale}/agentConversations.json`)) as {
      home: Record<string, string>
    }
    const starter = words.home.starterQuestion
    assert.ok(starter?.trim(), `${locale} has the question`)
    assert.doesNotMatch(starter, /\{\{/u, `${locale}: the question takes no values`)
  }
})
