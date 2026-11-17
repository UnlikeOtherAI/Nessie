import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { agentNeedsAvailability } from '../src/components/features/agents/AgentAvailability'
import { getAgentScope } from '../src/components/shared/agent-scope'
import type { AgentRecord } from '../src/lib/api-client'

const readSource = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const agent = (overrides: Partial<AgentRecord>): AgentRecord =>
  ({ agentKind: 'shared', systemManaged: false, visibility: 'team', ...overrides }) as AgentRecord

test('the pill says who an agent works for: the reader alone, or the whole team', () => {
  assert.equal(getAgentScope(agent({})), 'team')
  assert.equal(getAgentScope(agent({ visibility: 'private' })), 'personal')
  // The Personal Assistant is system-managed too, and still the reader's own.
  assert.equal(getAgentScope(agent({ agentKind: 'personal_assistant', systemManaged: true })), 'personal')
  // An agent every team starts with works for the whole team; there is no built-in tier.
  const pill = (record: AgentRecord) => getAgentScope(record) === 'personal' ? 'private' : 'team'
  assert.equal(pill(agent({ systemManaged: true })), 'team')
  const table = readSource('../src/components/features/agents/AgentsTable.tsx')
  assert.match(table, /<AgentVisibilityPill visibility=\{getAgentScope\(agent\) === 'personal' \? 'private' : 'team'\}/)
})

test('one list: no tabs, a search box the server filters by, and one page read', () => {
  const list = readSource('../src/components/features/agents/AgentsList.tsx')
  assert.doesNotMatch(list, /TabBar|listTab|activeTab/)
  assert.match(list, /testIdPrefix="agents"/)
  assert.match(list, /useDebouncedValue\(query, 200\)\.trim\(\)/)
  assert.match(list, /useAgentList\(search, active\)/)
  assert.match(list, /const active = !useOverlayLayerCovered\(\)/, 'a covered phone list stops reading')
  const queries = readSource('../src/facades/agents/list.ts')
  assert.match(queries, /params: \{ scope: 'all', listTab: 'all', q: search \|\| undefined, projection: 'list-row' \}/,
    'an empty search sends no q, so it is the whole list')
})

test('the list draws availability from its row response', () => {
  assert.equal(agentNeedsAvailability({ provider: 'deepseek/deepseek-flash' }), false)
  assert.equal(agentNeedsAvailability({ provider: 'local/ollama' }), true)
  assert.equal(agentNeedsAvailability({ provider: 'executor/chatgpt' }), true)
  assert.equal(agentNeedsAvailability({ localInferenceBindingId: 'binding' }), true)
  assert.equal(agentNeedsAvailability({ systemManaged: true }), true)
  const table = readSource('../src/components/features/agents/AgentsTable.tsx')
  assert.doesNotMatch(table, /useAgentAvailabilities/)
  assert.match(table, /batched=\{\{ data: agent\.availability/)
  const row = readSource('../src/components/features/agents/AgentAvailability.tsx')
  assert.match(row, /useAgentAvailability\(agentId, !batched && /, 'a batched row asks nothing itself')
})

test('every page reads the agent catalogue once; the default list is a view of it', () => {
  const queries = readSource('../src/facades/agents/queries.ts')
  const useAgents = queries.slice(queries.indexOf('export const useAgents ='), queries.indexOf('/** The detail page'))
  assert.match(useAgents, /queryKey: agentKeys\.allScopes/)
  assert.match(useAgents, /'\/api\/agents\?scope=all'/)
  assert.doesNotMatch(useAgents, /'\/api\/agents'[,)]/, 'no second, default-scope request')
  assert.match(useAgents, /select: visibleAgents/)
})

test('the agent page reads what a tab shows when that tab or fold is open', () => {
  const page = readSource('../src/components/features/agents/page/AgentPage.tsx')
  assert.match(page, /toolCatalogWanted: view === 'access' \|\| assistantAsked/)
  const about = readSource('../src/components/features/agents/page/AgentAboutTab.tsx')
  assert.match(about, /\{optionsOpen \? <AgentTelephoneVoiceSettings/)
  const avatar = readSource('../src/components/features/agents/AgentAvatarQuickEdit.tsx')
  assert.match(avatar, /useScopedSettings\('user', open \? \[SETTING_KEYS\.agentAvatarStyle\] : \[\]\)/)
})
