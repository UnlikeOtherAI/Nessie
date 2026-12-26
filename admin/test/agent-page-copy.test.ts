import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  agentPageAssistantContext,
  newAgentAssistantContext,
} from '../src/components/features/agents/page/agent-page-tabs.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

await initializeLocalization()

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('the Design Assistant greets in a sentence on every agent screen', () => {
  const chat = readSource('../src/components/features/agents/designer/DesignerChat.tsx')
  assert.match(chat, /t\('designer\.chat\.pageIntro', pageContext\)/u)
  // The titles stay labels, because the designer prompt lists the screen as
  // "- <title>: <description>"; the article belongs to the greeting.
  const title = (view: Parameters<typeof agentPageAssistantContext>[0]) =>
    agentPageAssistantContext(view, i18n.getFixedT('en-GB', 'agentPage')).title
  assert.equal(title('about'), 'About tab of the agent page')
  // Access is opened from Advanced. The assistant repeats this title, so it must not call it a tab.
  assert.equal(title('access'), 'Access in Advanced on the agent page')
  assert.equal(newAgentAssistantContext(i18n.getFixedT('en-GB', 'agentPage')).title, 'New agent page')
})
