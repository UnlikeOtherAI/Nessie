import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentToolCatalog } from '@nessie/team-admin'
import { createDesignerToolCatalog } from '../src/services/designer-tool-catalog.js'

import {
  buildDesignerSystemPrompt,
  designerQuickSetupDirective,
  quickSetupWebToolKeys,
  DESIGNER_TOOLS,
  type DesignerChatInput,
} from '../src/services/designer-prompt.js'

/**
 * The sidebar and the Agent Designer DM are one specialist (D9). These cases
 * pin the parts of that: the persona comes from the blueprint, the tool
 * catalogue from the server's own read of this organisation, and the closing
 * instruction tells the truth about *this* transport — a form nobody has saved.
 */

const organizationId = '00000000-0000-4000-8000-000000000001'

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
    availableModels: models,
    catalogue,
    executors: null,
    formState: formState(),
    organizationId,
    webSearchAvailable: true,
    ...overrides,
  })

test('the persona is the blueprint\'s, not a second one written for the sidebar', () => {
  assert.match(prompt(), /You are the Agent Designer/)
  assert.match(prompt(), /Understand the work before you configure anything/)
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
  const rendered = prompt({
    formState: formState({ model: 'kimi-k2', provider: 'kimi' }),
  })

  assert.match(rendered, /- Model: kimi-k2 \(provider kimi\)/)
})

test('an empty model reads as the blocker it is', () => {
  assert.match(prompt(), /- Model: \(none selected/)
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
  const rendered = prompt({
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
    rendered,
    /Only call a control-changing tool when[\s\S]*current page lists that/,
  )
})

/**
 * Simple setup's "Suggest a setup" is a mode the screen is in. The directive
 * rides on the flag alone: the same description without it adds nothing, and
 * nothing in the message can switch it on.
 */
test('the quick-setup directive is added only when the client says it is in Simple setup', () => {
  const directive = designerQuickSetupDirective(quickSetupWebToolKeys(catalogue))
  const plain = prompt()
  assert.equal(plain.includes(directive), false)
  assert.doesNotMatch(plain, /Simple setup/)
  assert.equal(prompt({ quickSetup: false }).includes(directive), false)

  const quick = prompt({ quickSetup: true })
  assert.ok(quick.endsWith(directive), 'the directive closes this turn’s instructions')
  assert.ok(quick.startsWith(plain), 'everything else is the ordinary prompt, unchanged')
})

/**
 * The web question is the catalogue's own `web` category, as the admin's
 * switch reads it. A hand-kept list here would drift the day a web tool is
 * added or renamed, with the browser suite still green.
 */
test('the web tools the directive names are the catalogue\u2019s ordinary web builtins', () => {
  const entry = (key: string, group: string, extra: Partial<AgentToolCatalog['togglable'][number]> = {}) => ({
    allowMode: false, defaultEnabled: true, group, key, kind: 'builtin' as const, label: key, summary: key, ...extra,
  })
  const keys = quickSetupWebToolKeys({
    connectorCount: 0,
    restricted: [],
    togglable: [
      entry('web_search', 'Web & research'),
      entry('page_reader', 'Web & research'),
      // An explicit-grant web tool is somebody's deliberate decision, not the switch's.
      entry('deep_research', 'Web & research', { allowMode: true, defaultEnabled: false }),
      entry('kb_search', 'Knowledge base'),
      entry('crawler', 'Web & research', { kind: 'connector' }),
    ],
  })
  assert.deepEqual(keys, ['page_reader', 'web_search'])
  assert.match(designerQuickSetupDirective(keys).replace(/\s+/g, ' '), /exactly these tools: page_reader, web_search\./)
  assert.match(designerQuickSetupDirective([]), /offers no web tools to switch\. Change no tool\./)
})

test('the quick-setup directive asks for the whole draft, the cheapest capable model and the web question', () => {
  const directive = designerQuickSetupDirective(['http_fetch', 'web_fetch', 'web_search']).replace(/\s+/g, ' ')
  assert.match(directive, /without asking a question unless the description is unusable/)
  assert.match(directive, /Set a short name and a role, and write the agent's instructions/)
  assert.match(directive, /lowest offered model that can do the work/)
  assert.match(directive, /cheapest first/)
  assert.match(directive, /exactly these tools: http_fetch, web_fetch, web_search\./)
  assert.match(directive, /all of them on only if the work needs public or current information/)
  assert.match(directive, /Change no other tool/)
  assert.match(directive, /at most two sentences what you chose and why/)
})
