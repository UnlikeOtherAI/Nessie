import assert from 'node:assert/strict'
import test from 'node:test'

import { parseTeamArrivalCallbackUrl, parseWebAuthCallbackUrl, teamArrivalRedirectUri }
  from '../src/lib/external-auth-callback.js'
import { PENDING_LANGUAGE_COOKIE } from '../src/i18n/locale-cookie.js'
import { beginExternalAuth, claimPendingExternalAuth, clearPendingExternalAuth, readPendingExternalAuth,
  settlePortableSignIn } from '../src/lib/pkce.js'
import { clearPortableSignIn, readPortableSignIn, writePortableSignIn, type PortableSignIn }
  from '../src/lib/portable-sign-in.js'
import { discardOrphanTeamArrival, readIncomingTenantSession } from '../src/lib/tenant-session-handoff.js'

/**
 * A sign-in that finishes on the team's own address
 * (docs/standards/team-hosts.md): the pending record travels with the browser
 * in a short-lived cookie on the team domain, and a code the provider
 * delivered to `<team>/login` is an entry the address exchanges itself.
 */

const STATE = 's'.repeat(64)
const RECORD: PortableSignIn = {
  codeVerifier: 'v'.repeat(64), cookieDomain: 'nessie.works', providerId: 'uoa', state: STATE,
}

