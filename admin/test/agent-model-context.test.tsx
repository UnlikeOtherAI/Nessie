import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { useAgentConfigForm } from '../src/components/features/agents/page/useAgentConfigForm'
import { useLocalModelContext } from '../src/components/features/local-inference/LocalModelContextField'
import type { AgentModelOption, AgentRecord } from '../src/lib/api-client'
import { errorClaimed } from '../src/lib/claimed-errors'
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

test('context refuses invalid counts, owns one error and ignores a late reply after changing computer', async t => {
  const other = { ...local, localInferenceHostId: '22222222-2222-4222-8222-222222222222' }
  const { render, refuseNext, holdNext, sent } = mountAgentModelEditor(t, [local, other])
  const applied: AgentModelOption[] = []
  let field!: ReturnType<typeof useLocalModelContext>
  const mutation = () => field.enter
  const Probe = ({ option }: { option: AgentModelOption }) => {
    field = useLocalModelContext(option, choice => applied.push(choice))
    return null
  }
  await render(<Probe key={local.localInferenceHostId} option={local} />)
  for (const value of ['0', '3.5', '1000001']) {
    await change(() => field.edit(value))
    await change(() => field.save())
  }
  assert.equal(sent.length, 0)
  refuseNext()
  await change(() => field.edit('8192'))
  await change(() => field.save())
  assert.equal(field.value, '8192')
  assert.ok(mutation().isError)
  assert.ok(errorClaimed(mutation().error), 'the inline error supersedes the global toast')
  await change(() => field.edit('16384'))
  assert.equal(mutation().isError, false)
  const finish = holdNext()
  await change(() => field.save())
  assert.equal(mutation().isPending, true)
  await change(() => field.save())
  assert.equal(sent.length, 2, 'a pending save cannot submit twice')
  await render(<Probe key={other.localInferenceHostId} option={other} />)
  assert.equal(field.value, '')
  await change(finish)
  assert.deepEqual(applied, [], 'the old save must not switch the editor back')
  await change(() => field.edit('32768'))
  await change(() => field.save())
  assert.deepEqual(applied, [{ ...other, contextWindowTokens: 32_768, localContextSource: 'entered' }])
  assert.equal(sent[2]!.path, `/api/v1/inference/local/hosts/${other.localInferenceHostId}/model-context`)
  assert.deepEqual(sent[2]!.body, { contextTokens: 32_768, modelName: other.model })
})
