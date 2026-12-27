import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  AGENT_ADVANCED_SURFACES,
  AGENT_PAGE_TABS,
  ASSISTANT_TOOL_TABS,
  RETIRED_AGENT_TABS,
  agentAdvancedSurfaces,
  agentPageTabOf,
  agentPageTabs,
  agentPageViews,
  isAssistantToolToggle,
} from '../src/components/features/agents/page/agent-page-tabs.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')

test('the agent page strip is six tabs, and built-ins and temporary workers show only the supported ones', () => {
  assert.deepEqual([...AGENT_PAGE_TABS], ['about', 'skills', 'todos', 'sub-agents', 'schedule', 'advanced'])
  // Private to-dos remain visible on their owner's built-in agent page.
  assert.deepEqual([...agentPageTabs({ systemManaged: true })], ['about', 'skills', 'advanced'])
  assert.deepEqual([...agentPageTabs({ systemManaged: true, agentKind: 'personal_assistant' })], [
    'about', 'skills', 'todos', 'advanced',
  ])
  assert.deepEqual([...agentPageTabs({ systemManaged: true, systemSlug: 'personal-assistant' })], [
    'about', 'skills', 'todos', 'advanced',
  ])
  assert.deepEqual([...agentPageTabs({ systemManaged: true, systemSlug: 'delivery-manager' })], [
    'about', 'skills', 'todos', 'sub-agents', 'advanced',
  ])
  assert.deepEqual([...agentPageTabs({ systemManaged: false })], [...AGENT_PAGE_TABS])
  assert.equal(agentPageTabs({ systemManaged: false, parentAgentId: 'parent' }).includes('sub-agents'), false)

  const page = readSource('../src/components/features/agents/page/AgentPage.tsx')
  assert.match(page, /useTabParam\('tab', views, 'about', \{ clears: AGENT_TAB_OWNED_PARAMS \}\)/)
  assert.match(page, /<TabBar\n\s+ariaLabel=\{t\('tabs\.ariaLabel'\)\}/)
  // The strip shows Advanced while one of its surfaces is open.
  assert.match(page, /value=\{agentPageTabOf\(view\)\}/)
})

test('built-in Triggers is reachable when this viewer can read a managed source', () => {
  const agent = { systemManaged: true, systemSlug: 'personal-assistant' }
  assert.equal(agentPageViews(agent).includes('schedule'), false)
  assert.deepEqual(agentPageTabs(agent, true), ['about', 'skills', 'todos', 'schedule', 'advanced'])
  assert.equal(agentPageViews(agent, true).includes('schedule'), true)
})

test('Advanced opens surfaces that keep an address of their own, and retired tabs land on About', () => {
  assert.deepEqual([...AGENT_ADVANCED_SURFACES], ['documents', 'memories', 'access', 'activity'])
  assert.deepEqual([...agentAdvancedSurfaces({ systemManaged: false })], [...AGENT_ADVANCED_SURFACES])
  // A built-in agent's documents, memories and activity reads are closed.
  assert.deepEqual([...agentAdvancedSurfaces({ systemManaged: true })], ['access'])
  for (const surface of AGENT_ADVANCED_SURFACES) assert.equal(agentPageTabOf(surface), 'advanced')
  assert.equal(agentPageTabOf('schedule'), 'schedule')

  // Access, Memories and Activity were tabs once, and are still what their address opens.
  const views: readonly string[] = agentPageViews({ systemManaged: false })
  for (const surface of ['access', 'memories', 'activity']) assert.ok(views.includes(surface))
  // Instructions and Settings name nothing now, so `useTabParam` reads them as About,
  // where the instructions, the name and the model are.
  for (const retired of RETIRED_AGENT_TABS) assert.equal(views.includes(retired), false)

  // Each row is a link that replaces, as a tab change does, and the surface owns the way back.
  const advanced = readSource('../src/components/features/agents/page/AgentAdvancedTab.tsx')
  assert.match(advanced, /<SettingsLinkRow\n[\s\S]+?replace\n[\s\S]+?to=\{`\?tab=\$\{surface\}`\}/)
  assert.match(advanced, /priority: LOCAL_BACK_PRIORITY\.agentAdvancedSurface/)
})

