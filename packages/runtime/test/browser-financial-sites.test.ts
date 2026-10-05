import assert from 'node:assert/strict'
import test from 'node:test'
import { additiveBrowserFinancialSites, readBrowserFinancialSites } from '../src/browser-financial-sites.js'

test('organisation blocked-site additions cannot be cleared or narrowed by generic settings writes', () => {
  assert.deepEqual(additiveBrowserFinancialSites('organization', ['bank.example'], ['bank.example', 'tax.example']),
    ['bank.example', 'tax.example'])
  for (const value of [null, undefined, [], ['tax.example']]) {
    assert.throws(() => additiveBrowserFinancialSites('organization', ['bank.example'], value), /cannot be removed/)
  }
  for (const scope of ['team', 'user']) {
    assert.throws(() => additiveBrowserFinancialSites(scope, [], ['bank.example']), /organisation settings/)
  }
})

test('site policy accepts domains only and fails closed on malformed persisted values', () => {
  for (const value of [['https://bank.example'], ['*.bank.example'], ['evil/path'], ['Bank.example'], 1]) {
    assert.throws(() => readBrowserFinancialSites(value))
  }
})
