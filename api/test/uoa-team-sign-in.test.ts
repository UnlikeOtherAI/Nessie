import assert from 'node:assert/strict'
import test from 'node:test'

import { listAuthProviders } from '../src/services/auth.js'
import {
  buildConfigJwt,
  buildUoaAuthorizeUrl,
  ensureExchangeRedirectUrl,
  isTeamSignInAddress,
  loadUoaSettings,
  uoaTeamSignIn,
} from '../src/services/uoa-auth.js'
import { decodeJwtPayload, withUoaEnv } from './uoa-auth.fixture.js'

/**
 * Sign-in that finishes on the team's own address
 * (docs/standards/team-hosts.md). The deployment declares one registered
 * redirect a browser asks for, and the template UOA fills for the team the
 * sign-in resolved; the exchange then presents the address the code arrived on.
 */

const ARRIVAL = 'https://example.com/login?arrive=team'

const withEnv = async <T>(values: Record<string, string | undefined>, fn: () => Promise<T> | T): Promise<T> =>
  withUoaEnv(async () => {
    const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]))
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    try {
      return await fn()
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

const withTeamAddresses = <T>(fn: () => Promise<T> | T): Promise<T> =>
  withEnv({ NESSIE_TEAM_HOST_BASE_DOMAIN: 'Example.com.', UOA_REDIRECT_URL: 'https://example.com/login' }, fn)

test('the sign-in config registers the arrival redirect and declares the team template', async () => {
  await withTeamAddresses(() => {
    const payload = decodeJwtPayload(buildConfigJwt(loadUoaSettings(), 'ocean', 'org-1'))
    assert.deepEqual(payload.redirect_urls, ['https://example.com/login', 'nessie://auth/callback', ARRIVAL])
    assert.deepEqual((payload.login_flow as Record<string, unknown>).team_redirect, {
      redirect_url: ARRIVAL,
      template: 'https://{org}.example.com/{team}/login',
    })
    assert.equal((payload.login_flow as Record<string, unknown>).organization_id, 'org-1')
  })
})

test('the signed config registers the family address and the Nessie Family app beside Nessie', async () => {
  await withEnv({ NESSIE_FAMILY_ORIGIN: 'https://family.example.com', NESSIE_TEAM_HOST_BASE_DOMAIN: undefined,
    UOA_REDIRECT_URL: 'https://example.com/login' }, () => {
    const payload = decodeJwtPayload(buildConfigJwt(loadUoaSettings()))
    assert.deepEqual(payload.redirect_urls, ['https://example.com/login', 'nessie://auth/callback',
      'https://family.example.com/app/login', 'nessie-family://auth/callback'])
  })
})

test('a deployment without team addresses, or whose sign-in page is elsewhere, declares nothing', async () => {
  for (const env of [
    { NESSIE_TEAM_HOST_BASE_DOMAIN: undefined, UOA_REDIRECT_URL: 'https://example.com/login' },
    // UOA accepts a template only directly under the registered redirect host.
    { NESSIE_TEAM_HOST_BASE_DOMAIN: 'example.com', UOA_REDIRECT_URL: 'https://app.example.com/login' },
    { NESSIE_TEAM_HOST_BASE_DOMAIN: 'example.com', UOA_REDIRECT_URL: 'http://example.com/login' },
    { NESSIE_TEAM_HOST_BASE_DOMAIN: 'example.com', UOA_REDIRECT_URL: 'https://example.com/signin' },
    { NESSIE_TEAM_HOST_BASE_DOMAIN: 'example.com', UOA_REDIRECT_URL: 'nessie://auth/callback' },
  ]) {
    await withEnv(env, () => {
      const settings = loadUoaSettings()
      assert.equal(uoaTeamSignIn(settings), null, JSON.stringify(env))
      const payload = decodeJwtPayload(buildConfigJwt(settings))
      assert.deepEqual(payload.redirect_urls, [env.UOA_REDIRECT_URL, 'nessie://auth/callback'])
      assert.equal('team_redirect' in (payload.login_flow as object), false)
      assert.equal(isTeamSignInAddress(settings, 'https://acme.example.com/design/login'), false)
    })
  }
})

test('a sign-in may ask for the arrival redirect, never for a team address', async () => {
  await withTeamAddresses(() => {
    const url = new URL(buildUoaAuthorizeUrl({ codeChallenge: 'challenge', redirectUri: ARRIVAL, state: 'state-1' }))
    assert.equal(url.searchParams.get('redirect_url'), ARRIVAL)
    for (const redirectUri of [
      'https://acme.example.com/design/login',
      'https://example.com/login?arrive=other',
      'https://attacker.example/login?arrive=team',
    ]) {
      assert.throws(() => buildUoaAuthorizeUrl({ codeChallenge: 'challenge', redirectUri }), /not allowed/)
    }
  })
})

test('a code is exchanged with a registered redirect or the team address it arrived on', async () => {
  await withTeamAddresses(() => {
    const settings = loadUoaSettings()
    for (const redirectUri of [
      'https://example.com/login',
      ARRIVAL,
      'nessie://auth/callback',
      'https://acme.example.com/design/login',
      'https://a1.example.com/team-2/login',
    ]) {
      assert.doesNotThrow(() => ensureExchangeRedirectUrl(settings, redirectUri), redirectUri)
    }
    for (const redirectUri of [
      'https://acme.attacker.example/design/login',
      'https://acme.evil-example.com/design/login',
      'https://example.com/design/login',
      'https://deep.acme.example.com/design/login',
      'http://acme.example.com/design/login',
      'https://acme.example.com:8443/design/login',
      'https://user@acme.example.com/design/login',
      'https://acme.example.com/design/login?next=1',
      'https://acme.example.com/design/login#x',
      'https://acme.example.com/design/login/',
      'https://acme.example.com/design/channels',
      'https://acme.example.com/login',
      'https://acme.example.com//login',
      'https://acme.example.com/Design/login',
      'https://Acme.example.com/design/login',
      'https://acme.example.com/design/../design/login',
      'https://-acme.example.com/design/login',
      'not a url',
    ]) {
      assert.throws(() => ensureExchangeRedirectUrl(settings, redirectUri), /not allowed/, redirectUri)
    }
  })
})

test('the UOA provider advertises the arrival redirect and the domain a pending sign-in is kept on', async () => {
  const config = {
    mode: 'hosted',
    auth: { providers: [
      { providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI', enabled: true, autoRedirect: false, scopes: [] },
      { providerId: 'okta', type: 'oidc', label: 'Okta', enabled: true, autoRedirect: false, scopes: [],
        issuerUrl: 'https://okta.example.com' },
    ] },
  } as unknown as Parameters<typeof listAuthProviders>[0]
  await withTeamAddresses(() => {
    const [uoa, oidc] = listAuthProviders(config)
    assert.deepEqual(uoa?.teamSignIn, { redirectUri: ARRIVAL, cookieDomain: 'example.com' })
    assert.equal(oidc?.teamSignIn, undefined)
  })
  await withEnv({ NESSIE_TEAM_HOST_BASE_DOMAIN: undefined }, () => {
    assert.equal(listAuthProviders(config)[0]?.teamSignIn, undefined)
  })
})
