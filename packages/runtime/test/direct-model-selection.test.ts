import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveDirectModelSelection } from '../src/inference/model-selection.js'

test('a null built-in model uses the configured route, rather than an invented provider default', () => {
  assert.deepEqual(resolveDirectModelSelection({ model: null, provider: null }, {
    provider: 'deepseek', serviceId: 'openrouter', modelName: 'meta/muse-spark-1.3-contributor',
  }), { provider: 'openrouter', model: 'meta/muse-spark-1.3-contributor' })
})

test('Ledger service and explicit agent selection keep their execution precedence', () => {
  const config = { provider: 'openai', serviceId: 'meta', modelName: 'muse-spark' }
  assert.deepEqual(resolveDirectModelSelection({ model: null, provider: null }, config), {
    provider: 'meta', model: 'muse-spark',
  })
  assert.deepEqual(resolveDirectModelSelection({ model: 'deepseek-v4-flash', provider: 'deepseek' }, config), {
    provider: 'deepseek', model: 'deepseek-v4-flash',
  })
})

test('compiled defaults resolve consistently while arbitrary Ledger routes require a model', () => {
  assert.deepEqual(resolveDirectModelSelection({ model: null, provider: null }, { provider: 'deepseek' }), {
    provider: 'deepseek', model: 'deepseek-v4-flash',
  })
  assert.throws(() => resolveDirectModelSelection({ model: null, provider: null }, {
    provider: 'openai', serviceId: 'meta',
  }), /Direct route meta is missing a model/)
})
