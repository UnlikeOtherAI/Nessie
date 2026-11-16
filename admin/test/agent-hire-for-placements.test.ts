import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import i18n from '../src/i18n/i18n.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

/**
 * Who a new agent works for is chosen with one control wherever an agent is
 * hired: the Agent Store's hire dialog, the draft beside Describe the job and
 * Advanced. A second drawing of the choice — a switch, a pill row, a sentence
 * that only reports it — is the fork this guards against
 * (docs/plans/2026-11-16-hiring-and-head-of-hr.md → "Admin behaviour").
 */
const PLACEMENTS = [
  '../src/components/features/agent-store/InstallListingDialog.tsx',
  '../src/components/features/agents/setup/AgentDraftSummary.tsx',
  '../src/components/features/agents/page/NewAgentFlow.tsx',
]

test('the hire dialog, the draft and Advanced each draw the one picker, once', () => {
  for (const path of PLACEMENTS) {
    const source = readSource(path)
    assert.equal(source.match(/<AgentVisibilityPicker\b/g)?.length, 1, `${path} draws the picker once`)
    assert.match(source, /import \{ AgentVisibilityPicker \} from '[./]+(agents\/)?AgentVisibilityPicker'/)
    // Nothing else sets or reports the choice beside it.
    assert.doesNotMatch(source, /setVisibility\(shared|draft\.(shared|private)|install\.visibility/, path)
  }
  // The picker keeps the stored values; only the words are about hiring.
  const picker = readSource('../src/components/features/agents/AgentVisibilityPicker.tsx')
  assert.match(picker, /label: t\('hireFor\.me'\), value: 'private'/)
  assert.match(picker, /label: t\('hireFor\.team'\), value: 'team'/)
  assert.match(picker, /role="radiogroup"/)
})

test('the picker asks who the agent will work for, by name once it has one', () => {
  const t = i18n.getFixedT('en-GB', 'agents')
  assert.equal(t('hireFor.legend', { name: 'Refund Desk' }), 'Who will Refund Desk work for?')
  assert.equal(t('hireFor.legendUnnamed'), 'Who will it work for?')
  assert.equal(t('hireFor.me'), 'Just me')
  assert.equal(t('hireFor.team'), 'The whole team')
  assert.equal(t('hireFor.teamHelp', { team: 'Customer Support' }),
    'It can work in shared channels in Customer Support. People in those channels can find and message it.')
  assert.equal(t('hireFor.locked'), 'This cannot be changed after hiring.')
})
