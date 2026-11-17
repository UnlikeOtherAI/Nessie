import assert from 'node:assert/strict'
import test from 'node:test'

import { reasoningEffortForAgentEffort } from '@nessie/schemas'

import { applyReasoningDialect } from '../src/inference/connectors/reasoning-dialect.js'

test('an agent\'s effort reaches the connector unchanged, extra high and max included', () => {
  assert.equal(reasoningEffortForAgentEffort('xhigh'), 'xhigh')
  assert.equal(reasoningEffortForAgentEffort('max'), 'max')
  assert.equal(reasoningEffortForAgentEffort('none'), 'none')
})

test('a generic chat endpoint is sent high for extra high and max, which it would reject', () => {
  for (const effort of ['xhigh', 'max']) {
    assert.equal(applyReasoningDialect('openai', { model: 'x', reasoning_effort: effort, stream: true }).reasoning_effort, 'high')
    assert.equal(applyReasoningDialect('dashscope', { model: 'x', reasoning_effort: effort, stream: true }).reasoning_effort, 'high')
  }
  assert.equal(applyReasoningDialect('openai', { model: 'x', reasoning_effort: 'medium', stream: true }).reasoning_effort, 'medium')
})

test('DeepSeek keeps max, which its own chat contract takes', () => {
  assert.equal(applyReasoningDialect('deepseek', { model: 'deepseek-flash', reasoning_effort: 'max', stream: true }).reasoning_effort, 'max')
})
