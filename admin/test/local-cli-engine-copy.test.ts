import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentAvailabilityView } from '@nessie/schemas'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { agentAvailabilityLabel } from '../src/components/features/agents/agent-availability-label'
import { modelOptionLabel, modelOptionSubtitle } from '../src/components/features/agents/designer/model-options'

/**
 * Claude Code or Codex on a computer, in each of the seven languages: the
 * availability badge says turned off, signed out or paused on the computer
 * with the engine and computer named, offers no Settings repair for those,
 * and the picker never shows the raw `cli:` model id.
 */
await initializeLocalization()

const view = (availability: AgentAvailabilityView['availability'], reason: AgentAvailabilityView['reason'],
  modelName = 'cli:claude-code'): AgentAvailabilityView => ({ availability, reason, revision: 1,
  serverTime: new Date().toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString(),
  inference: { provider: 'local/ollama', source: { kind: 'local_weights' },
    hostId: '00000000-0000-4000-8000-000000000001', executorId: null, computerLabel: 'Mac mini', modelName } })

const LANGUAGES = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it'] as const

test('the badge names the engine, the computer and the stop in every language', async () => {
  const previous = i18n.language
  try {
    for (const language of LANGUAGES) {
      await i18n.changeLanguage(language)
      const t = i18n.getFixedT(language, 'agents')
      for (const [state, reason] of [['offline', 'turned_off'], ['offline', 'signed_out'], ['offline', 'paused'],
        ['offline', 'model_missing'], ['online', 'ready'], ['online', 'busy'], ['offline', 'offline']] as const) {
        const { label, fixedOnComputer } = agentAvailabilityLabel({ state, value: view(state, reason),
          provider: 'local/ollama' }, t)
        assert.doesNotMatch(label, /availability\.|\{\{/, `${language} ${reason}: ${label}`)
        assert.equal(fixedOnComputer, ['turned_off', 'signed_out', 'paused', 'model_missing'].includes(reason),
          `${language} ${reason}`)
        if (reason !== 'paused') assert.match(label, /Mac mini/, `${language} ${reason}: ${label}`)
        if (['turned_off', 'signed_out', 'model_missing', 'ready', 'busy'].includes(reason)) {
          assert.match(label, /Claude Code/, `${language} ${reason}: ${label}`)
        }
        if (reason === 'signed_out') assert.match(label, /claude/, 'names the program to run')
      }
    }
  } finally {
    await i18n.changeLanguage(previous)
  }
})

test('an ordinary local model keeps its own words', async () => {
  const t = i18n.getFixedT('en-GB', 'agents')
  await i18n.changeLanguage('en-GB')
  const ordinary = agentAvailabilityLabel({ state: 'offline', value: view('offline', 'offline', 'gemma4:12b'),
    provider: 'local/ollama' }, t)
  assert.deepEqual([ordinary.label, ordinary.fixedOnComputer], ['Local model offline', false])
  const codex = agentAvailabilityLabel({ state: 'offline', value: view('offline', 'turned_off', 'cli:codex'),
    provider: 'local/ollama' }, t)
  assert.equal(codex.label, 'Codex turned off on Mac mini')
  const gone = agentAvailabilityLabel({ state: 'offline', value: view('offline', 'model_missing', 'cli:codex'),
    provider: 'local/ollama' }, t)
  assert.equal(gone.label, 'Codex not installed on Mac mini')
})

test('the picker reads "Claude Code on Mac mini" in every language and says where prompts go', async () => {
  const option = { displayName: 'Claude Code', model: 'cli:claude-code', provider: 'local/ollama',
    providerDisplayName: 'Claude Code', source: 'local' as const, localCliEngine: 'claude-code' as const,
    localComputerLabel: 'Mac mini', localInferenceHostId: '00000000-0000-4000-8000-000000000001',
    localManifestDigest: 'a'.repeat(64), contextWindowTokens: 100_000 }
  for (const language of LANGUAGES) {
    await i18n.changeLanguage(language)
    const t = i18n.getFixedT(language, 'modelTiers')
    const label = modelOptionLabel(option, t)
    assert.match(label, /^Claude Code .*Mac mini$/, `${language}: ${label}`)
    assert.doesNotMatch(label, /cli:/)
    assert.match(modelOptionSubtitle(option, t), /Anthropic/, language)
    assert.match(modelOptionSubtitle({ ...option, selectionDisabled: true }, t), /claude/, language)
  }
  await i18n.changeLanguage('en-GB')
})
