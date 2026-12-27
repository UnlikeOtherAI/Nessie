import assert from 'node:assert/strict'
import test from 'node:test'

import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { findModelOption, modelOptionDescription, modelOptionLabel, modelOptionSearchText, modelOptionSubtitle,
} from '../src/components/features/agents/designer/model-options'
import { pickerRowTitle } from '../src/components/features/agents/designer/model-picker-rows'

// Claude Code or Codex on a computer is offered as "{engine} on {computer}",
// spending the owner's own plan at its provider (executor docs/local-cli-engines.md).

await initializeLocalization()

const codex = {
  displayName: 'Codex', model: 'cli:codex', provider: 'local/ollama', providerDisplayName: 'Codex',
  source: 'local' as const, localCliEngine: 'codex' as const, localComputerLabel: 'Mac mini',
  localInferenceHostId: '3f0c8c7e-4d1e-4c55-9a39-2f9d0c4a0b11', localManifestDigest: 'd'.repeat(64),
  contextWindowTokens: 100_000,
}

test('reopening an agent resolves its saved Codex binding without guessing from catalogue order', () => {
  const binding = '71000000-0000-4000-8000-000000000007'
  const saved = { ...codex, localInferenceBindingId: binding }
  const other = { ...codex, localInferenceHostId: '71000000-0000-4000-8000-000000000008',
    localComputerLabel: 'Laptop' }
  for (const choices of [[other, saved], [saved, other]]) {
    assert.equal(findModelOption(choices, codex.model, codex.provider, '', '', '', binding), saved)
    assert.equal(findModelOption(choices, codex.model, codex.provider, '',
      other.localInferenceHostId, other.localManifestDigest, binding), other, 'a new choice takes precedence')
  }
  assert.equal(findModelOption([other], codex.model, codex.provider, '', '', '', binding), undefined)
  assert.equal(findModelOption([codex], codex.model, codex.provider, '', '', '', binding), undefined)
})

test('a CLI engine is named for the computer it runs on and the provider its prompts go to', async () => {
  // The suite shares one i18n instance: a language left behind turns every later file's English into Czech.
  const previous = i18n.language
  try {
    await i18n.changeLanguage('en-US')
    await i18n.loadNamespaces('settingsConnections')
    assert.equal(modelOptionLabel(codex), 'Codex on Mac mini')
    assert.equal(modelOptionSubtitle(codex), 'Your own plan · prompts go to OpenAI')
    assert.equal(modelOptionSubtitle({ ...codex, displayName: 'Claude Code', localCliEngine: 'claude-code' }),
      'Your own plan · prompts go to Anthropic')
    // Two computers offering Codex are two rows, told apart in the list and found by the computer's name.
    const row = (computer: string) => pickerRowTitle(
      { option: { ...codex, localComputerLabel: computer }, tier: null }, (key) => key)
    assert.equal(row('Mac mini'), 'Codex on Mac mini')
    assert.equal(row('Maxis'), 'Codex on Maxis')
    assert.ok(modelOptionSearchText(codex).includes('mac mini'))
    await i18n.changeLanguage('cs')
    await i18n.loadNamespaces('settingsConnections')
    assert.equal(modelOptionLabel(codex), 'Codex na počítači Mac mini')
    // A local-weights model keeps its own name.
    const weights = { ...codex, localCliEngine: undefined, displayName: 'qwen3', model: 'qwen3' }
    assert.equal(modelOptionLabel(weights), 'qwen3')
  } finally { await i18n.changeLanguage(previous) }
})

test('a model on the person’s own computer says where it runs from its code, not the server’s English', () => {
  const weights = { ...codex, localCliEngine: undefined, displayName: 'qwen3', model: 'qwen3:8b',
    description: 'Server words.' }
  const computer = { ...weights, localRuntime: 'nessie_computer' as const }
  assert.equal(modelOptionDescription(computer), i18n.t('localInference.runtime.computer', { ns: 'settingsConnections' }))
  assert.match(modelOptionSubtitle(computer), /Nessie Computer/)
  assert.doesNotMatch(modelOptionSubtitle(computer), /Server words|executor/)
  assert.match(modelOptionDescription({ ...weights, localRuntime: 'nessie_desktop' })!, /Nessie Desktop/)
  // Anything without a code keeps the catalogue's own description.
  assert.equal(modelOptionDescription(weights), 'Server words.')
})
