import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('New agent offers Create and Advanced through the shared tab bar', () => {
  const flow = readSource('../src/components/features/agents/page/NewAgentFlow.tsx')
  const modes = readSource(
    '../src/components/features/agents/designer/AgentCreationModeTabs.tsx',
  )

  // `create` and `configure` keep their addresses
  // (docs/plans/2026-10-05-agent-setup-modes.md → "New agent").
  assert.match(modes, /CREATION_MODE_VALUES: CreationMode\[\] = \['create', 'configure'\]/)
  assert.match(modes, /label: t\('newAgent\.create'\), title: t\('newAgent\.createTitle'\), value: 'create'/)
  assert.match(modes, /label: t\('newAgent\.advanced'\), title: t\('newAgent\.advancedTitle'\), value: 'configure'/)
  assert.match(modes, /<TabBar/)
  assert.match(modes, /idPrefix="agent-creation-mode"/)
  // The mode is the flow's one strip, in the URL; with none there it is the
  // one the person last used — Create unless that was Advanced.
  assert.ok(flow.includes(
    "useTabParam(\n    'mode', CREATION_MODE_VALUES, setupMode.mode === 'advanced' ? 'configure' : 'create',\n  )",
  ))
  assert.match(flow, /tabs=\{<AgentCreationModeTabs onChange=\{selectMode\} value=\{mode\} \/>\}/)
  assert.match(flow, /rememberSetupMode\(next === 'configure' \? 'advanced' : 'simple'\)/)
})

test('one draft sits above the modes, and the conversation is only in Create', () => {
  const flow = readSource('../src/components/features/agents/page/NewAgentFlow.tsx')

  // The fields carry the fixed ids the assistant's reveal looks up, so they
  // mount only as the mode on screen; the conversation panel only hides.
  assert.match(flow, /\{mode === 'configure' \? \(/)
  assert.match(flow, /hidden=\{mode !== 'create'\}/)
  assert.equal(flow.match(/<DesignerChat/g)?.length, 1)
  assert.doesNotMatch(flow, /DesignerAssistantDock|onContinueInChat|SimpleAgentSetup/)
  // What is missing is the Create button's own title, never a strip above the form.
  assert.doesNotMatch(flow, /form\.blocker \? \(\s*<Notice/)
  assert.equal(
    flow.match(/useAgentConfigForm\(/g)?.length,
    1,
    'the modes must not fork the form reducer or its persisted draft',
  )
  assert.equal(flow.match(/useAgentDesignAssistant\(/g)?.length, 1)
  // The first message drafts the whole agent; which turn it is is structural.
  assert.match(flow, /const first = assistant\.chat\.messages\.length === 0/)
})

test('Advanced is the agent page’s own fields, and Create opens the new agent’s conversation', () => {
  const flow = readSource('../src/components/features/agents/page/NewAgentFlow.tsx')
  const page = readSource('../src/pages/AgentDetailPage.tsx')

  for (const field of ['AgentNameRoleFields', 'AgentModelFields', 'AgentInstructionsField', 'AgentMannerFields', 'NewAgentTools', 'CapabilitySection']) {
    assert.match(flow, new RegExp(`<${field} form=\\{form\\}`), `${field} is the page's own field`)
  }
  // Yes/no settings are switches, visibility included.
  assert.match(flow, /form\.actions\.setVisibility\(shared \? 'team' : 'private'\)/)
  // Create opens the agent's conversation in place of the flow, through the
  // doorway every other surface uses; if that cannot open, the agent's page
  // replaces the flow instead.
  assert.match(page, /const conversation = useAgentDmDoorway\(\)/)
  assert.match(page, /onCreated=\{\(agent\) => conversation\.open\(\n\s+agent\.id,/)
  assert.match(page, /\(\) => void navigate\(`\$\{AGENTS_PATH\}\/\$\{agent\.id\}`, \{ replace: true \}\),/)
  assert.match(page, /\{ replace: true \}\),\n\s+\{ replace: true \},\n\s+\)\}/)
})

test('a new agent’s short description starts empty', () => {
  const designer = readSource('../src/components/features/agents/designer/useAgentDesigner.ts')
  const defaults = designer.slice(designer.indexOf('const DEFAULT_STATE'), designer.indexOf('const reducer'))

  // A word already in the field is a value: what a person types next is added
  // to it, which is how a description came to begin "assistantGroups…". Empty
  // shows the placeholder, and a blank one is still saved as the default.
  assert.match(defaults, /\n  role: '',\n/)
  const form = readSource('../src/components/features/agents/page/useAgentConfigForm.ts')
  assert.match(form, /role: state\.role\.trim\(\) \|\| 'assistant',/)
})

test('the prompt-first tab explains that Configure reviews the inferred draft', () => {
  const chat = readSource('../src/components/features/agents/designer/DesignerChat.tsx')

  assert.match(chat, /t\('designer\.chat\.guidedIntro'\)/)
  assert.match(chat, /t\('designer\.chat\.configureDetails'\)/)
})
