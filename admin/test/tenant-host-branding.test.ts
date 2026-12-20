import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { fileURLToPath } from 'node:url'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { adminQueryClient, QueryProvider } from '../src/providers/QueryProvider'
import { authKeys } from '../src/facades/auth/keys'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { ApiClientProvider } from '../src/providers/ApiClientProvider'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { installTestGlobals } from './support/install-test-globals'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

const { TeamHostSignIn } = await import('../src/layouts/tenant/TeamHostSignIn.js')

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const ORGANISATION = {
  externalOrgId: 'org_1',
  iconUrl: null,
  name: 'Acme Industries',
  slug: 'acme',
}

const renderSignedOut = (
  organisation: React.ComponentProps<typeof TeamHostSignIn>['organisation'],
  signedOutReason: AuthSessionContextValue['signedOutReason'] = null,
) => {
  adminQueryClient.setQueryData(authKeys.signedInAccounts, [])
  const session = {
    me: null, token: null, sessionState: 'unauthenticated', startupSettled: true, signedOutReason,
    listSignedInAccounts: async () => [],
  } as AuthSessionContextValue
  const entry = createElement(TeamHostSignIn, { organisation, signInOrigin: 'https://app.nessie.works' })
  const restore = installTestGlobals({ window: { location: new URL('https://design.acme.nessie.works/') } })
  // Static rendering cannot run the effect that paints the theme. Render the entry in its themed slot.
  try {
    return renderToStaticMarkup(createElement(QueryProvider, null,
      createElement(AuthSessionContext.Provider, { value: session }, createElement(ApiClientProvider, null,
        createElement(ThemeProvider, { renderPending: () => entry }, entry)))))
  } finally {
    adminQueryClient.clear()
    restore()
  }
}

test("a team address signed out shows the tenant's brand and a way in", () => {
  const html = renderSignedOut(ORGANISATION)

  assert.match(html, /Acme Industries/)
  assert.match(html, /design\.acme\.nessie\.works/)
  assert.match(html, /Sign in/)
  assert.match(html, /class="signin-page"/)
  const copy = JSON.parse(readSource('../src/i18n/locales/en-GB/auth.json'))
  assert.ok(Object.values(copy.surface.headlines).some(text => html.includes(
    renderToStaticMarkup(createElement('h1', { className: 'signin-title' }, String(text))),
  )))
  assert.ok(html.includes('src="/icon-1024.png"'))
})

test('a team address explains a session the provider could not confirm, and only that', () => {
  const copy = JSON.parse(readSource('../src/i18n/locales/en-GB/auth.json'))
  const explanation = copy.login.accessUnverified
  assert.equal(typeof explanation, 'string')

  const ended = renderSignedOut(ORGANISATION, 'access-unverified')
  const notice = JSDOM.fragment(ended).querySelector('p.signin-notice[role="status"]')
  // The door starts the provider itself, so this is the only place the reason is read.
  assert.equal(notice?.textContent, explanation)
  assert.match(ended, /Sign in/)

  for (const quiet of [null, 'device-signed-out'] as const) {
    const html = renderSignedOut(ORGANISATION, quiet)
    assert.doesNotMatch(html, /signin-notice/, `${String(quiet)} must not show a notice`)
    assert.match(html, /Sign in/)
  }
})

test('an organisation logo takes precedence over the Nessie fallback', () => {
  const html = renderSignedOut({ ...ORGANISATION, iconUrl: 'https://images.example/acme.png' })
  const mark = JSDOM.fragment(html).querySelector('img[alt="Acme Industries"]')
  assert.ok(mark)
  assert.equal(mark.getAttribute('src'), 'https://images.example/acme.png')
  const fallback = mark.nextElementSibling
  assert.ok(fallback)
  assert.ok(fallback.classList.contains('peer-data-[loaded]:invisible'))
  assert.equal(fallback.querySelector('img')?.getAttribute('src'), '/icon-1024.png')
})

test('it never names the team behind the address', () => {
  const source = readSource('../src/layouts/tenant/TeamHostSignIn.tsx')
  // The component takes no team at all, so no future edit can render one
  // without also widening its props — which is the point.
  assert.doesNotMatch(source, /teamName|team\.name|useTenantTeam/)
})

/**
 * WHICH state draws this card is `tenant-host-render.ts`, enumerated in
 * `tenant-host-render.test.ts` — including that 'loading' does not (it would
 * flash the card at somebody who is signed in) and that 'bootstrap' does not
 * (first-run setup owns the screen). What is checked here is only that the
 * gate still asks that function and honours its answer, rather than deciding
 * again on its own.
 */
