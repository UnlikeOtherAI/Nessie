import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('New agent offers Simple, Advanced and Assistant through the shared tab bar', () => {
  const flow = readSource('../src/components/features/agents/page/NewAgentFlow.tsx')
  const modes = readSource(
    '../src/components/features/agents/designer/AgentCreationModeTabs.tsx',
  )

  // `configure` and `create` keep their addresses; only their names changed
  // (docs/plans/2026-10-05-agent-setup-modes.md → "New agent").
  assert.match(modes, /CREATION_MODE_VALUES: CreationMode\[\] = \['simple', 'configure', 'create'\]/)
  assert.match(modes, /label: t\('newAgent\.simple'\), title: t\('newAgent\.simpleTitle'\), value: 'simple'/)
  assert.match(modes, /label: t\('newAgent\.advanced'\), title: t\('newAgent\.advancedTitle'\), value: 'configure'/)
  assert.match(modes, /label: t\('newAgent\.assistant'\), title: t\('newAgent\.assistantTitle'\), value: 'create'/)
  assert.match(modes, /<TabBar/)
  assert.match(modes, /idPrefix="agent-creation-mode"/)
  // The mode is the flow's one strip, in the URL; with none there it is the
  // setup the person last used — Simple unless that was Advanced.
  assert.match(
    flow,
    /useTabParam\(\n {4}'mode', CREATION_MODE_VALUES, setupMode\.mode === 'advanced' \? 'configure' : 'simple',\n {2}\)/,
  )
  assert.match(flow, /tabs=\{<AgentCreationModeTabs onChange=\{selectMode\} value=\{mode\} \/>\}/)
  // Choosing Simple or Advanced records it; choosing Assistant records nothing.
  assert.match(
    flow,
    /if \(next !== 'create'\) rememberSetupMode\(next === 'configure' \? 'advanced' : 'simple'\)/,
  )
})

test('one draft sits above the modes, and only one of the two forms is mounted', () => {
  const flow = readSource('../src/components/features/agents/page/NewAgentFlow.tsx')

  // The two form panels share the fixed field ids the assistant's reveal looks
  // up, so they never share the page; the conversation panel only hides.
  assert.match(flow, /\{mode === 'simple' \? \(/)
  assert.match(flow, /\{mode === 'configure' \? \(/)
  assert.match(flow, /hidden=\{mode !== 'create'\}/)
  assert.equal(
    flow.match(/useAgentConfigForm\(/g)?.length,
    1,
    'the modes must not fork the form reducer or its persisted draft',
  )
  assert.equal(
    flow.match(/useAgentDesignAssistant\(/g)?.length,
    1,
    'Suggest a setup and the Assistant tab are the page\'s one conversation',
  )
})

test('Configure is the agent page’s own fields, so a new agent opens on the tabs it filled', () => {
  const flow = readSource('../src/components/features/agents/page/NewAgentFlow.tsx')
  const page = readSource('../src/pages/AgentDetailPage.tsx')

  for (const field of ['AgentNameRoleFields', 'AgentVisibilityField', 'AgentModelFields', 'AgentInstructionsField', 'AgentMannerFields', 'NewAgentTools']) {
    assert.match(flow, new RegExp(`<${field} form=\\{form\\}`), `${field} is the page's own field`)
  }
  // Create replaces the flow with the new agent's page, so Back from there
  // lands wherever New agent was pressed.
  assert.match(
    page,
    /onCreated=\{\(agent\) => void navigate\(`\$\{AGENTS_PATH\}\/\$\{agent\.id\}`, \{ replace: true \}\)\}/,
  )
})

test('the prompt-first tab explains that Configure reviews the inferred draft', () => {
  const chat = readSource('../src/components/features/agents/designer/DesignerChat.tsx')

  assert.match(chat, /t\('designer\.chat\.guidedIntro'\)/)
  assert.match(chat, /t\('designer\.chat\.configureDetails'\)/)
})
