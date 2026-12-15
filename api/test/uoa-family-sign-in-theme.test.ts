import { beforeEach as beforeTransportTest } from 'node:test'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'

beforeTransportTest(mockPinnedFetch)

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildConfigJwt, buildUoaAuthorizeUrl, DESKTOP_REDIRECT_URL, loadUoaSettings, signInInterfaceOf, themedConfigUrl,
} from '../src/services/uoa-auth.js'
import { ensureStoredConfigUrl, exchangeUoaSession } from '../src/services/uoa-session.js'
import { FAMILY_SIGN_IN_COLORS, UOA_SIGN_IN_THEMES } from '../src/services/uoa-sign-in-theme.js'
import { decodeJwtPayload, uoaEnv, withTokenResponse, withUoaEnv } from './uoa-auth.fixture.js'

/**
 * The hosted sign-in page's look per address (docs/standards/team-hosts.md,
 * "The hosted sign-in page"). A sign-in that finishes on the family address or
 * in the Nessie Family app wears the family's logo, name and colours; the work
 * address and every tenant address keep the palette they always had. Only the
 * registered redirect decides, never a value in the request.
 */

const FAMILY = 'https://family.example.com'
const FAMILY_SIGN_IN = `${FAMILY}/app/login`
const FAMILY_APP = 'nessie-family://auth/callback'
const TEAM_ARRIVAL = 'https://example.com/login?arrive=team'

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

const withFamilyAddress = <T>(fn: () => Promise<T> | T) => withEnv({
  NESSIE_FAMILY_ORIGIN: FAMILY, NESSIE_TEAM_HOST_BASE_DOMAIN: 'example.com', UOA_REDIRECT_URL: 'https://example.com/login',
}, fn)

const configOf = (authorizeUrl: string): URL => new URL(new URL(authorizeUrl).searchParams.get('config_url') ?? '')

const uiThemeOf = (configUrl: URL) => {
  const payload = decodeJwtPayload(buildConfigJwt(loadUoaSettings(),
    (configUrl.searchParams.get('theme') ?? undefined) as Parameters<typeof buildConfigJwt>[1],
    configUrl.searchParams.get('organizationId') ?? undefined,
    configUrl.searchParams.get('interface') === 'family' ? 'family' : 'work'))
  return { payload, theme: payload.ui_theme as { colors: unknown; logo: { url: string; alt: string }; radii: unknown } }
}

test('a sign-in finishing on the family address or in the family app is the family\'s; every other one is work', async () => {
  await withFamilyAddress(() => {
    assert.equal(signInInterfaceOf(FAMILY_SIGN_IN), 'family')
    assert.equal(signInInterfaceOf(FAMILY_APP), 'family')
    for (const other of ['https://example.com/login', TEAM_ARRIVAL, DESKTOP_REDIRECT_URL,
      'https://carters.example.com/home/login', `${FAMILY}/login`, `${FAMILY}/app/login?x=1`,
      'https://evil-family.example.com/app/login', 'https://family.example.com.evil.test/app/login']) {
      assert.equal(signInInterfaceOf(other), 'work', other)
    }
  })
  // Without a family address nothing is the family's, the app's scheme included.
  await withEnv({ NESSIE_FAMILY_ORIGIN: undefined }, () => {
    assert.equal(signInInterfaceOf(FAMILY_APP), 'work')
  })
})

test('the family address and the family app ask UOA for the family look, whatever palette is asked for', async () => {
  await withFamilyAddress(() => {
    for (const redirectUri of [FAMILY_SIGN_IN, FAMILY_APP]) {
      const config = configOf(buildUoaAuthorizeUrl({ codeChallenge: 'c', redirectUri, theme: 'midnight' }))
      assert.equal(config.searchParams.get('interface'), 'family', redirectUri)
      assert.equal(config.searchParams.get('theme'), null, redirectUri)
      const { theme } = uiThemeOf(config)
      assert.deepEqual(theme.colors, FAMILY_SIGN_IN_COLORS)
      assert.deepEqual(theme.logo, { url: `https://${uoaEnv.UOA_DOMAIN}/brand/family/icon.png`, alt: 'Nessie Family' })
      assert.deepEqual(theme.radii, { card: '24px', button: '999px', input: '14px' })
    }
  })
})

