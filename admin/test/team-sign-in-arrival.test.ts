import assert from 'node:assert/strict'
import test from 'node:test'

import { parseTeamArrivalCallbackUrl, parseWebAuthCallbackUrl, teamArrivalRedirectUri }
  from '../src/lib/external-auth-callback.js'
import { PENDING_LANGUAGE_COOKIE } from '../src/i18n/locale-cookie.js'
import { beginExternalAuth, claimPendingExternalAuth, clearPendingExternalAuth, readPendingExternalAuth,
  settlePortableSignIn } from '../src/lib/pkce.js'
import { clearPortableSignIn, readPortableSignIn, writePortableSignIn, type PortableSignIn }
  from '../src/lib/portable-sign-in.js'
import { configureTeamPath } from '../src/lib/team-path.js'
import { forgetTenantReturn, readTenantReturn } from '../src/lib/tenant-return.js'
import { startTenantEntrySignIn, tenantEntryProvider } from '../src/lib/tenant-entry-sign-in.js'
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
  const navigations: string[] = []
  const sessions = new Map<string, Map<string, string>>()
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
    const session = sessions.get(url.origin) ?? new Map<string, string>()
    sessions.set(url.origin, session)
    const window = {
      sessionStorage: {
        getItem: (key: string) => session.get(key) ?? null,
        setItem: (key: string, value: string) => { session.set(key, value) },
        removeItem: (key: string) => { session.delete(key) },
      },
      location: { href, origin: url.origin, hostname: url.hostname, protocol: url.protocol,
        pathname: url.pathname, search: url.search, hash: url.hash,
        assign: (target: string) => { navigations.push(target) } },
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
  return { jar, writes, replaced, navigations, visit }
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

const OFFER = { redirectUri: 'https://nessie.works/login?arrive=team', cookieDomain: 'nessie.works' }
const UOA = { providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI', enabled: true, autoRedirect: false }

test('a tenant address opens the provider and restores the requested screen without URL.canParse', async (t) => {
  const canParse = Object.getOwnPropertyDescriptor(URL, 'canParse')
  if (canParse) {
    Reflect.deleteProperty(URL, 'canParse')
    t.after(() => { Object.defineProperty(URL, 'canParse', canParse) })
  }
  const tab = browser()
  const authorizations: URL[] = []
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    authorizations.push(new URL(String(input)))
    return new Response(JSON.stringify({ data: { authorizeUrl: 'https://authentication.example/auth' } }))
  })
  const asked = 'https://acme.nessie.works/design/docs/page-1?tab=history'
  const launch = (chooseAccount = false) => startTenantEntrySignIn({
    chooseAccount, organizationId: 'org-1', providers: [{ ...UOA, teamSignIn: OFFER }], theme: 'nessie',
  })
  try {
    configureTeamPath('/design', 'https://nessie.works')
    await tab.visit(asked, async () => {
      assert.equal(await launch(), true)
      assert.deepEqual(tab.navigations, ['https://authentication.example/auth'],
        'the browser leaves for the provider, with no stop on the shared entry')
      const [authorize] = authorizations
      assert.equal(authorize?.pathname, '/api/auth/providers/uoa/authorize')
      assert.equal(authorize?.searchParams.get('redirectUri'), OFFER.redirectUri)
      assert.equal(authorize?.searchParams.get('organizationId'), 'org-1')
      assert.equal(authorize?.searchParams.get('teamHint'), 'design')
      assert.equal(authorize?.searchParams.has('prompt'), false, 'a browser with no sign-in is not asked which account')
      const state = authorize?.searchParams.get('state') ?? null
      const copy = readPortableSignIn(state)
      assert.equal(copy?.returnUrl, asked, 'the copy carries the screen that was asked for')
      assert.equal(copy?.organizationId, 'org-1')
      assert.equal(readPendingExternalAuth()?.state, state)
    })
    // The code comes back to the team's address: the screen asked for opens.
    const state = authorizations[0]?.searchParams.get('state')
    const arrival = `https://acme.nessie.works/design/login?code=abc&state=${state}`
    await tab.visit(arrival, () => {
      assert.equal(readIncomingTenantSession(arrival)?.cleanPath, '/design/docs/page-1?tab=history')
      clearPendingExternalAuth()
    })
    assert.equal(tab.jar.size, 0)

    // An organisation's own address names no team; the provider asks which.
    configureTeamPath('/', 'https://nessie.works')
    await tab.visit('https://acme.nessie.works/', async () => {
      assert.equal(await launch(), true)
      assert.equal(authorizations[1]?.searchParams.get('organizationId'), 'org-1')
      assert.equal(authorizations[1]?.searchParams.has('teamHint'), false)
      // Abandoned here (Back from the provider): this address is not somewhere to return to.
      clearPendingExternalAuth()
      assert.equal(readTenantReturn(), null)
      assert.equal(tab.jar.size, 0)
    })
    // A sign-in that resolved no team comes back to the shared entry, which
    // takes the copy and returns the person to the address they began on.
    await tab.visit('https://acme.nessie.works/', async () => { assert.equal(await launch(), true) })
    const fallback = authorizations[2]?.searchParams.get('state') ?? null
    await tab.visit(`https://nessie.works/login?arrive=team&code=abc&state=${fallback}`, () => {
      settlePortableSignIn(fallback)
      assert.equal(readTenantReturn(), 'https://acme.nessie.works/')
      assert.equal(claimPendingExternalAuth(fallback).kind, 'claimed')
      forgetTenantReturn()
      clearPendingExternalAuth()
    })

    // An address too long for the copy still signs in, and opens the team's landing.
    configureTeamPath('/design', 'https://nessie.works')
    await tab.visit(`https://acme.nessie.works/design/docs/${'p'.repeat(600)}`, async () => {
      assert.equal(await launch(), true)
      const copy = readPortableSignIn(authorizations[3]?.searchParams.get('state') ?? null)
      assert.ok(copy)
      assert.equal(copy.returnUrl, undefined)
      clearPendingExternalAuth()
    })

    // Beside a sign-in the browser already holds, the press is for another account.
    await tab.visit('https://acme.nessie.works/design/channels', async () => {
      assert.equal(await launch(true), true)
      assert.equal(authorizations[4]?.searchParams.get('prompt'), 'select_account')
      assert.equal(authorizations[4]?.searchParams.get('teamHint'), 'design')
      clearPendingExternalAuth()
    })
  } finally {
    configureTeamPath('')
  }
})

