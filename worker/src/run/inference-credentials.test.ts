import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelConfig, ModelProvider } from '@nessie/config'
import { resolveStageApiKey } from './inference-provider.js'

const ledgerConfig = (provider: ModelProvider): ModelConfig => ({
  apiKey: 'nessie-ledger-app-api-key',
  baseUrl: 'https://ledger.unlikeotherai.com/v1',
  backends: [],
  maxTokens: 2048,
  provider,
  temperature: 0.2,
})

test('Ledger routing never forwards provider bindings or direct-provider keys', () => {
  const previous = {
    bound: process.env.TEST_PROVIDER_BINDING,
    kimi: process.env.KIMI_API_KEY,
    openai: process.env.OPENAI_API_KEY,
  }
  process.env.TEST_PROVIDER_BINDING = 'bound-direct-secret'
  process.env.KIMI_API_KEY = 'kimi-direct-secret'
  process.env.OPENAI_API_KEY = 'openai-direct-secret'

  try {
    for (const provider of ['openai', 'kimi', 'deepseek'] as const) {
      assert.equal(
        resolveStageApiKey({
          modelConfig: ledgerConfig(provider),
          runtimeProvider: provider,
        }),
        'nessie-ledger-app-api-key',
      )
    }
  } finally {
    const restore = (name: string, value: string | undefined) => {
      if (value === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = value
      }
    }
    restore('TEST_PROVIDER_BINDING', previous.bound)
    restore('KIMI_API_KEY', previous.kimi)
    restore('OPENAI_API_KEY', previous.openai)
  }
})

test('Ledger routing fails closed when Nessie\'s app API key is absent', () => {
  assert.equal(
    resolveStageApiKey({
      modelConfig: { ...ledgerConfig('openai'), apiKey: undefined },
      runtimeProvider: 'openai',
    }),
    '',
  )
})

test('a provider-record Ledger URL cannot claim a key without a deployment Ledger binding', () => {
  const previous = process.env.TEST_PROVIDER_BINDING
  process.env.TEST_PROVIDER_BINDING = 'bound-direct-secret'

  try {
    assert.equal(
      resolveStageApiKey({
        baseUrl: 'https://ledger.unlikeotherai.com/v1/kimi',
        modelConfig: {
          ...ledgerConfig('kimi'),
          baseUrl: undefined,
        },
        runtimeProvider: 'kimi',
      }),
      '',
    )
  } finally {
    if (previous === undefined) {
      delete process.env.TEST_PROVIDER_BINDING
    } else {
      process.env.TEST_PROVIDER_BINDING = previous
    }
  }
})
