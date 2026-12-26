import assert from 'node:assert/strict'
import test from 'node:test'
import { createCompletedExternalAuthCallbackCache, type PkceStorage } from '@nessie/client-core'
import { completeExternalAuthCallback } from '../src/lib/external-auth-completion.js'
import { createExternalAuthCallbackHub } from '../src/lib/external-auth-callback.js'
import { readPendingExternalAuth } from '../src/lib/pkce.js'
import { envelope, payload, seedPending } from './support/external-auth-completion-fixture.js'

test('callback hub serializes duplicate callbacks and exchanges once', async () => {
  const state = await seedPending({})
  let calls = 0
  const outcomes: string[] = []
  const hub = createExternalAuthCallbackHub(async (callbackEnvelope) => {
    const result = await completeExternalAuthCallback({
      envelope: callbackEnvelope,
      login: async () => {
        calls += 1
        await new Promise((resolve) => setImmediate(resolve))
      },
      recoveryExchange: async () => payload(),
      waitForSessionReady: async () => 'authenticated',
    })
    outcomes.push(result.outcome)
    return result.claimed
  })
  hub.setReady(true)
  await Promise.all([
    hub.handleNativeUrl(`nessie://auth/callback?code=flow&state=${state}`),
    hub.handleNativeUrl(`nessie://auth/callback?code=flow&state=${state}`),
  ])
  assert.equal(calls, 1)
  assert.deepEqual(outcomes, ['completed'])
})

test('a state-less code callback is refused and cannot claim the current or a later flow', async () => {
  let logins = 0
  const hub = createExternalAuthCallbackHub(async (callbackEnvelope) => {
    const result = await completeExternalAuthCallback({
      envelope: callbackEnvelope,
      login: async () => { logins += 1 },
      recoveryExchange: async () => payload(),
      waitForSessionReady: async () => 'authenticated',
    })
    return result.claimed
  })
  hub.setReady(true)
  const stateA = await seedPending({})
  const flowA = readPendingExternalAuth()
  await hub.handleNativeUrl('nessie://auth/callback?code=flow-a')
  assert.equal(logins, 0)
  assert.deepEqual(readPendingExternalAuth(), flowA)

  await hub.handleNativeUrl(`nessie://auth/callback?code=flow-a&state=${stateA}`)
  assert.equal(logins, 1)

  await seedPending({ targetTeam: { organizationId: 'org', teamId: 'team-b' } })
  const flowB = readPendingExternalAuth()
  await hub.handleNativeUrl('nessie://auth/callback?code=flow-a')
  assert.equal(logins, 1)
  assert.deepEqual(readPendingExternalAuth(), flowB)
})

test('lost native ack cannot let a completed callback replay onto the next flow after remount', async () => {
  const sessionEntries = new Map<string, string>()
  const recreateSessionStorage = (): PkceStorage => ({
    getItem: (key) => sessionEntries.get(key) ?? null,
    removeItem: (key) => { sessionEntries.delete(key) },
    setItem: (key, value) => { sessionEntries.set(key, value) },
  })
  let logins = 0
  const completeEnvelope = async (callbackEnvelope: ReturnType<typeof envelope>): Promise<boolean> => {
    const result = await completeExternalAuthCallback({
      envelope: callbackEnvelope,
      login: async () => { logins += 1 },
      recoveryExchange: async () => payload(),
      waitForSessionReady: async () => 'authenticated',
    })
    return result.claimed
  }

  const stateA = await seedPending({})
  const callbackA = `nessie://auth/callback?code=flow-a&state=${stateA}`
  const firstHub = createExternalAuthCallbackHub(
    completeEnvelope,
    createCompletedExternalAuthCallbackCache(recreateSessionStorage()),
  )
  firstHub.setReady(true)
  await firstHub.handleNativeUrl(callbackA)
  assert.equal(logins, 1)
  assert.equal(readPendingExternalAuth(), null)

  // The native delivery ack is lost while the WebView remounts. B may now
  // begin, but the retained A callback (and any state-less code) cannot claim it.
  const stateB = await seedPending({})
  const pendingB = readPendingExternalAuth()
  const recreatedHub = createExternalAuthCallbackHub(
    completeEnvelope,
    createCompletedExternalAuthCallbackCache(recreateSessionStorage()),
  )
  recreatedHub.setReady(true)
  await recreatedHub.handleNativeUrl(callbackA)
  await recreatedHub.handleNativeUrl('nessie://auth/callback?code=flow-a')
  assert.equal(logins, 1)
  assert.deepEqual(readPendingExternalAuth(), pendingB)

  await recreatedHub.handleNativeUrl(`nessie://auth/callback?code=flow-b&state=${stateB}`)
  assert.equal(logins, 2)
  assert.equal(readPendingExternalAuth(), null)
})

test('a recreated hub can finish an interrupted web callback without wedging the intent', async () => {
  const state = await seedPending({})
  let releaseInterrupted: (() => void) | undefined
  const interrupted = new Promise<boolean>((resolve) => { releaseInterrupted = () => resolve(true) })
  const firstHub = createExternalAuthCallbackHub(() => interrupted)
  firstHub.setReady(true)
  void firstHub.handleWebUrl(
    `https://app.example/login?code=flow-a&state=${state}`,
    'https://app.example',
  )
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(readPendingExternalAuth()?.state, state)
  await assert.rejects(seedPending({}), /already in progress/)

  let logins = 0
  const recreatedHub = createExternalAuthCallbackHub(async (callbackEnvelope) => {
    const result = await completeExternalAuthCallback({
      envelope: callbackEnvelope,
      login: async () => { logins += 1 },
      recoveryExchange: async () => payload(),
      waitForSessionReady: async () => 'authenticated',
    })
    return result.claimed
  })
  recreatedHub.setReady(true)
  await recreatedHub.handleWebUrl(
    `https://app.example/login?code=flow-a&state=${state}`,
    'https://app.example',
  )
  assert.equal(logins, 1)
  assert.equal(readPendingExternalAuth(), null)
  await seedPending({})
  assert.ok(readPendingExternalAuth())
  releaseInterrupted?.()
})
