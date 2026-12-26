import assert from 'node:assert/strict'
import test from 'node:test'

import { readPendingExternalAuth } from '../src/pkce.js'

test('readPendingExternalAuth rejects unsafe successPath values', () => {
  const store = new Map<string, string>()
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  }
  const key = 'nessie.pendingExternalAuth'
  for (const unsafe of ['https://attacker.example/steal', '//attacker.example/steal', '/\\attacker.example']) {
    store.set(key, JSON.stringify({
      codeVerifier: 'v'.repeat(43),
      providerId: 'uoa',
      state: 's'.repeat(32),
      successPath: unsafe,
    }))
    assert.equal(readPendingExternalAuth(storage), null)
    assert.equal(store.has(key), false)
  }

  store.set(key, JSON.stringify({
    codeVerifier: 'v'.repeat(43),
    providerId: 'uoa',
    state: 's'.repeat(32),
    successPath: '/admin/home',
  }))
  assert.equal(readPendingExternalAuth(storage)?.successPath, '/admin/home')
})
