import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentToolCatalog } from '@nessie/team-admin'
import { createDesignerToolCatalog } from '../src/services/designer-tool-catalog.js'

import {
  buildDesignerFormContext,
  buildDesignerSystemPrompt,
  DESIGNER_QUICK_SETUP_DIRECTIVE,
  DESIGNER_TOOLS,
  type DesignerChatInput,
} from '../src/services/designer-prompt.js'

/**
 * The sidebar and the Agent Designer DM are one specialist (D9). These cases
 * pin the parts of that: the persona comes from the blueprint, the tool
 * catalogue from the server's own read of this organisation, and the closing
 * instruction tells the truth about *this* transport — a form nobody has saved.
 */

const formState = (
  overrides: Partial<DesignerChatInput['formState']> = {},
): DesignerChatInput['formState'] => ({
  name: 'Namesday',
  role: 'assistant',
  systemPrompt: '',
  provider: '',
  model: '',
  tools: {},
  ...overrides,
})

const models: DesignerChatInput['availableModels'] = [
  {
    provider: 'openai',
    providerDisplayName: 'OpenAI',
    model: 'gpt-5-mini',
    displayName: 'GPT-5 mini',
    description: 'Fast, cheap chat model.',
  },
  {
    provider: 'kimi',
    providerDisplayName: 'Kimi',
    model: 'kimi-k2',
    displayName: 'Kimi K2',
  },
]

const catalogue: AgentToolCatalog = {
  connectorCount: 1,
  restricted: [
    {
      allowMode: false,
      defaultEnabled: true,
      group: 'Agents & delegation',
      key: 'agent_create',
      kind: 'builtin',
      label: 'Create Agent',
      restriction: 'built_in_specialist_only',
      summary: 'Create a shared agent.',
    },
  ],
  togglable: [
    {
      allowMode: false,
      defaultEnabled: true,
      group: 'Web & research',
      key: 'web_search',
      kind: 'builtin',
      label: 'Web Search',
      summary: 'Search the public web.',
    },
  ],
}

const prompt = (
  overrides: Partial<Parameters<typeof buildDesignerSystemPrompt>[0]> = {},
): string =>
  buildDesignerSystemPrompt({
    webSearchAvailable: true,
    ...overrides,
  })

test('the persona is the blueprint\'s, not a second one written for the sidebar', () => {
  assert.match(prompt(), /You are the Agent Designer/)
  assert.match(prompt(), /Understand the work before you configure anything/)
  assert.doesNotMatch(prompt(), /agent_create|agent_update|agent_design_discover/)
  assert.match(prompt(), /Continue in chat for discovery/)
  assert.match(prompt(), /Only the owner can set sharing/)
  assert.match(prompt(), /switch off Shared with the team[\s\S]*before choosing Create agent/)
  assert.ok(!DESIGNER_TOOLS.some((tool) => /visibility|sharing/.test(tool.function.name)))
})

test('the tool catalogue is the generated one, with policy keys', () => {
  const catalog = createDesignerToolCatalog({ catalogue, executors: null,
    models, webSearchAvailable: true })
  const guide = catalog.execute({ action: 'open', capabilityId: 'agent-tool-options' }).output
  assert.match(guide, /web_search/)
  assert.match(guide, /Policy default: on/)
  assert.match(guide, /agent_create/)
  assert.doesNotMatch(prompt(), /agent_create — reserved/)
})

test('the model catalogue renders as exact provider/model pairs', () => {
  const catalog = createDesignerToolCatalog({ catalogue, executors: null,
    models, webSearchAvailable: true })
  const guide = catalog.execute({ action: 'open', capabilityId: 'available-models' }).output
  assert.match(guide, /openai:gpt-5-mini/)
  assert.match(guide, /kimi:kimi-k2/)
})

test('an unavailable catalogue tells the model to leave the field alone', () => {
  const catalog = createDesignerToolCatalog({ catalogue, executors: null,
    models: [], webSearchAvailable: true })
  assert.match(catalog.execute({ action: 'open', capabilityId: 'available-models' }).output,
    /Leave provider and model unchanged/)
})

test('the prompt states the selected model so it is not reset needlessly', () => {
  const rendered = buildDesignerFormContext({
    formState: formState({ model: 'kimi-k2', provider: 'kimi' }),
  })

  assert.match(rendered, /- Model: kimi-k2 \(provider kimi\)/)
})

test('an empty model reads as the blocker it is', () => {
  assert.match(buildDesignerFormContext({ formState: formState() }), /- Model: \(none selected/)
})

test('the sidebar never claims it created an agent', () => {
  const rendered = prompt()
  assert.match(rendered, /filling in the form in front of the person/)
  assert.match(rendered, /never say an agent has been created or changed/)
})

test('an unconfigured web search is stated rather than silently missing', () => {
  assert.match(
    prompt({ webSearchAvailable: false }),
    /web_search is not configured on this deployment/,
  )
  assert.match(prompt({ webSearchAvailable: true }), /web_search is available/)
})

test('set_model is declared, and takes both fields together', () => {
  const setModel = DESIGNER_TOOLS.find(
    (tool) => tool.function.name === 'set_model',
  )

  assert.ok(setModel, 'the designer can set a model')
  assert.deepEqual(setModel.function.parameters['required'], [
    'model',
    'provider',
  ])
})

test('the current designer page limits the assistant to controls a person can reach', () => {
  const rendered = buildDesignerFormContext({
    formState: formState(),
    pageContext: {
      title: 'Tools',
      description: 'Review and change this agent’s tool access.',
      actions: ['enable or disable tools, then save the changes'],
    },
  })

  assert.match(rendered, /Current page:/)
  assert.match(rendered, /- Tools: Review and change this agent’s tool access\./)
  assert.match(
    rendered,
    /Controls available on this page: enable or disable tools, then save the changes/,
  )
  assert.match(
    prompt(),
    /Only call a control-changing tool when[\s\S]*current page lists that/,
  )
})

/**
 * Simple setup's "Suggest a setup" is a mode the screen is in. The directive
 * rides on the flag alone: the same description without it adds nothing, and
 * nothing in the message can switch it on.
 */
test('the quick-setup directive is added only when the client says it is in Simple setup', () => {
  const plain = prompt()
  assert.equal(plain.includes(DESIGNER_QUICK_SETUP_DIRECTIVE), false)
  assert.doesNotMatch(plain, /Simple setup/)
  assert.equal(prompt({ quickSetup: false }).includes(DESIGNER_QUICK_SETUP_DIRECTIVE), false)

  const quick = prompt({ quickSetup: true })
  assert.ok(quick.endsWith(DESIGNER_QUICK_SETUP_DIRECTIVE), 'the directive closes this turn’s instructions')
  assert.ok(quick.startsWith(plain), 'everything else is the ordinary prompt, unchanged')
})

test('the quick-setup directive asks for the whole draft, the cheapest capable model and the web question', () => {
  const directive = DESIGNER_QUICK_SETUP_DIRECTIVE.replace(/\s+/g, ' ')
  assert.match(directive, /without asking a question unless the description is unusable/)
  assert.match(directive, /Set a short name and a role, and write the agent's instructions/)
  assert.match(directive, /lowest offered model that can do the work/)
  assert.match(directive, /cheapest first/)
  assert.match(directive,
    /web_search, web_fetch and http_fetch on only if the work needs public or current information/)
  assert.match(directive, /Change no other tool/)
  assert.match(directive, /at most two sentences what you chose and why/)
})
