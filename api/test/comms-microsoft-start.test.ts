import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma } from '@prisma/client'
import type { NessieBuiltinAppEntry } from '@nessie/nessie-apps'
import { loadNessieAppManifest } from '@nessie/nessie-apps/load'
import { MICROSOFT_CAPABILITIES } from '@nessie/schemas/microsoft-capabilities'

import { buildAuthorizeUrl, getCommsOAuthConfig, resolveStartCapabilities } from '../src/services/comms/oauth-config.js'
import { isProviderCapability, serializeCapabilities } from '../src/services/comms/serialize.js'

/**
 * Microsoft 365's start, its Permissions rows and its Apps listings: the
 * catalog decides what is asked for, a list is wholly the provider's own, and
 * each of the five products is a built-in row opening the Microsoft 365 page.
 */

test('an empty Microsoft start keeps the mail-only grant', () => {
  assert.deepEqual(resolveStartCapabilities('microsoft', undefined), { ok: true })
  const config = getCommsOAuthConfig('microsoft', { slackPostingEnabled: false })
  assert.ok(config)
  assert.deepEqual([...config.scopes].sort(), ['Mail.Read', 'User.Read', 'email', 'offline_access', 'openid', 'profile'])
})

test('a capability list must be wholly the provider’s own', () => {
  const requested = resolveStartCapabilities('microsoft', ['teams.chats.read', 'onedrive.read'])
  assert.ok(requested.ok)
  assert.deepEqual(requested.capabilities, ['teams.chats.read', 'onedrive.read'])
  assert.ok(requested.scopes?.includes('Chat.Read') && requested.scopes.includes('Files.Read'))
  assert.deepEqual(resolveStartCapabilities('microsoft', ['gmail.read']), { ok: false })
  assert.deepEqual(resolveStartCapabilities('google', ['teams.chats.read']), { ok: false })
  assert.deepEqual(resolveStartCapabilities('slack', ['teams.chats.read']), { ok: false })
})

test('the authorize address asks Microsoft for exactly the catalog’s scopes', () => {
  const config = getCommsOAuthConfig('microsoft', { slackPostingEnabled: false })
  assert.ok(config)
  const url = new URL(buildAuthorizeUrl({
    config, clientId: 'client', redirectUri: 'https://api.example/cb', state: 'state', codeChallenge: 'challenge',
    nonce: 'nonce', scopes: ['User.Read', 'openid', 'Chat.Read'],
  }))
  assert.equal(url.origin + url.pathname, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize')
  assert.equal(url.searchParams.get('scope'), 'User.Read openid Chat.Read')
  assert.equal(url.searchParams.get('nonce'), 'nonce')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
})

const row = (provider: string, grantedScopes: string[], disabledCapabilities: string[] = []) => ({
  provider, grantedScopes, disabledCapabilities, requestedCapabilities: ['teams.chats.read', 'sharepoint.read'],
}) as unknown as Prisma.CommsConnectionGetPayload<object>

test('a Microsoft account’s Permissions come from the Microsoft catalog', () => {
  const states = serializeCapabilities(row('microsoft', ['Mail.Read', 'Chat.Read'], ['teams.chats.read']))
  assert.deepEqual(states.map(({ id }) => id), MICROSOFT_CAPABILITIES.map(({ id }) => id))
  const chats = states.find(({ id }) => id === 'teams.chats.read')
  assert.deepEqual([chats?.granted, chats?.blocked, chats?.declined], [true, true, false])
  const sites = states.find(({ id }) => id === 'sharepoint.read')
  assert.deepEqual([sites?.granted, sites?.declined, sites?.adminConsent], [false, true, false])
  assert.equal(states.find(({ id }) => id === 'teams.channels.read')?.adminConsent, true)
  assert.deepEqual(serializeCapabilities(row('slack', ['channels:read'])), [])
})

test('a local block names a capability of the connection’s own provider', () => {
  assert.equal(isProviderCapability('microsoft', 'excel.write'), true)
  assert.equal(isProviderCapability('microsoft', 'gmail.read'), false)
  assert.equal(isProviderCapability('google', 'excel.write'), false)
  assert.equal(isProviderCapability('slack', 'gmail.read'), false)
})

test('each Microsoft 365 product is one built-in row on the Microsoft 365 page', () => {
  const builtins = loadNessieAppManifest().entries
    .filter((entry): entry is NessieBuiltinAppEntry => entry.kind === 'builtin')
  const microsoft = builtins.filter((app) => app.listing.integration === 'microsoft-365')
  assert.deepEqual(microsoft.map((app) => app.slug).sort(),
    ['microsoft-excel', 'microsoft-teams', 'onedrive', 'outlook-calendar', 'outlook-mail', 'sharepoint'])
  for (const app of microsoft) {
    assert.equal(app.listing.vendor, 'Microsoft')
    assert.ok(app.listing.shortDescription.length <= 120, `${app.slug} short description is too long`)
  }
})
