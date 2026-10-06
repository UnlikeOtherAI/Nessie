import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const { agentsPhrase, modelUsageLabel, unlistedNote } = await import(
  '../src/components/features/inference-models/ModelAgentsDialog.js'
)
const { inUseSentence } = await import(
  '../src/components/features/inference-models/home/models-home-model.js'
)

/**
 * "Still using this model" on Admin › AI models: a model turned off keeps every
 * agent already on it running, so its row says how many still do, and the
 * count opens them. Every count is a doorway; nothing shows a zero; and the
 * list may be shorter than the count only by other people's private agents,
 * which the dialog says in words.
 */

const copy = {
  'models.inUse_one': '{{count}} agent',
  'models.inUse_other': '{{count}} agents',
  'models.stillUsed_one': '{{count}} agent still uses it',
  'models.stillUsed_other': '{{count}} agents still use it',
} as Record<string, string>
const t = (key: string, options: Record<string, unknown> = {}): string => {
  const count = Number(options.count)
  const template = copy[`${key}_${count === 1 ? 'one' : 'other'}`]
  assert.ok(template, `${key} is a counted key`)
  return template.replace('{{count}}', String(count))
}

test('a disabled model says how many agents still run on it; an available one counts them', () => {
  assert.equal(modelUsageLabel({ agentCount: 3, enabled: false }), 'Still used by 3 agents')
  assert.equal(modelUsageLabel({ agentCount: 1, enabled: false }), 'Still used by 1 agent')
  assert.equal(modelUsageLabel({ agentCount: 2, enabled: true }), '2 agents')
  assert.equal(agentsPhrase(1), '1 agent')
  // The row's own sentence, in the words of the redesigned home.
  assert.equal(inUseSentence({ agentCount: 3, enabled: false }, t), '3 agents still use it')
  assert.equal(inUseSentence({ agentCount: 2, enabled: true }, t), '2 agents')
})

test('every count is a button that opens its agents, and nothing shows a zero', () => {
  // Nothing is drawn for zero, so the column reads as the rows that need care.
  assert.equal(inUseSentence({ agentCount: 0, enabled: true }, t), null)
  assert.equal(inUseSentence({ agentCount: 0, enabled: false }, t), null)
  const home = readFileSync(
    join(process.cwd(), 'src', 'components', 'features', 'inference-models', 'home', 'ModelsHome.tsx'),
    'utf8',
  )
  // The sentence, when there is one, is a button that opens the agents behind the count.
  assert.match(home, /const sentence = inUseSentence\(row, t\)\n\s*return sentence \? \(\n\s*<button/)
  assert.match(home, /onClick=\{\(\) => onShowAgents\(row\)\}/)
  // A pair that is off wears the warning colour, because it is the row that needs care.
  assert.match(home, /row\.enabled \? 'text-\[color:var\(--lnk\)\]'/)
  assert.match(home, /: 'font-medium text-\[color:var\(--warning-text\)\]'/)
})

test('the list says what it cannot show: other people’s private agents', () => {
  assert.equal(unlistedNote(0), null)
  assert.equal(unlistedNote(-1), null)
  assert.equal(unlistedNote(1), '1 more is private to its owner, so it isn’t listed here.')
  assert.equal(unlistedNote(4), '4 more are private to their owners, so they aren’t listed here.')
})
