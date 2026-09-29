import assert from 'node:assert/strict'
import test from 'node:test'

const React = await import('react')
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { DeploymentModelsTable } = await import(
  '../src/components/features/inference-models/DeploymentModelsTable.js'
)
const { agentsPhrase, modelUsageLabel, unlistedNote } = await import(
  '../src/components/features/inference-models/ModelAgentsDialog.js'
)

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

/**
 * "Still using this model" on Admin › AI models: a model turned off keeps every
 * agent already on it running, so its row says how many still do, and the
 * count opens them. Every count is a doorway; nothing shows a zero; and the
 * list may be shorter than the count only by other people's private agents,
 * which the dialog says in words.
 */

// The table's words are asserted in English, so the catalogue is loaded here
// rather than inherited from whichever file the shared module cache ran first.
const { default: i18n, initializeLocalization } = await import('../src/i18n/i18n.js')
await initializeLocalization()
await i18n.changeLanguage('en-GB')

const row = (fields: Record<string, unknown>) => ({
  agentCount: 0,
  displayName: 'Model',
  enabled: true,
  hasLocalDecision: false,
  model: 'model-a',
  provider: 'svc',
  providerDisplayName: 'Service',
  requestShape: 'chat-completions' as const,
  requestShapes: ['chat-completions' as const],
  ...fields,
})

const render = (
  models: ReturnType<typeof row>[],
  extra: { onRequestShapeChange?: () => void } = {},
) => renderToStaticMarkup(createElement(DeploymentModelsTable, {
  emptyMessage: 'None',
  isLoading: false,
  models,
  onShowAgents: () => undefined,
  onTest: () => undefined,
  onToggle: () => undefined,
  pendingPair: null,
  testingPair: null,
  testResults: {},
  togglePending: false,
  ...extra,
}))

// The request shape appears only where there is something to know: a pair
// served on one shape decides itself (docs/standards/inference-model-availability.md
// → "Request shape"), so it never asks; only a pair served both ways is the
// owner's decision.
test('only a pair served on both shapes gets a select; a Messages-only pair says its shape and a Chat-only pair nothing', () => {
  const messagesOnly = row({ displayName: 'Claude', requestShape: 'anthropic-messages', requestShapes: ['anthropic-messages'] })
  const chatOnly = row({ displayName: 'GPT', model: 'model-b' })
  const both = row({
    displayName: 'Gateway Claude', model: 'model-c', requestShapes: ['chat-completions', 'anthropic-messages'],
  })
  const organisation = render([messagesOnly, chatOnly, both], { onRequestShapeChange: () => undefined })
  assert.equal(organisation.match(/<select/g)?.length, 1, 'one select: the dual-shape pair')
  assert.ok(organisation.includes('How Gateway Claude is reached'))
  assert.equal(organisation.includes('How Claude is reached'), false)
  assert.equal(organisation.match(/Anthropic Messages \(prompt caching\)/g)?.length, 2, 'the quiet line, and the select’s option')
  assert.equal(organisation.includes('Choose how to reach it'), false, 'nothing is ever asked')

  const team = render([messagesOnly, chatOnly, both])
  assert.equal(team.includes('<select'), false, 'a team reads the choice in words')
  assert.ok(team.includes('Reached as'))
})

test('a disabled model says how many agents still run on it; an available one counts them', () => {
  assert.equal(modelUsageLabel({ agentCount: 3, enabled: false }), 'Still used by 3 agents')
  assert.equal(modelUsageLabel({ agentCount: 1, enabled: false }), 'Still used by 1 agent')
  assert.equal(modelUsageLabel({ agentCount: 2, enabled: true }), '2 agents')
  assert.equal(agentsPhrase(1), '1 agent')
})

test('every count is a button that opens its agents, and nothing shows a zero', () => {
  const markup = render([
    row({ agentCount: 3, displayName: 'Retired', enabled: false, model: 'retired' }),
    row({ agentCount: 2, displayName: 'Current', model: 'current' }),
    row({ agentCount: 0, displayName: 'Unused', model: 'unused' }),
  ])
  assert.match(markup, /<button[^>]*type="button"[^>]*>Still used by 3 agents<\/button>/)
  assert.match(markup, /<button[^>]*type="button"[^>]*>2 agents<\/button>/)
  assert.doesNotMatch(markup, /0 agents/)
})

test('the list says what it cannot show: other people’s private agents', () => {
  assert.equal(unlistedNote(0), null)
  assert.equal(unlistedNote(-1), null)
  assert.equal(unlistedNote(1), '1 more is private to its owner, so it isn’t listed here.')
  assert.equal(unlistedNote(4), '4 more are private to their owners, so they aren’t listed here.')
})
