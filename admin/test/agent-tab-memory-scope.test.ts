import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (relativePath: string): string =>
  readFileSync(new URL(`../src/${relativePath}`, import.meta.url), 'utf8')

test('AgentPage clears memoryScope when switching away from the Memories tab to any sibling tab', () => {
  const page = read('components/features/agents/page/AgentPage.tsx')
  assert.match(page, /const AGENT_TAB_OWNED_PARAMS = \['memoryScope'\] as const/)
  assert.match(page, /useTabParam\('tab', views, 'about', \{ clears: AGENT_TAB_OWNED_PARAMS \}\)/)
})
