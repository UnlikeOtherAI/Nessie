import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  AGENT_PAGE_TABS,
  ASSISTANT_TOOL_TABS,
  agentPageTabs,
  isAssistantToolToggle,
} from '../src/components/features/agents/page/agent-page-tabs.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')

test('the agent page includes Sub-agents while built-ins and temporary workers show only supported tabs', () => {
  assert.deepEqual([...AGENT_PAGE_TABS], [
    'about', 'instructions', 'skills', 'access', 'todos', 'sub-agents', 'schedule', 'activity', 'settings',
  ])
  // Private to-dos remain visible on their owner's built-in agent page.
  assert.deepEqual([...agentPageTabs({ systemManaged: true })], ['about', 'instructions', 'skills', 'access', 'settings'])
  assert.deepEqual([...agentPageTabs({ systemManaged: true, agentKind: 'personal_assistant' })], [
    'about', 'instructions', 'skills', 'access', 'settings', 'todos',
  ])
  assert.deepEqual([...agentPageTabs({ systemManaged: true, systemSlug: 'personal-assistant' })], [
    'about', 'instructions', 'skills', 'access', 'settings', 'todos',
  ])
  assert.deepEqual([...agentPageTabs({ systemManaged: true, systemSlug: 'delivery-manager' })], [
    'about', 'instructions', 'skills', 'access', 'sub-agents', 'settings', 'todos',
  ])
  assert.deepEqual([...agentPageTabs({ systemManaged: false })], [...AGENT_PAGE_TABS])
  assert.equal(agentPageTabs({ systemManaged: false, parentAgentId: 'parent' }).includes('sub-agents'), false)

  const page = readSource('../src/components/features/agents/page/AgentPage.tsx')
  assert.match(page, /useTabParam\('tab', tabs, 'about'\)/)
  assert.match(page, /<TabBar\n\s+ariaLabel=\{t\('tabs\.ariaLabel'\)\}/)
  assert.match(readSource('../src/components/features/agents/page/AgentInstructionsTab.tsx'), /\?tab=todos/)
  assert.match(readSource('../src/components/features/agents/page/AgentActivityTab.tsx'), /\?tab=todos/)
})

test('Instructions and Settings are one form with one reducer and one save', () => {
  const page = readSource('../src/components/features/agents/page/AgentPage.tsx')
  const form = readSource('../src/components/features/agents/page/useAgentConfigForm.ts')
  const instructions = readSource('../src/components/features/agents/page/AgentInstructionsTab.tsx')
  const settings = readSource('../src/components/features/agents/page/AgentSettingsTab.tsx')

  assert.equal(page.match(/useAgentConfigForm\(/g)?.length, 1, 'the page owns one form for every tab')
  assert.equal(form.match(/useAgentDesignerState\(/g)?.length, 1, 'the form owns one designer reducer and draft')
  assert.equal(form.match(/useAgentDesignerBindings\(/g)?.length, 1, 'the form binds that draft once')
  // Each tab renders fields of the page's form, never state of its own.
  assert.match(instructions, /<AgentInstructionsField form=\{form\}/)
  assert.match(instructions, /<AgentMannerFields form=\{form\}/)
  assert.match(settings, /<AgentNameRoleFields form=\{form\}/)
  assert.match(settings, /<AgentModelFields agentId=\{agent\.id\} form=\{form\}/)
  assert.doesNotMatch(instructions + settings, /useState<AgentFormState>|useAgentDesigner(?:State|Bindings)?\(/)
  // One save bar, on the two tabs that hold the form, for someone who manages it.
  assert.equal(page.match(/<AgentSaveBar/g)?.length, 1)
  assert.match(page, /manages && formTab/)
  assert.match(page, /modelOnly && tab === 'settings'/)
})

test('an edit never re-sends a tool policy the Access tab owns', () => {
  const form = readSource('../src/components/features/agents/page/useAgentConfigForm.ts')
  const updateCall = form.slice(form.indexOf('updateAgent.mutateAsync('), form.indexOf('markSaved(state)'))
  assert.doesNotMatch(updateCall, /toolPolicy/)
  // A new agent's tools are part of Create.
  assert.match(form, /toolPolicy: Object\.keys\(toolPolicy\)\.length > 0 \? toolPolicy : undefined/)
})

test('every assistant change lands on the tab that shows its control', () => {
  assert.equal(ASSISTANT_TOOL_TABS.set_name, 'settings')
  assert.equal(ASSISTANT_TOOL_TABS.set_role, 'settings')
  assert.equal(ASSISTANT_TOOL_TABS.set_model, 'settings')
  assert.equal(ASSISTANT_TOOL_TABS.set_system_prompt, 'instructions')
  for (const name of ['toggle_tool', 'batch_toggle_tools', 'set_tool_selection']) {
    assert.equal(ASSISTANT_TOOL_TABS[name], 'access')
    assert.equal(isAssistantToolToggle(name), true)
  }
  assert.equal(isAssistantToolToggle('set_name'), false)
})
