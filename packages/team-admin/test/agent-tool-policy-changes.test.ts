import assert from 'node:assert/strict'
import test from 'node:test'

import { SYSTEM_TOOL_DEFINITIONS } from '@nessie/runtime'

import {
  AgentToolPolicyError,
  applyOrdinaryToolPolicyChanges,
  mergeGenericAgentToolPolicy,
} from '../src/agent-tool-policy-core.js'

/*
 * `toolPolicyChanges` (updateAgentRecord): the tools a caller names are set on
 * the row read under the policy lock, and every other key is kept. Two callers
 * switching different tools one after the other, as the lock serialises them,
 * each keep the other's change. Plain keys never reach the database.
 */

const tx = new Proxy({}, {
  get: (_target, key) => {
    if (key === 'then') return undefined
    throw new Error(`The policy merge read the database (${String(key)})`)
  },
}) as never

const explicit = SYSTEM_TOOL_DEFINITIONS.find((tool) => tool.requiresExplicitGrant)!.id

/** What `updateAgentRecord` writes for one call, given the row it locked. */
const underLock = async (locked: Record<string, boolean>, changes: Record<string, boolean>) =>
  mergeGenericAgentToolPolicy(tx, locked, await applyOrdinaryToolPolicyChanges(tx, locked, changes))

test('changes to different tools, one after the other under the lock, keep each other', async () => {
  const stored = { [explicit]: true, ordinary_a: true, ordinary_b: false }
  const first = await underLock(stored, { ordinary_c: true })
  const second = await underLock(first, { ordinary_b: true })
  assert.deepEqual(second, { [explicit]: true, ordinary_a: true, ordinary_b: true, ordinary_c: true })
})

test('a change never carries a stale copy of keys it did not name', async () => {
  // The locked row moved on after a caller read it: only the named key comes from the caller.
  const locked = { ordinary_a: false, ordinary_c: true }
  assert.deepEqual(await underLock(locked, { ordinary_b: true }),
    { ordinary_a: false, ordinary_c: true, ordinary_b: true })
})

test('an explicit grant is never a change of ordinary tools', async () => {
  await assert.rejects(() => underLock({ ordinary_a: true }, { [explicit]: true }), AgentToolPolicyError)
})