test('a tenant address leaves the sign-in to the shared entry when it cannot open one provider itself', async (t) => {
  const tab = browser()
  const fetched = t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 500 }))
  try {
    configureTeamPath('/design', 'https://nessie.works')
    await tab.visit('https://acme.nessie.works/design/channels', async () => {
      for (const providers of [
        [],
        [UOA],
        [{ ...UOA, teamSignIn: OFFER, enabled: false }],
        [{ ...UOA, teamSignIn: OFFER }, { ...UOA, providerId: 'oidc', type: 'oidc', label: 'Company SSO' }],
        [{ ...UOA, type: 'oidc', teamSignIn: OFFER }],
      ]) {
        assert.equal(tenantEntryProvider(providers), null)
        assert.equal(await startTenantEntrySignIn({
          chooseAccount: false, organizationId: 'org-1', providers, theme: 'nessie',
        }), false)
      }
      // The local bootstrap account is not a second provider to choose between.
      assert.equal(tenantEntryProvider([{ ...UOA, teamSignIn: OFFER },
        { ...UOA, providerId: 'local', type: 'local-bootstrap', label: 'Local' }])?.providerId, 'uoa')
      assert.equal(fetched.mock.callCount(), 0)
      assert.deepEqual(tab.navigations, [])
    })
  } finally {
    configureTeamPath('')
  }
})
