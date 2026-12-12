import assert from 'node:assert/strict'
import test from 'node:test'

import { createAuthSessionApi, type SessionPayload } from '../src/auth-session.js'

// A host keeping several signed-in accounts names each cookie-bearing call's
// sign-in with the slot header, and every payload says which slot it came
// from (docs/deployment-modes-and-auth-spec/multiple-accounts.md). The
// single-account behaviour is pinned in auth-session.test.ts and stays
// byte-for-byte what it was.

const SLOT = '0123456789abcdef'
const OTHER = 'fedcba9876543210'
const payload = (token: string): SessionPayload => ({ me: {} as SessionPayload['me'], token })

type Seen = { credentials?: RequestCredentials; method?: string; slot: string | null; url: string }

const recordingFetch = async (
  respond: (url: string) => Response,
  run: (seen: Seen[]) => Promise<void>,
): Promise<void> => {
  const seen: Seen[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    seen.push({
      credentials: init?.credentials,
      method: init?.method,
      slot: new Headers(init?.headers).get('x-nessie-account-slot'),
      url,
    })
    return respond(url)
  }) as typeof fetch
  try {
    await run(seen)
  } finally {
    globalThis.fetch = originalFetch
  }
}

test('every cookie-bearing call names the current slot and reports it back', async () => {
  let current: string | null = SLOT
  const api = createAuthSessionApi('https://api.example.test', { accountSlot: () => current })
  await recordingFetch(() => Response.json({ data: payload('token') }), async (seen) => {
    assert.equal((await api.refresh())?.accountSlot, SLOT)
    assert.equal((await api.refreshWithLocale('cs')).accountSlot, SLOT)
    assert.equal((await api.switchUoaTeam('bearer', { organizationId: 'o', teamId: 't' })).accountSlot, SLOT)
    assert.equal((await api.switchContext('bearer', {
      organizationId: 'o', projectId: 'p', teamId: 't',
    })).accountSlot, SLOT)
    assert.deepEqual(seen.map((entry) => entry.slot), [SLOT, SLOT, SLOT, SLOT])

    // The original cookie sends no header at all, and says so on the payload.
    current = null
    const original = await api.refresh()
    assert.equal(original?.accountSlot, null)
    assert.equal(seen.at(-1)?.slot, null)
  })
})

test('a switch or a new sign-in names its own slot, not the current one', async () => {
  const api = createAuthSessionApi('https://api.example.test', { accountSlot: () => SLOT })
  await recordingFetch(() => Response.json({ data: payload('token') }), async (seen) => {
    assert.equal((await api.refresh({ accountSlot: OTHER }))?.accountSlot, OTHER)
    assert.equal((await api.login({ email: 'a@example.test', password: 'p' }, { accountSlot: OTHER }))
      .accountSlot, OTHER)
    assert.equal((await api.refresh({ accountSlot: null }))?.accountSlot, null)
    assert.deepEqual(seen.map((entry) => entry.slot), [OTHER, OTHER, null])
  })
})

test('a host that manages no slots sends none and gets the server payload untouched', async () => {
  const api = createAuthSessionApi('https://api.example.test')
  await recordingFetch(() => Response.json({ data: payload('token') }), async (seen) => {
    assert.deepEqual(await api.refresh(), payload('token'))
    assert.equal(seen[0]?.slot, null)
  })
})

test('signing out of a named slot sends that slot\'s cookie; the original cookie never goes', async () => {
  let current: string | null = SLOT
  const api = createAuthSessionApi('https://api.example.test', { accountSlot: () => current })
  await recordingFetch(() => new Response(null, { status: 204 }), async (seen) => {
    await api.logout('bearer')
    await api.logout(null, { accountSlot: OTHER })
    current = null
    await api.logout('bearer')
    assert.deepEqual(seen.map((entry) => [entry.method, entry.slot, entry.credentials]), [
      ['DELETE', SLOT, 'include'],
      ['DELETE', OTHER, 'include'],
      ['DELETE', null, 'omit'],
    ])
  })
})

test('the accounts list is one credentialed read of every sign-in', async () => {
  const api = createAuthSessionApi('https://api.example.test', { accountSlot: () => SLOT })
  const accounts = [{ slot: null }, { slot: OTHER }]
  await recordingFetch(() => Response.json({ data: { accounts } }), async (seen) => {
    assert.deepEqual(await api.listAccounts(), accounts)
    assert.equal(seen[0]?.url, 'https://api.example.test/api/auth/accounts')
    assert.equal(seen[0]?.credentials, 'include')
    // Reading the list is about every sign-in, so it names none of them.
    assert.equal(seen[0]?.slot, null)
  })
})

test('confirmed family logout rejects upstream errors and preserves captured slot', async () => {
  const api = createAuthSessionApi('https://api.example.test', { accountSlot: () => SLOT })
  await recordingFetch(() => new Response(JSON.stringify({ error: { code: 'LOGOUT_UNAVAILABLE',
    message: 'Retry logout' } }), { status: 503, headers: { 'content-type': 'application/json' } }), async seen => {
    await assert.rejects(api.logout('source-bearer', { accountSlot: OTHER, requireConfirmation: true }))
    assert.equal(seen[0]?.slot, OTHER)
    assert.equal(seen[0]?.credentials, 'include')
  })
})
