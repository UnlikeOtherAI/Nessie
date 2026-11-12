import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { loadConfig } from '../src/config-loader.js'
import { DEFAULT_MODEL_BASE_URLS, sameModelOrigin } from '../src/model-destination.js'

test('legacy vendor keys bind to canonical origins after all config layers resolve', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'nessie-model-destination-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const vendorKeys = { openai: 'OPENAI_API_KEY', deepseek: 'DEEPSEEK_API_KEY', kimi: 'KIMI_API_KEY' }
  for (const provider of ['openai', 'deepseek', 'kimi'] as const) {
    const env = { NESSIE_MODEL_PROVIDER: provider, [vendorKeys[provider]]: 'vendor-sentinel' }
    assert.equal(loadConfig({ cwd, argv: [], env }).model.apiKey, 'vendor-sentinel')
    assert.equal(loadConfig({ cwd, argv: [], env: {
      ...env, NESSIE_MODEL_BASE_URL: `${DEFAULT_MODEL_BASE_URLS[provider]}/another-adapter`,
    } }).model.apiKey, 'vendor-sentinel')

    for (const baseUrl of ['https://custom.example/v1', 'http://api.openai.com/v1', 'https://api.openai.com:444/v1']) {
      assert.equal(loadConfig({ cwd, argv: [], env: {
        ...env, NESSIE_MODEL_BASE_URL: baseUrl,
      } }).model.apiKey, undefined)
      assert.equal(loadConfig({ cwd, argv: [`--model.baseUrl=${baseUrl}`], env }).model.apiKey, undefined)
      writeFileSync(join(cwd, 'nessie.config.json'), JSON.stringify({ model: { baseUrl } }))
      assert.equal(loadConfig({ cwd, argv: [], env }).model.apiKey, undefined)
      writeFileSync(join(cwd, 'nessie.config.json'), '{}')
    }
    assert.equal(loadConfig({ cwd, argv: [], env: {
      ...env, NESSIE_MODEL_BASE_URL: 'https://custom.example/v1', NESSIE_MODEL_API_KEY: 'custom-sentinel',
    } }).model.apiKey, 'custom-sentinel')
  }
})

test('an explicit config-file URL/key pair is not overwritten by a canonical vendor env key', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'nessie-model-pair-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'nessie.config.json'), JSON.stringify({ model: {
    provider: 'openai', baseUrl: 'https://custom.example/v1', apiKey: 'custom-sentinel',
  } }))
  const config = loadConfig({ cwd, argv: [], env: { OPENAI_API_KEY: 'vendor-sentinel' } })
  assert.equal(config.model.apiKey, 'custom-sentinel')
})

test('credential origin equality rejects missing, malformed, credential-bearing and changed origins', () => {
  for (const target of [undefined, 'invalid', 'file:///etc/passwd', 'https://user@api.openai.com/v1',
    'http://api.openai.com/v1', 'https://api.openai.com:444/v1', 'https://api.openai.com.evil.example/v1']) {
    assert.equal(sameModelOrigin(target, DEFAULT_MODEL_BASE_URLS.openai), false)
  }
  assert.equal(sameModelOrigin('https://API.OPENAI.COM:443/v1/other', DEFAULT_MODEL_BASE_URLS.openai), true)
})
