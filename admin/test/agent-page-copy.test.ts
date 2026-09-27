import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  agentPageAssistantContext,
  newAgentAssistantContext,
} from '../src/components/features/agents/page/agent-page-tabs.js'
import i18n from '../src/i18n/i18n.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('the Design Assistant greets in a sentence on every agent screen', () => {
  const chat = readSource('../src/components/features/agents/designer/DesignerChat.tsx')
  assert.match(chat, /t\('designer\.chat\.pageIntro', pageContext\)/u)
  // The titles stay labels, because the designer prompt lists the screen as
  // "- <title>: <description>"; the article belongs to the greeting.
  assert.equal(agentPageAssistantContext('access', i18n.getFixedT('en-GB', 'agentPage')).title, 'Access tab of the agent page')
  assert.equal(newAgentAssistantContext(i18n.getFixedT('en-GB', 'agentPage')).title, 'New agent page')
})

test('an unconfigured email deployment names each missing setting in its own code span', () => {
  const email = readSource('../src/components/features/agents/AgentEmailSection.tsx')
  // Joining markup into a string printed the `</code>` tags as text.
  assert.doesNotMatch(email, /join\('<\/code>/u)
  assert.match(email, /<code>\{name\}<\/code>/u)
})
