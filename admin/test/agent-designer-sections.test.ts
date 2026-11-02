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
    'about', 'instructions', 'memories', 'skills', 'access', 'todos', 'sub-agents', 'schedule', 'activity', 'settings',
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
  assert.ok(agentPageTabs({ systemManaged: false, parentAgentId: 'parent' }).includes('memories'))

  const page = readSource('../src/components/features/agents/page/AgentPage.tsx')
  assert.match(page, /useTabParam\('tab', tabs, 'about'\)/)
  assert.match(page, /<TabBar\n\s+ariaLabel=\{t\('tabs\.ariaLabel'\)\}/)
  assert.match(readSource('../src/components/features/agents/page/AgentInstructionsTab.tsx'), /\?tab=todos/)
  assert.match(readSource('../src/components/features/agents/page/AgentActivityTab.tsx'), /\?tab=todos/)
})

test('Instructions and Settings are one form with one reducer, saved as it changes', () => {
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
  // No Save bar and no leave guard anywhere: every tab saves as it changes and draws the one save line,
  // and leaving the Instructions tab seals the version its saves were written into.
  assert.doesNotMatch(page, /AgentSaveBar|AgentLeaveGuard|form\.isDirty|skills\.dirty/)
  assert.match(page, /sealInstructions/)
  assert.match(instructions, /<AgentSaveLine form=\{form\} \/>/)
  assert.match(settings, /<AgentSaveLine form=\{form\} \/>/)
  assert.equal(form.match(/useAgentAutosave\(/g)?.length, 1, 'one writer for an existing agent')
})

test('an edit sends only the fields that changed, never a tool policy the Access tab owns', () => {
  const form = readSource('../src/components/features/agents/page/useAgentConfigForm.ts')
  const autosave = readSource('../src/components/features/agents/page/useAgentAutosave.ts')
  const updateCall = autosave.slice(autosave.indexOf('await updateAgent({'), autosave.indexOf('stored.current = { ...stored.current, ...changes }'))
  assert.match(updateCall, /\.\.\.bodyOf\(changes\)/)
  assert.doesNotMatch(autosave, /toolPolicy|todosEnabled/)
  // A new agent's tools are part of Create.
  assert.match(form, /toolPolicy: Object\.keys\(toolPolicy\)\.length > 0 \? toolPolicy : undefined/)
})

test('the Design Assistant proposes changes to an existing agent rather than saving them', () => {
  const assistant = readSource('../src/components/features/agents/page/useAgentDesignAssistant.ts')
  const autosave = readSource('../src/components/features/agents/page/useAgentAutosave.ts')
  assert.match(assistant, /useDesignerChat\(form\.state, form\.assistantActions,/)
  // Its writes only mark the field proposed; Apply is what commits them.
  assert.match(autosave, /dispatch: \(action\) => \{\n\s+propose\(ACTION_FIELDS\[action\.type\]\)/)
  assert.match(autosave, /apply: \(\) => \{\n\s+setProposed\(\[\]\)\n\s+commit\(valuesOf\(proposal\)\)/)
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
