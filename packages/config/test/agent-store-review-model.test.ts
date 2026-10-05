import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { DEFAULT_AGENT_STORE_REVIEW_MODEL, loadConfig } from '../src/index.js'

/**
 * `NESSIE_AGENT_STORE_REVIEW_MODEL` — the deployment's model for the Agent
 * Store's rewrite and judge, written `provider/model`. A value that is not one
 * refuses to start rather than routing every check nowhere.
 */

const EMPTY_DIR = mkdtempSync(`${tmpdir()}/nessie-agent-store-review-model-`)

const load = (env: NodeJS.ProcessEnv) =>
  loadConfig({
    argv: [],
    cwd: EMPTY_DIR,
    env: {
      NESSIE_AUTH_SECRET: 'a'.repeat(64),
      NESSIE_DB_URL: 'postgresql://nessie:nessie@127.0.0.1:5432/nessie',
      ...env,
    },
  })

test('unset, the review model is DeepSeek\'s default model', () => {
  assert.deepEqual(load({}).agentStore.reviewModel, { provider: 'deepseek', model: 'deepseek-v4-flash' })
  assert.deepEqual(load({}).agentStore.reviewModel, DEFAULT_AGENT_STORE_REVIEW_MODEL)
})

test('emptied, the variable is no override', () => {
  assert.deepEqual(load({ NESSIE_AGENT_STORE_REVIEW_MODEL: '' }).agentStore.reviewModel, DEFAULT_AGENT_STORE_REVIEW_MODEL)
})

test('provider/model is split at the first slash, so a model id may carry its own', () => {
  assert.deepEqual(
    load({ NESSIE_AGENT_STORE_REVIEW_MODEL: 'openai/gpt-5-mini' }).agentStore.reviewModel,
    { provider: 'openai', model: 'gpt-5-mini' },
  )
  assert.deepEqual(
    load({ NESSIE_AGENT_STORE_REVIEW_MODEL: 'openrouter/meta-llama/llama-4-scout' }).agentStore.reviewModel,
    { provider: 'openrouter', model: 'meta-llama/llama-4-scout' },
  )
})

test('a value that is not provider/model refuses to load', () => {
  for (const value of ['deepseek', 'deepseek/', '/deepseek-v4-flash', 'deep seek/model', 'deepseek/two words']) {
    assert.throws(() => load({ NESSIE_AGENT_STORE_REVIEW_MODEL: value }), /provider\/model/, value)
  }
})