test('the work address, a tenant address and the desktop app keep the person\'s palette and the work mark', async () => {
  await withFamilyAddress(() => {
    for (const redirectUri of ['https://example.com/login', TEAM_ARRIVAL, DESKTOP_REDIRECT_URL]) {
      const config = configOf(buildUoaAuthorizeUrl({ codeChallenge: 'c', redirectUri, theme: 'ocean' }))
      assert.equal(config.searchParams.get('interface'), null, redirectUri)
      assert.equal(config.searchParams.get('theme'), 'ocean', redirectUri)
      const { theme } = uiThemeOf(config)
      assert.deepEqual(theme.colors, UOA_SIGN_IN_THEMES.ocean.colors)
      assert.deepEqual(theme.logo, { url: `https://${uoaEnv.UOA_DOMAIN}/icon.png`, alt: 'Nessie' })
    }
    // A tenant return keeps its organisation scope on the work config, as before.
    const scoped = configOf(buildUoaAuthorizeUrl({ codeChallenge: 'c', redirectUri: TEAM_ARRIVAL,
      organizationId: 'org-1' }))
    assert.equal(scoped.searchParams.get('organizationId'), 'org-1')
    assert.equal(scoped.searchParams.get('interface'), null)
  })
})

test('the family config changes only the look: the same redirects, login flow and organisation features', async () => {
  await withFamilyAddress(() => {
    const settings = loadUoaSettings()
    const work = decodeJwtPayload(buildConfigJwt(settings))
    const family = decodeJwtPayload(buildConfigJwt(settings, 'midnight', undefined, 'family'))
    const { ui_theme: workTheme, ...workRest } = work
    const { ui_theme: familyTheme, ...familyRest } = family
    assert.deepEqual(familyRest, workRest)
    assert.notDeepEqual(familyTheme, workTheme)
    assert.ok((work.redirect_urls as string[]).includes(FAMILY_SIGN_IN))
  })
})

test('the code exchange names the same family config the authorize call did', async () => {
  await withFamilyAddress(async () => {
    const expected = `https://1.1.1.1/auth/token?config_url=${encodeURIComponent(
      themedConfigUrl(loadUoaSettings(), undefined, undefined, 'family'))}`
    assert.match(expected, /interface%3Dfamily/)
    await withTokenResponse({}, async () => {
      const exchange = await exchangeUoaSession({
        code: 'code', codeVerifier: 'verifier', redirectUri: FAMILY_SIGN_IN, theme: 'midnight',
      }, { resolveHost: async () => ['93.184.216.34'] })
      assert.equal(exchange.configUrl, themedConfigUrl(loadUoaSettings(), undefined, undefined, 'family'))
    }, expected)
  })
})

test('app entry signs one exact callback and requires the matching team-scope receipt', async () => {
  await withFamilyAddress(async () => {
    for (const [redirectUri, scope] of [[FAMILY_APP, 'family'], [DESKTOP_REDIRECT_URL, 'work']] as const) {
      const settings = loadUoaSettings()
      const configUrl = configOf(buildUoaAuthorizeUrl({ codeChallenge: 'c', redirectUri }))
      assert.equal(configUrl.searchParams.get('teamInterface'), scope)
      const config = decodeJwtPayload(buildConfigJwt(settings, undefined, undefined, scope, scope))
      assert.deepEqual(config.redirect_urls, [redirectUri])
      assert.equal((config.login_flow as Record<string, unknown>).team_interface, scope)
      assert.equal(ensureStoredConfigUrl(settings, configUrl.toString()), configUrl.toString())
      const expected = 'https://1.1.1.1/auth/token?config_url=' + encodeURIComponent(configUrl.toString())
      const exchange = () => exchangeUoaSession({ code: 'code', codeVerifier: 'verifier', redirectUri },
        { resolveHost: async () => ['93.184.216.34'] })
      await withTokenResponse({}, async () => assert.rejects(exchange, /did not confirm the requested app team scope/), expected)
      await withTokenResponse({}, async () => {
        assert.equal((await exchange()).teamEntryInterface, scope)
      }, expected, { team_interface: scope })
    }
    const web = configOf(buildUoaAuthorizeUrl({ codeChallenge: 'c', redirectUri: FAMILY_SIGN_IN }))
    assert.equal(web.searchParams.has('teamInterface'), false)
  })
})

test('a stored family config renews; any other interface value, or two, is refused', async () => {
  await withFamilyAddress(() => {
    const settings = loadUoaSettings()
    const family = themedConfigUrl(settings, undefined, 'org-1', 'family')
    assert.equal(ensureStoredConfigUrl(settings, family), family)
    for (const bad of [`${settings.configUrl}?interface=work`, `${settings.configUrl}?interface=family&interface=family`,
      `${settings.configUrl}?interface=Family`]) {
      assert.throws(() => ensureStoredConfigUrl(settings, bad), /invalid config URL/, bad)
    }
  })
})
