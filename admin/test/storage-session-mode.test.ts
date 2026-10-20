import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearStoredToken,
  loadStoredToken,
  loadStoredTokenMode,
  storeToken,
} from '../src/lib/storage'

class MemoryStorage implements Storage {
  readonly values = new Map<string, string>()
  failTokenWrite = false

  get length(): number {
    return this.values.size
  }

  clear(): void {
    this.values.clear()
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  setItem(key: string, value: string): void {
    if (this.failTokenWrite && key === 'nessie.admin.token') {
      throw new Error('simulated storage failure')
    }
    this.values.set(key, value)
  }
}

test('session mode stays token-bound when a partial disk write retains the current document sign-in', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = new MemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })

  try {
    clearStoredToken()
    storage.setItem('nessie.admin.token', 'legacy-token')
    assert.equal(loadStoredTokenMode(), 'renewable')

    storeToken('renewable-token', 'renewable')
    assert.equal(loadStoredTokenMode(), 'renewable')
    storeToken('imported-token', 'imported')
    assert.equal(loadStoredTokenMode(), 'imported')
    storage.setItem('nessie.admin.token', 'different-token')
    assert.equal(loadStoredTokenMode(), 'imported', 'An unmatched disk marker must never make a token renewable')
    storage.setItem('nessie.admin.token', 'imported-token')

    storage.failTokenWrite = true
    storeToken('replacement-token', 'renewable')
    assert.equal(loadStoredToken(), 'replacement-token')
    assert.equal(loadStoredTokenMode(), 'renewable')
    assert.equal(storage.getItem('nessie.admin.token'), 'imported-token')
    assert.equal(JSON.parse(storage.getItem('nessie.admin.token-mode')!).token, 'replacement-token')
  } finally {
    clearStoredToken()
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