test('the gate draws the tenant door through the shared render decision', () => {
  const source = readSource('../src/layouts/tenant/TenantHostGate.tsx')

  assert.match(source, /tenantHostRender\(\{/)
  assert.match(
    source,
    /render === 'sign-in'[\s\S]*?<TeamHostSignIn/,
    'a team host must not fall through to the product marketing page when signed out',
  )
  assert.match(source, /render === 'unavailable'[\s\S]*?<TeamHostUnavailable/)
})

test('the organisation portal and a team address share one brand frame', () => {
  const portal = readSource('../src/layouts/tenant/OrgPortal.tsx')
  const teamHost = readSource('../src/layouts/tenant/TeamHostSignIn.tsx')

  for (const source of [portal, teamHost]) {
    assert.match(source, /TenantBrandFrame/)
  }
  // The portal must not carry its own copy of the mark or the sign-in handoff.
  assert.doesNotMatch(portal, /const OrgMark|window\.location\.href =/)
})

const { parseTenantReturn } = await import('../src/lib/tenant-return.js')

test('a return address is accepted only in the shape one of ours can take', () => {
  const here = 'https://app.nessie.works'

  assert.equal(
    parseTenantReturn('https://design.acme.nessie.works/', here)?.hostname,
    'design.acme.nessie.works',
  )
  // Downgrading the connection a fresh session lands on.
  assert.equal(parseTenantReturn('http://design.acme.nessie.works/', here), null)
  // Credentials in a redirect are never something this product produces.
  assert.equal(parseTenantReturn('https://user:pw@acme.nessie.works/', here), null)
  // Already here: at best a wasted navigation, at worst a loop.
  assert.equal(parseTenantReturn('https://app.nessie.works/channels', here), null)
  assert.equal(parseTenantReturn('/channels', here), null)
  assert.equal(parseTenantReturn(null, here), null)
  assert.equal(parseTenantReturn('javascript:alert(1)', here), null)
  // A port rides along unchecked otherwise: resolution vouches for the
  // HOSTNAME, and the stored href is what the browser is later sent to, so
  // `https://real.tenant:8443/` would navigate somebody to whatever answers on
  // that port of the same machine. `isTeamHostOrigin` refuses a port already.
  assert.equal(parseTenantReturn('https://design.acme.nessie.works:8443/', here), null)
})

test('the shape check is not the only gate — the host must really be a tenant', () => {
  const source = readSource('../src/layouts/tenant/TenantReturnHandoff.tsx')

  // An attacker-supplied host passes the shape check as easily as a real one;
  // what it cannot pass is resolution against this deployment.
  assert.match(source, /\/api\/hosts\/resolve\?host=/)
  assert.match(source, /if \(abandoned\) return\s+if \(!answer\?\.kind\) \{[\s\S]*?return\s+\}/)
  // Storing must happen only inside that answer, never straight from the URL.
  const stored = source.indexOf('rememberTenantReturn(address.href)')
  const resolved = source.indexOf('/api/hosts/resolve')
  assert.ok(resolved !== -1 && stored > resolved, 'the return is stored before it is vouched for')
})

test('the root route observes every sign-in path and completed callback', () => {
  const source = readSource('../src/layouts/RootLayout.tsx')
  assert.match(source, /<TenantReturnHandoff>/)
  // The router owns the address; callback completion must be observed without
  // bypassing its location ledger.
  assert.doesNotMatch(
    readSource('../src/layouts/tenant/TenantReturnHandoff.tsx'),
    /history\.(?:replaceState|pushState)\(/,
  )
  // Sign-in finishes on more than one path — the /login callback, a desktop
  // or mobile deep link, and a session import — so it must not live on any of them.
  assert.doesNotMatch(readSource('../src/pages/LoginPage.tsx'), /TenantReturnHandoff/)
})

test('a kept address is re-checked at the moment it is used', () => {
  const source = readSource('../src/layouts/tenant/TenantReturnHandoff.tsx')
  // Nothing cross-origin can write that key, so this is not load-bearing — but
  // it costs nothing and removes the assumption that whatever stored the value
  // had validated it.
  assert.match(source, /parseTenantReturn\(stored, window\.location\.origin\)/)
})

test('a kept address is consumed once', () => {
  const source = readSource('../src/layouts/tenant/TenantReturnHandoff.tsx')
  const forgot = source.indexOf('forgetTenantReturn()')
  const went = source.indexOf('depart(target)')
  assert.ok(forgot !== -1 && went !== -1 && forgot < went, 'clear before navigating, not after')
})

test("a tenant address paints in the organisation's colours before anyone signs in", () => {
  const provider = readSource('../src/providers/ThemeProvider.tsx')

  // §4.3 keeps the SHARED login neutral because it cannot know whose visitor
  // it has. A tenant hostname can, so the palette follows the address.
  assert.match(provider, /useTenantHost\(\)/)
  assert.match(provider, /const tenantTheme = tenantHost\?\.kind \? tenantHost\.organisation\.theme : null/)
  // The session's own organisation still wins: somebody signed in is looking
  // at the tenant they are actually in, which a hostname can only suggest.
  assert.match(provider, /const savedTheme = \(teamAppearance \? organization\?\.theme : null\) \?\? tenantTheme/)
  // And the first paint waits for it rather than flashing the default.
  assert.match(provider, /\|\| tenantHostLoading/)
})

test('the palette travels on the public resolver, checked before it is trusted', () => {
  const route = readSource('../../api/src/routes/tenant-hosts.ts')

  // Keyed by the id UOA just vouched for — a name UOA does not resolve can
  // never reach a local row.
  assert.match(route, /where: \{ externalOrgId: organisation\.externalOrgId \}/)
  // A stored palette that no longer validates renders as the default rather
  // than half-applied.
  assert.match(route, /OrganizationThemeSchema\.safeParse\(local\?\.theme\)/)
  assert.match(route, /parsedTheme\.success \? parsedTheme\.data : null/)
})
