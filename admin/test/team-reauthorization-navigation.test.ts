import assert from 'node:assert/strict'
import test from 'node:test'

import { startExternalSignIn, startTeamSwitchReauthorization } from '../src/lib/external-auth.js'
import { configureTeamPath } from '../src/lib/team-path.js'
import { clearStoredToken, storeToken } from '../src/lib/storage.js'

test('tenant reauthorization carries its intent and stops when its launching account changes', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const previousFetch = globalThis.fetch
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const navigations: string[] = []
  const requests: string[] = []
  let current = true
  let retireAt: 'address' | 'handoff' | null = null
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: { origin: 'https://source.nessie.test', pathname: '/source/channels', search: '',
      href: 'https://source.nessie.test/source/channels', assign: (url: string) => navigations.push(url) },
    sessionStorage: storage,
  } })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  configureTeamPath('/source', 'https://nessie.test')
  storeToken('fixture-source-bearer')
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), 'https://api.nessie.test')
    requests.push(url.pathname)
    if (url.pathname === '/api/hosts/address') {
      assert.equal(url.searchParams.get('teamId'), 'target')
      if (retireAt === 'address') current = false
      return Response.json({ data: { url: 'https://target.nessie.test/design' } })
    }
    assert.equal(url.pathname, '/api/auth/tenant-handoff')
    assert.equal(JSON.parse(String(init?.body)).targetOrigin, 'https://nessie.test')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-source-bearer')
    if (retireAt === 'handoff') current = false
    return Response.json({ data: { proof: 'fixture-canonical-handoff' } })
  }
  const launch = () => startTeamSwitchReauthorization({ providerId: 'uoa', sourceUserId: 'source-user',
    targetTeam: { organizationId: 'org', teamId: 'target' }, theme: 'light', isCurrent: () => current })
  try {
    await launch()
    assert.deepEqual(requests, ['/api/hosts/address', '/api/auth/tenant-handoff'])
    assert.equal(navigations.length, 1)
    const entry = new URL(navigations[0]!)
    assert.equal(entry.origin, 'https://nessie.test')
    assert.equal(entry.pathname, '/login')
    assert.equal(entry.searchParams.get('intent'), 'reauthorize-team')
    assert.equal(entry.searchParams.get('return'), 'https://target.nessie.test/design/channels')
    assert.equal(new URLSearchParams(entry.hash.slice(1)).get('nessie-handoff'), 'fixture-canonical-handoff')
    assert.equal(entry.searchParams.has('sourceUserId'), false, 'the source reference is not URL authority')

    for (const stage of ['address', 'handoff'] as const) {
      requests.length = 0
      navigations.length = 0
      current = true
      retireAt = stage
      await launch()
      assert.equal(navigations.length, 0, `account replacement during ${stage} cannot navigate`)
      assert.equal(requests.includes('/api/auth/tenant-handoff'), stage === 'handoff',
        'a stale address response cannot mint a handoff from the replacement account')
    }
    requests.length = 0
    await launch()
    assert.equal(requests.length, 0, 'an already retired launch performs no requests')
    await assert.rejects(startExternalSignIn('uoa', 'light', {
      targetTeam: { organizationId: 'org', teamId: 'target' },
    }), /source account/)
  } finally {
    clearStoredToken()
    configureTeamPath('')
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
