import assert from 'node:assert/strict'
import test from 'node:test'

import { localCliHostEngine, localCliHostRefusal, localCliRefusalSentence } from '../src/local-cli-engine-host.js'

/**
 * Claude Code or Codex on a computer says which thing stops it, in the order
 * a person fixes it (executor/docs/local-cli-engines.md → "Funding, sharing
 * and errors"): turned off there, paused there, offline, gone, signed out.
 */
const now = new Date('2026-11-08T12:00:00.000Z')
const fresh = new Date(now.getTime() - 5_000)
const model = (state: 'ready' | 'signed_out') => ({
  name: 'cli:claude-code', cliEngine: 'claude-code', cliEngineState: state, capabilities: ['text', 'tools'],
  identitySource: 'owner_configuration', manifestDigest: 'a'.repeat(64), numCtxCap: null, remoteHost: null,
  remoteModel: null, sizeBytes: null, reportedAt: fresh.toISOString(),
})
const host = (overrides: Partial<Parameters<typeof localCliHostRefusal>[0]> = {}) => ({
  cliEngine: 'claude-code', executorId: 'executor', inventory: [model('ready')], inventoryObservedAt: fresh,
  lastSeenAt: fresh, withdrawnAt: null, withdrawnReason: null, ...overrides,
})
const computer = { label: 'Mac mini', ownerPausedAt: null }

test('a ready engine on a live computer can take a turn', () => {
  assert.equal(localCliHostRefusal(host(), computer, 'cli:claude-code', now), null)
})

test('each stop is told apart, and turned off wins over every other', () => {
  assert.equal(localCliHostRefusal(host({ withdrawnAt: now, withdrawnReason: 'switched_off', lastSeenAt: null }),
    computer, 'cli:claude-code', now), 'turned_off')
  assert.equal(localCliHostRefusal(host({ withdrawnAt: now, withdrawnReason: 'signed_out' }), computer,
    'cli:claude-code', now), 'signed_out', 'the computer withdrew it because it signed out')
  assert.equal(localCliHostRefusal(host({ withdrawnAt: now, withdrawnReason: 'not_installed' }), computer,
    'cli:claude-code', now), 'not_installed')
  assert.equal(localCliHostRefusal(host(), { ...computer, ownerPausedAt: now }, 'cli:claude-code', now), 'paused')
  assert.equal(localCliHostRefusal(host({ lastSeenAt: new Date(now.getTime() - 120_000) }), computer,
    'cli:claude-code', now), 'offline')
  assert.equal(localCliHostRefusal(host(), null, 'cli:claude-code', now), 'offline', 'a removed computer')
  assert.equal(localCliHostRefusal(host({ inventory: [] }), computer, 'cli:claude-code', now), 'not_installed')
  assert.equal(localCliHostRefusal(host({ inventory: [model('signed_out')] }), computer, 'cli:claude-code', now),
    'signed_out')
})

test('the sentence names the engine, the computer and the program to run', () => {
  assert.equal(localCliRefusalSentence('signed_out', 'claude-code', 'Mac mini'),
    'Claude Code on Mac mini is signed out. Run `claude` on that computer to sign in')
  assert.equal(localCliRefusalSentence('signed_out', 'codex', 'Maxis'),
    'Codex on Maxis is signed out. Run `codex` on that computer to sign in')
  assert.match(localCliRefusalSentence('turned_off', 'codex', 'Maxis'), /^Codex is turned off on Maxis\./)
  assert.match(localCliRefusalSentence('paused', 'claude-code', 'Mac mini'), /^Mac mini is paused on the computer/)
  assert.equal(localCliHostEngine({ cliEngine: 'gemini' }), null, 'only the two engines the contract names')
})