/** One browser's cookie jar and address, shared by every origin the test visits. */
const browser = () => {
  const jar = new Map<string, string>()
  const writes: string[] = []
  const replaced: string[] = []
  const document = {
    get cookie() { return [...jar].map(([name, value]) => `${name}=${value}`).join('; ') },
    set cookie(value: string) {
      writes.push(value)
      const [pair = '', ...attributes] = value.split(';')
      const name = pair.slice(0, pair.indexOf('=')).trim()
      if (attributes.some((attribute) => attribute.trim() === 'Max-Age=0')) jar.delete(name)
      else jar.set(name, pair.slice(pair.indexOf('=') + 1))
    },
  }
  const visit = async <T>(href: string, run: () => Promise<T> | T): Promise<T> => {
    const url = new URL(href)
    const window = {
      location: { href, origin: url.origin, hostname: url.hostname, protocol: url.protocol,
        pathname: url.pathname, search: url.search, hash: url.hash },
      history: {
        state: null,
        replaceState: (_state: unknown, _title: string, path: string) => { replaced.push(path) },
      },
    }
    const previous = ['window', 'document'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
    Object.defineProperty(globalThis, 'window', { configurable: true, value: window })
    Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
    try {
      return await run()
    } finally {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    }
  }
  return { jar, writes, replaced, visit }
}

test('the pending copy is kept on the team domain, read by its state and removed by whoever claims it', async () => {
  const tab = browser()
  await tab.visit('https://nessie.works/login', () => {
    assert.equal(writePortableSignIn(RECORD), true)
    const [written = ''] = tab.writes
    assert.match(written, /^__Secure-nessie_signin_s{32}=/)
    assert.match(written, /; Max-Age=600; Domain=nessie\.works; Path=\/; Secure; SameSite=Lax$/)
    assert.equal(written.includes(RECORD.codeVerifier), true)
  })
  await tab.visit('https://acme.nessie.works/design/login', () => {
    assert.deepEqual(readPortableSignIn(STATE), RECORD)
    assert.equal(readPortableSignIn('t'.repeat(64)), null, 'another sign-in in this browser is not this one')
    assert.equal(readPortableSignIn(null), null)
    clearPortableSignIn(RECORD)
    assert.equal(readPortableSignIn(STATE), null)
    assert.match(tab.writes.at(-1) ?? '', /=; Max-Age=0; Domain=nessie\.works; Path=\/; Secure; SameSite=Lax$/)
  })
})

test('a copy is refused where the browser would not hold it, and a tampered one is not read', async () => {
  const tab = browser()
  await tab.visit('http://nessie.works/login', () => assert.equal(writePortableSignIn(RECORD), false))
  await tab.visit('https://attacker.example/login', () => assert.equal(writePortableSignIn(RECORD), false))
  await tab.visit('https://evil-nessie.works/login', () => assert.equal(writePortableSignIn(RECORD), false))
  await tab.visit('https://nessie.works/login', () => {
    assert.equal(writePortableSignIn({ ...RECORD, returnUrl: 'x'.repeat(4_000) }), false)
    assert.equal(tab.jar.size, 0)
    const name = `__Secure-nessie_signin_${STATE.slice(0, 32)}`
    for (const value of [
      'not-json',
      encodeURIComponent(JSON.stringify({ ...RECORD, state: 't'.repeat(64) })),
      encodeURIComponent(JSON.stringify({ ...RECORD, codeVerifier: '' })),
      encodeURIComponent(JSON.stringify({ ...RECORD, organizationId: 'org/../x' })),
      encodeURIComponent(JSON.stringify({ ...RECORD, cookieDomain: 'nessie.works; Domain=evil.example' })),
    ]) {
      tab.jar.set(name, value)
      assert.equal(readPortableSignIn(STATE), null, value)
    }
  })
})

test('a code on a team address is recognised with the address it must be exchanged with', () => {
  assert.deepEqual(parseTeamArrivalCallbackUrl('https://acme.nessie.works/design/login?code=abc&state=s1'), {
    code: 'abc', state: 's1', redirectUri: 'https://acme.nessie.works/design/login', teamPath: '/design',
  })
  for (const href of [
    'https://nessie.works/login?code=abc&state=s1',
    'https://acme.nessie.works/design/login?code=abc',
    'https://acme.nessie.works/design/login?error=access_denied&state=s1',
    'https://acme.nessie.works/design/login/extra?code=abc&state=s1',
    'https://acme.nessie.works/design/channels?code=abc&state=s1',
    'https://acme.nessie.works/Design/login?code=abc&state=s1',
    'https://acme.nessie.works/design/login?code=abc&state=s1#fragment',
    'https://acme.nessie.works/design/login?code=abc&code=def&state=s1',
    'http://acme.nessie.works/design/login?code=abc&state=s1',
    'not a url',
  ]) assert.equal(parseTeamArrivalCallbackUrl(href), null, href)
})

test('a sign-in that came back to the shared entry is exchanged with the redirect it asked for', () => {
  assert.equal(teamArrivalRedirectUri('https://nessie.works'), 'https://nessie.works/login?arrive=team')
  assert.deepEqual(
    parseWebAuthCallbackUrl('https://nessie.works/login?arrive=team&code=abc&state=s1', 'https://nessie.works'),
    { callback: { code: 'abc', kind: 'code', state: 's1' }, redirectUri: 'https://nessie.works/login?arrive=team' },
  )
  assert.deepEqual(
    parseWebAuthCallbackUrl('https://nessie.works/login?arrive=team&error=access_denied&state=s1',
      'https://nessie.works'),
    { callback: { kind: 'cancelled', state: 's1' }, redirectUri: 'https://nessie.works/login?arrive=team' },
  )
  assert.equal(parseWebAuthCallbackUrl('https://nessie.works/login?arrive=other&code=abc', 'https://nessie.works')
    ?.redirectUri, 'https://nessie.works/login')
})

test('a team address with a code and its pending copy is an entry; where it opens follows what was asked', async () => {
  const tab = browser()
  const arrival = `https://acme.nessie.works/design/login?code=abc&state=${STATE}`
  const entry = (returnUrl?: string) => tab.visit(arrival, () => {
    tab.jar.clear()
    writePortableSignIn({ ...RECORD, ...(returnUrl ? { returnUrl } : {}) })
    return readIncomingTenantSession(arrival)
  })
  assert.deepEqual(await entry(), {
    kind: 'sign-in', code: 'abc', redirectUri: 'https://acme.nessie.works/design/login',
    signIn: RECORD, cleanPath: '/design/channels',
  })
  // The screen the person asked for, on this team's address.
  assert.equal((await entry('https://acme.nessie.works/design/docs/page-1?tab=history#top'))?.cleanPath,
    '/design/docs/page-1?tab=history#top')
  // Another team, another organisation, the sign-in route itself: the team's landing.
  for (const returnUrl of [
    'https://acme.nessie.works/sales/docs/page-1',
    'https://globex.nessie.works/design/docs/page-1',
    'https://acme.nessie.works/design/login?code=old&state=old',
    'https://acme.nessie.works/designers/docs',
    'not a url',
  ]) assert.equal((await entry(returnUrl))?.cleanPath, '/design/channels', returnUrl)
})

test('a code nothing here can exchange is dropped from the address and is not an entry', async () => {
  const tab = browser()
  const arrival = `https://acme.nessie.works/design/login?code=abc&state=${STATE}`
  await tab.visit(arrival, () => {
    assert.equal(readIncomingTenantSession(arrival), null)
    discardOrphanTeamArrival()
    assert.deepEqual(tab.replaced, ['/design/channels'])
    // With its copy the code is this address's to exchange, and the address is left to that.
    writePortableSignIn(RECORD)
    discardOrphanTeamArrival()
    assert.equal(tab.replaced.length, 1)
  })
  await tab.visit('https://acme.nessie.works/design/channels', () => {
    discardOrphanTeamArrival()
    assert.equal(tab.replaced.length, 1)
  })
})

test('a launch hands its pending record, language and return to the copy, and takes them back', async (t) => {
  const tab = browser()
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    data: { authorizeUrl: 'https://authentication.example/auth' },
  })))
  await tab.visit('https://nessie.works/login', async () => {
    tab.jar.set(PENDING_LANGUAGE_COOKIE, 'cs')
    const launched = await beginExternalAuth({
      providerId: 'uoa', redirectUri: teamArrivalRedirectUri('https://nessie.works'), theme: 'nessie',
      organizationId: 'org-1', portable: { cookieDomain: 'nessie.works', locale: 'cs' },
    })
    try {
      const pending = readPendingExternalAuth()
      assert.equal(pending?.state, launched.state)
      assert.deepEqual(readPortableSignIn(launched.state), {
        codeVerifier: pending?.codeVerifier, providerId: 'uoa', state: launched.state,
        organizationId: 'org-1', theme: 'nessie', cookieDomain: 'nessie.works', locale: 'cs',
      })
      assert.equal(tab.jar.has(PENDING_LANGUAGE_COOKIE), false, 'the staged language now travels with the copy')

      // The code came back here instead: the copy is removed and the language staged again.
      settlePortableSignIn(launched.state)
      assert.equal(readPortableSignIn(launched.state), null)
      assert.equal(tab.jar.get(PENDING_LANGUAGE_COOKIE), 'cs')
      assert.equal(claimPendingExternalAuth(launched.state).kind, 'claimed')
    } finally {
      clearPendingExternalAuth()
    }
  })
})

test('a launch whose copy cannot be kept never leaves for the provider', async (t) => {
  const tab = browser()
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    data: { authorizeUrl: 'https://authentication.example/auth' },
  })))
  // Not https: the browser would not hold a `__Secure-` cookie.
  await tab.visit('http://nessie.works/login', async () => {
    await assert.rejects(beginExternalAuth({
      providerId: 'uoa', redirectUri: 'http://nessie.works/login?arrive=team', theme: 'nessie',
      portable: { cookieDomain: 'nessie.works' },
    }), /could not be stored/)
    assert.equal(readPendingExternalAuth(), null)
    assert.equal(tab.jar.size, 0)
  })
})
