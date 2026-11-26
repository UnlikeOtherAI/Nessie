import assert from 'node:assert/strict'
import test from 'node:test'

import { createSessionMutationCoordinator, type SessionPayload } from '@nessie/client-core'
import { loadStoredToken, storeAccountSlot, storeToken } from '../src/lib/storage'
import { blockAmbientRefresh, isAmbientRefreshBlocked } from '../src/providers/ambient-refresh-gate'
import {
  applyExplicitSignIn,
  createAmbientRefreshGateHost,
} from '../src/providers/ambient-refresh-gate-host'
import { readStartupSession } from '../src/providers/session-startup'
import { discardOrphanTeamArrival, readIncomingTenantSession } from '../src/lib/tenant-session-handoff'

const SLOT = '0123456789abcdef'

// Installed for one test and put back afterwards: the admin suite shares one
// global across files (`--experimental-test-isolation=none`), and
// `ambient-refresh-gate.test.ts` asserts against a stub of its own.
const withBrowserStorage = async (run: () => Promise<void> | void): Promise<void> => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => { values.delete(key) },
      setItem: (key: string, value: string) => { values.set(key, value) },
    },
  })
  try {
    await run()
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

const sessionPayload = (token: string): SessionPayload => ({
  accountSlot: SLOT,
  me: {} as SessionPayload['me'],
  token,
})

// One provider mount, as far as the startup decision reaches: the gate host
// and the coordinator the provider builds, with the provider's own token
// write as `applySession`.
const mountProvider = () => {
  let refreshCalls = 0
  const gate = createAmbientRefreshGateHost()
  const coordinator = createSessionMutationCoordinator({
    applySession: (payload) => {
      storeToken(payload.token, 'renewable')
      storeAccountSlot(payload.token, payload.accountSlot ?? null)
    },
    clearSession: () => undefined,
    isAmbientRefreshBlocked: gate.isBlocked,
    onTerminalStart: gate.onTerminalStart,
    refresh: async () => {
      refreshCalls += 1
      return sessionPayload('renewed-token')
    },
  })
  return {
    coordinator,
    signIn: (request: () => Promise<SessionPayload>) =>
      applyExplicitSignIn({ ambientRefreshGate: gate, sessionMutations: coordinator }, request),
    get refreshCalls() { return refreshCalls },
  }
}

test('a fenced startup with a usable stored bearer starts signed out and says why', async () => {
  await withBrowserStorage(async () => {
    // What a sign-in that skipped the reopen left behind: a renewable bearer
    // the server still honours, beside the fence of an earlier sign-out.
    storeToken('saved-bearer', 'renewable')
    storeAccountSlot('saved-bearer', SLOT)
    blockAmbientRefresh()

    const startup = readStartupSession()

    // Never `loading`: nothing is going to answer a restore the fence refuses,
    // and the shell would sit on "Loading team…" for good.
    assert.deepEqual(startup, {
      accountSlot: SLOT,
      me: null,
      mode: 'renewable',
      sessionState: 'unauthenticated',
      signedOutReason: 'device-signed-out',
      token: null,
    })
    // Deciding wrote nothing, so React may run the initializer twice.
    assert.equal(loadStoredToken(), 'saved-bearer')
    assert.deepEqual(readStartupSession(), startup)

    // And the fenced mount consumes no refresh cookie on the way.
    const mount = mountProvider()
    await assert.rejects(mount.coordinator.refresh(), /ambient refresh is blocked/)
    await assert.rejects(mount.coordinator.reconcile(), /ambient refresh is blocked/)
    assert.equal(mount.refreshCalls, 0)
  })
})

test('a fenced startup with nothing saved starts signed out and gives no reason', async () => {
  await withBrowserStorage(() => {
    blockAmbientRefresh()

    // Somebody who signed out and came back: the sign-in screen, unexplained.
    assert.deepEqual(readStartupSession(), {
      accountSlot: null,
      me: null,
      mode: 'renewable',
      sessionState: 'unauthenticated',
      signedOutReason: null,
      token: null,
    })
  })
})

test('an unfenced startup keeps its stored bearer and waits for the restore', async () => {
  await withBrowserStorage(() => {
    storeToken('saved-bearer', 'renewable')
    storeAccountSlot('saved-bearer', SLOT)

    assert.deepEqual(readStartupSession(), {
      accountSlot: SLOT,
      me: null,
      mode: 'renewable',
      sessionState: 'loading',
      signedOutReason: null,
      token: 'saved-bearer',
    })
  })
})

test('a Mac update reload restores the selected account beside a stale browser handoff', async () => {
  await withBrowserStorage(() => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
    const location = new URL('https://app.nessie.works/channels/one?tab=chat#nessie-handoff=spent&fragment=message')
    const history = { state: { idx: 2 }, replaceState(state: unknown, _title: string, href: string) {
      assert.equal(state, this.state)
      location.href = href
    } }
    try {
      Object.defineProperty(globalThis, 'window', { configurable: true,
        value: { __nessieDesktopPlatform: 'macos', location, history } })
      storeToken('selected-bearer')
      storeAccountSlot('selected-bearer', SLOT)
      assert.equal(readIncomingTenantSession(location.href), null)
      assert.equal(readStartupSession().token, 'selected-bearer')
      assert.equal(readStartupSession().accountSlot, SLOT)
      discardOrphanTeamArrival()
      assert.equal(location.href, 'https://app.nessie.works/channels/one?tab=chat#message')

      blockAmbientRefresh()
      location.hash = 'nessie-entry=spent'
      assert.equal(readStartupSession().sessionState, 'unauthenticated')
      discardOrphanTeamArrival()
      assert.equal(location.hash, '')
      assert.equal(isAmbientRefreshBlocked(), true)
    } finally {
      if (previous) Object.defineProperty(globalThis, 'window', previous)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })
})

test('an explicit sign-in after a fenced startup restores the ordinary startup', async () => {
  await withBrowserStorage(async () => {
    blockAmbientRefresh()
    assert.equal(readStartupSession().sessionState, 'unauthenticated')

    // Any of them: the login screen, a one-off login code, "Continue as …".
    const mount = mountProvider()
    await mount.signIn(async () => sessionPayload('signed-in-bearer'))
    assert.equal(isAmbientRefreshBlocked(), false)

    // The next page load restores the session that sign-in stored.
    assert.deepEqual(readStartupSession(), {
      accountSlot: SLOT,
      me: null,
      mode: 'renewable',
      sessionState: 'loading',
      signedOutReason: null,
      token: 'signed-in-bearer',
    })
    assert.equal(await mountProvider().coordinator.refresh(), 'renewed-token')
  })
})

test('a sign-in that fails leaves the next startup fenced and signed out', async () => {
  await withBrowserStorage(async () => {
    blockAmbientRefresh()

    const mount = mountProvider()
    await assert.rejects(mount.signIn(async () => {
      throw new Error('This code expired, was renewed, or was already used.')
    }), /code expired/)

    assert.deepEqual(readStartupSession(), {
      accountSlot: null,
      me: null,
      mode: 'renewable',
      sessionState: 'unauthenticated',
      signedOutReason: null,
      token: null,
    })
  })
})

test('an explicit incoming entry withholds the saved bearer and slot even behind an old sign-out fence', async () => {
  await withBrowserStorage(() => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
    try {
      storeToken('unrelated-saved-bearer', 'renewable')
      storeAccountSlot('unrelated-saved-bearer', SLOT)
      blockAmbientRefresh()
      for (const fragment of ['nessie-handoff=proof', 'nessie-entry=selector', 'nessie-entry=']) {
        Object.defineProperty(globalThis, 'window', { configurable: true,
          value: { location: { href: `https://nessie.works/login#${fragment}` } } })
        assert.deepEqual(readStartupSession(), {
          accountSlot: null, me: null, mode: 'renewable', sessionState: 'loading', signedOutReason: null, token: null,
        })
        assert.equal(loadStoredToken(), 'unrelated-saved-bearer', 'reading entry does not mutate the source')
      }
    } finally {
      if (previous) Object.defineProperty(globalThis, 'window', previous)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })
})