test('About is one form with one reducer, saved as it changes', () => {
  const page = readSource('../src/components/features/agents/page/AgentPage.tsx')
  const form = readSource('../src/components/features/agents/page/useAgentConfigForm.ts')
  const about = readSource('../src/components/features/agents/page/AgentAboutTab.tsx')

  assert.equal(page.match(/useAgentConfigForm\(/g)?.length, 1, 'the page owns one form for every tab')
  assert.equal(form.match(/useAgentDesignerState\(/g)?.length, 1, 'the form owns one designer reducer and draft')
  assert.equal(form.match(/useAgentDesignerBindings\(/g)?.length, 1, 'the form binds that draft once')
  // About renders fields of the page's form, never state of its own.
  assert.match(about, /<AgentNameRoleFields form=\{form\}/)
  assert.match(about, /<AgentInstructionsField form=\{form\}/)
  assert.match(about, /<AgentMannerFields form=\{form\}/)
  assert.match(about, /<CapabilitySection agentId=\{agent\.id\} form=\{form\}/)
  assert.match(about, /<AgentModelFields\n\s+agentId=\{agent\.id\}\n\s+form=\{form\}/)
  assert.doesNotMatch(about, /useState<AgentFormState>|useAgentDesigner(?:State|Bindings)?\(/)
  // No Save bar and no leave guard anywhere: About saves as it changes and draws the one save line,
  // and leaving it seals the version its instruction saves were written into.
  assert.doesNotMatch(page, /AgentSaveBar|AgentLeaveGuard|form\.isDirty|skills\.dirty/)
  assert.match(page, /sealInstructions/)
  assert.equal(about.match(/<AgentSaveLine form=\{form\} \/>/g)?.length, 1, 'one save line on the page')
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
  const apply = autosave.slice(autosave.indexOf('apply: () => {'), autosave.indexOf('discard: () => {'))
  assert.match(apply, /beforeProposal\.current = \{\}\s+setProposed\(\[\]\)/)
  assert.match(apply, /commit\(valuesOf\(proposal, latest\.current\.state\), saveAfterRest\)\s+flush\(\)/)
})

test('every assistant change lands on the view that shows its control', () => {
  assert.equal(ASSISTANT_TOOL_TABS.set_name, 'about')
  assert.equal(ASSISTANT_TOOL_TABS.set_role, 'about')
  assert.equal(ASSISTANT_TOOL_TABS.set_model, 'about')
  assert.equal(ASSISTANT_TOOL_TABS.set_system_prompt, 'about')
  for (const name of ['toggle_tool', 'batch_toggle_tools', 'set_tool_selection']) {
    assert.equal(ASSISTANT_TOOL_TABS[name], 'access')
    assert.equal(isAssistantToolToggle(name), true)
  }
  assert.equal(isAssistantToolToggle('set_name'), false)
})

test('About fences only pending instruction fields and sends both reviewed version IDs', () => {
  const about = readSource('../src/components/features/agents/page/AgentAboutTab.tsx')
  const draft = readSource('../src/components/features/agents/page/AgentCoreDrafts.tsx')
  const page = readSource('../src/components/features/agents/page/AgentPage.tsx')
  assert.match(about, /AgentInstructionsField[^>]*pending\?\.files\.some\(file => file\.role === 'identity'/)
  assert.match(about, /AgentMannerFields[^>]*pending\?\.files\.some\(file => file\.role === 'working_rules'/)
  assert.match(about, /canEdit=\{pending\.canEdit && !readOnly\}/)
  assert.match(draft, /if \(!draft \|\| !canEdit\) return/)
  assert.match(draft, /expectedPublishedVersionId, expectedLatestVersionId: draft\.versionId/)
  assert.match(draft, /setChoice\('publish_draft'\)/)
  assert.match(draft, /setChoice\('keep_published'\)/)
  assert.match(page, /instructionsReadable && documents\?\.data\?\.core\?\.state !== 'draft_pending'/)
})
