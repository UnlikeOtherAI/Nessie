import assert from 'node:assert/strict'
import test from 'node:test'
import { buildConfigJwt, buildUoaAuthorizeUrl, loadUoaSettings } from '../src/services/uoa-auth.js'
import { ensureStoredConfigUrl, exchangeUoaSession } from '../src/services/uoa-session.js'
import { decodeJwtPayload, uoaEnv, withUoaEnv, withTokenResponse } from './uoa-auth.fixture.js'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'

test('tenant organization survives authorize, signed config, code exchange and stored refresh context', async (t) => {
  mockPinnedFetch(t)
  await withUoaEnv(async () => {
    const settings = loadUoaSettings()
    const authorize = new URL(buildUoaAuthorizeUrl({ codeChallenge: 'challenge', redirectUri: uoaEnv.UOA_REDIRECT_URL,
      organizationId: 'org-active', theme: 'nessie' }))
    const configUrl = authorize.searchParams.get('config_url')!
    assert.equal(new URL(configUrl).searchParams.get('organizationId'), 'org-active')
    assert.deepEqual(decodeJwtPayload(buildConfigJwt(settings, 'nessie', 'org-active')).login_flow,
      { email_code_enabled: true, team_selection: 'auto', invitation_return_target: true, organization_id: 'org-active' })
    assert.equal(ensureStoredConfigUrl(settings, configUrl), configUrl)
    await withTokenResponse({}, async () => {
      const session = await exchangeUoaSession({ code: 'code', codeVerifier: 'verifier',
        redirectUri: uoaEnv.UOA_REDIRECT_URL, organizationId: 'org-active', theme: 'nessie' },
      { resolveHost: async () => ['93.184.216.34'] })
      assert.equal(session.configUrl, configUrl)
    }, `https://1.1.1.1/auth/token?config_url=${encodeURIComponent(configUrl)}`)
    const ordinary = decodeJwtPayload(buildConfigJwt(settings))
    assert.equal((ordinary.login_flow as Record<string, unknown>).organization_id, undefined)
    for (const query of ['organizationId=', 'organizationId=a&organizationId=b', 'organizationId=a%2Fb', 'other=a']) {
      assert.throws(() => ensureStoredConfigUrl(settings, `${settings.configUrl}?${query}`))
    }
  })
})
