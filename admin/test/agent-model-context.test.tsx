import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { useAgentConfigForm } from '../src/components/features/agents/page/useAgentConfigForm'
import type { AgentModelOption, AgentRecord } from '../src/lib/api-client'
import { mountAgentModelEditor } from './support/agent-model-editor'

const local: AgentModelOption = {
  displayName: 'Mystery 7B', localInferenceHostId: '11111111-1111-4111-8111-111111111111',
  localManifestDigest: 'a'.repeat(64), model: 'mystery:7b', provider: 'local/ollama',
  providerDisplayName: 'Local Ollama', source: 'local',
}
const complete: AgentModelOption = { ...local, contextWindowTokens: 16_384, localContextSource: 'entered' }
const change = (write: () => void) => act(async () => {
  write()
  await new Promise(resolve => setTimeout(resolve, 20))
})

test('an incomplete model stays selected until its context is saved, without blocking other edits', async t => {
  const { render, sent } = mountAgentModelEditor(t, [local])
  const agent = { id: 'agent', name: 'Builder', role: 'assistant', visibility: 'private' } as AgentRecord
  let form!: ReturnType<typeof useAgentConfigForm>
  const Probe = () => {
    form = useAgentConfigForm({ agent })
    return null
  }
  await render(<Probe />)
  await change(() => form.onModelSelect(local))
  assert.equal(form.saveStatus.state, 'idle')
  assert.equal(form.selectedModel?.model, local.model)
  assert.equal(sent.length, 0)
  await change(() => { form.edit.name('Researcher'); form.edit.commitName() })
  assert.deepEqual(sent.map(call => call.body), [{ name: 'Researcher' }])
  assert.equal(form.selectedModel?.model, local.model)

  await change(() => form.onModelSelect({ ...complete, contextEntered: true }))
  assert.equal(form.saveStatus.state, 'saved')
  assert.deepEqual(sent.slice(1), [
    { path: '/api/v1/inference/agents/agent/local-inference/prepare', body: {
      hostId: local.localInferenceHostId, manifestDigest: local.localManifestDigest, modelName: local.model,
    } },
    { path: '/api/v1/agents/agent', body: { localInferenceBindingId: 'binding' } },
  ])
  await change(() => form.onModelSelect(complete))
  assert.equal(sent.length, 3, 'an ordinary reselection has no new context')
  await change(() => form.onModelSelect({ ...complete, contextEntered: true, contextWindowTokens: 32_768 }))
  assert.deepEqual(sent[3], sent[1], 'changing the window refreshes the same model binding')
})

test('a new private agent cannot be created until the selected computer has a context window', async t => {
  const reported: AgentModelOption = { ...complete, model: 'other', localContextSource: 'reported' }
  const { render, sent } = mountAgentModelEditor(t, [local, reported])
  let form!: ReturnType<typeof useAgentConfigForm>
  const Probe = () => {
    form = useAgentConfigForm({ initialVisibility: 'private' })
    return null
  }
  await render(<Probe />)
  await change(() => form.actions.setName('Builder'))
  await change(() => form.onModelSelect(local))
  assert.ok(form.blocker)
  assert.equal(await form.create(), null)
  assert.equal(sent.length, 0)
  await change(() => form.onModelSelect(reported))
  assert.equal(form.blocker, null)
})
