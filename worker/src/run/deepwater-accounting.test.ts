import assert from 'node:assert/strict'
import test from 'node:test'

import type { LedgerIdentityService } from '@nessie/runtime'

import { buildMcpToolset } from './mcp-toolset.js'
import type { DeepWaterRunBinder } from './deepwater-run-binder.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { currentAllowedGrantFor, makeMcpPrisma, mcpActorContext, type RowSeed } from './mcp-toolset-fixtures.js'
import type { dispatchTool } from './tool-dispatch.js'

const fixture = async (input: {
  toolName?: string
  managed?: boolean
  sign?: LedgerIdentityService['requestHeaders']
  dispatch?: typeof dispatchTool
  replayId?: string
  failDisclosure?: boolean
} = {}) => {
  const toolName = input.toolName ?? 'research_scope_reply'
  const managed = input.managed ?? true
  const seed: RowSeed = {
    id: 'dw-accounting', toolName, scopeType: 'team', scopeId: 'team-1',
    catalogName: 'deep-water', catalogVisibility: managed ? 'public' : 'private',
    integratedProductSlugs: ['deep-water'], credentialRef: 'LEDGER_PROXY_TOKEN', requiresExplicitGrant: true,
    authMethod: 'bearer', authConfig: { method: 'bearer' },
  }
  const events: Record<string, unknown>[] = []
  const signedIds: string[] = []
  const resolvedRefs: string[] = []
  let dispatches = 0
  const sink = createConsumedSourceSink()
  const replayId = input.replayId
  const binder: DeepWaterRunBinder | undefined = replayId ? {
    dispatch: async (_name, _id, args, send) => ({
      result: await send(replayId, args), transportInvoked: true,
    }),
  } : undefined
  const toolset = await buildMcpToolset(
    makeMcpPrisma([{ ...seed, grants: [currentAllowedGrantFor(seed)] }], {
      onConnectorUsage: (data) => { events.push(data) },
      // Shared private bearer connectors require the effective person's own credential.
      ...(!managed ? { credentialOverrideRef: 'private-user-token', credentialOverrideUserId: 'user-1' } : {}),
    }),
    'org-1', null, mcpActorContext(),
    { agentId: 'agent-1', agentKind: 'personal_assistant', channelId: 'channel-1' },
    { organizationId: 'org-1', teamId: 'team-1', userId: 'user-1', actorId: 'agent-1', runId: 'run-1' },
    {
      secretResolver: { resolve: async (ref) => { resolvedRefs.push(ref); return 'test-app-key' } },
      consumedSources: input.failDisclosure
        ? { ...sink, add: () => { throw new Error('disclosure unavailable') } }
        : sink,
      ledgerIdentity: {
        requestHeaders: input.sign ?? (async (_attribution, options) => {
          signedIds.push(options?.toolCallId ?? '')
          return { 'X-Nessie-Context': 'test-context' }
        }),
      },
      dispatchMcpTool: async (args) => {
        dispatches += 1
        return input.dispatch ? input.dispatch(args) : { success: true, output: '{}', raw: {} }
      },
      deepWaterRunBinder: binder,
    },
  )
  return { events, signedIds, resolvedRefs, dispatches: () => dispatches,
    call: (signal?: AbortSignal) => toolset.dispatch(`mcp_${toolName}`, {}, 'logical-call', signal) }
}

test('every managed DeepWater operation records only operational telemetry with the signed logical id', async () => {
  for (const toolName of ['research_scope_start', 'research_scope_reply', 'research_scope_get', 'research_scope_launch',
    'research_status', 'research_report', 'research_list', 'research_cancel']) {
    const f = await fixture({ toolName, replayId: 'persisted-call' })
    const result = await f.call()
    assert.equal(result.success, true, `${toolName}: ${result.output}`)
    assert.equal(f.dispatches(), 1)
    assert.deepEqual(f.signedIds, ['persisted-call'])
    assert.equal(f.events.length, 1)
    assert.deepEqual(f.events[0]?.metadata, {
      metering: 'operational_only', productSlug: 'deep-water', toolCallId: 'persisted-call',
    })
    assert.equal(f.events[0]?.costAmount, null)
    assert.equal(f.events[0]?.costCurrency, null)
    assert.equal(f.events[0]?.units, null, 'control calls never copy provider tokens')
    assert.equal(f.events[0]?.operation, toolName)
    assert.equal(f.events[0]?.runId, 'run-1')
    assert.equal(f.events[0]?.teamId, 'team-1')
  }
})

test('a thrown dispatch and a structured refusal each record one failed operational attempt', async () => {
  for (const dispatch of [
    async () => { throw new Error('connection lost') },
    async () => ({ success: false, output: 'refused', raw: {} }),
  ]) {
    const f = await fixture({ dispatch })
    assert.equal((await f.call()).success, false)
    assert.equal(f.events.length, 1)
    assert.equal(f.events[0]?.success, false)
    assert.equal((f.events[0]?.metadata as Record<string, unknown>).metering, 'operational_only')
  }
})

test('signing failure and cancellation during signing never record a dispatched call', async () => {
  const aborted = new AbortController()
  for (const sign of [
    async () => { throw new Error('identity unavailable') },
    async () => { aborted.abort(); return { 'X-Nessie-Context': 'test-context' } },
  ]) {
    let signingAttempts = 0
    const f = await fixture({ sign: async () => { signingAttempts += 1; return sign() } })
    assert.equal((await f.call(aborted.signal)).success, false)
    assert.equal(signingAttempts, 1, 'the fixture must reach the signer before injecting its failure')
    assert.equal(f.dispatches(), 0)
    assert.equal(f.events.length, 0)
  }
})

test('a private catalog with the same name is not assigned DeepWater metering', async () => {
  const f = await fixture({ managed: false })
  const result = await f.call()
  assert.equal(result.success, true, result.output)
  assert.equal(f.dispatches(), 1)
  assert.deepEqual(f.resolvedRefs, ['private-user-token', 'private-user-token'])
  assert.deepEqual(f.signedIds, [])
  assert.equal(f.events.length, 1)
  assert.deepEqual(f.events[0]?.metadata, { metering: 'billable', toolCallId: 'logical-call' })
})


test('failure after dispatch cannot produce a second usage event or repeat the paid action', async () => {
  const f = await fixture({ failDisclosure: true })
  await assert.rejects(f.call(), /disclosure unavailable/)
  assert.equal(f.dispatches(), 1)
  assert.equal(f.events.length, 1)
})

test('logical retries retain the signed id while counting each transport attempt once', async () => {
  const f = await fixture({ replayId: 'original-call' })
  await f.call()
  await f.call()
  assert.equal(f.dispatches(), 2)
  assert.deepEqual(f.signedIds, ['original-call', 'original-call'])
  assert.equal(f.events.length, 2)
  assert.ok(f.events.every((event) => (event.metadata as Record<string, unknown>).toolCallId === 'original-call'))
})
