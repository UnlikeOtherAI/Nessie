import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildAuthorizeUrl, getCommsOAuthConfig, resolveStartCapabilities } from '../src/services/comms/oauth-config.js'

/**
 * What `POST /api/v1/comms/connections/:provider/start` asks each provider for,
 * from its own capability catalog (docs/standards/microsoft-calendar.md).
 */

test('an unchanged Microsoft connect still asks for mail only', () => {
  assert.deepEqual(resolveStartCapabilities('microsoft', undefined), { ok: true })
  const scopes = getCommsOAuthConfig('microsoft', { slackPostingEnabled: false })!.scopes
  assert.ok(scopes.includes('Mail.Read'))
  assert.ok(!scopes.some((scope) => scope.startsWith('Calendars.')))
})

test('allowing the calendar on a Microsoft account asks for the calendar and identity, not mail write', () => {
  const requested = resolveStartCapabilities('microsoft', ['calendar.read'])
  assert.equal(requested.ok, true)
  if (!requested.ok) return
  assert.deepEqual(requested.capabilities, ['calendar.read'])
  assert.ok(requested.scopes!.includes('Calendars.Read'))
  assert.ok(requested.scopes!.includes('User.Read'))
  assert.ok(requested.scopes!.includes('offline_access'))
  assert.ok(!requested.scopes!.includes('Calendars.ReadWrite'))
  assert.ok(!requested.scopes!.includes('Mail.Send'))

  // The route asks for the union with what the connection holds, so a grant never narrows.
  const held = ['https://graph.microsoft.com/Mail.Read', 'https://graph.microsoft.com/User.Read', 'openid']
  const url = new URL(buildAuthorizeUrl({
    config: getCommsOAuthConfig('microsoft', { slackPostingEnabled: false })!,
    clientId: 'client-id',
    redirectUri: 'https://api.example.test/api/comms/connections/microsoft/callback',
    state: 'state',
    scopes: [...new Set([...held, ...requested.scopes!])],
    loginHint: 'dad@example.test',
  }))
  const asked = url.searchParams.get('scope')!.split(' ')
  assert.ok(asked.includes('https://graph.microsoft.com/Mail.Read'))
  assert.ok(asked.includes('Calendars.Read'))
  assert.equal(url.searchParams.get('prompt'), null, 'adding a scope does not force the consent screen')
})

test('allowing changes asks for write, explicitly', () => {
  const requested = resolveStartCapabilities('microsoft', ['calendar.read', 'calendar.write'])
  assert.equal(requested.ok && requested.scopes!.includes('Calendars.ReadWrite'), true)
})

test('a provider is asked only from its own catalog', () => {
  assert.deepEqual(resolveStartCapabilities('microsoft', ['gmail.read']), { ok: false })
  assert.deepEqual(resolveStartCapabilities('google', ['mail.read']), { ok: false })
  assert.deepEqual(resolveStartCapabilities('slack', ['calendar.read']), { ok: false })
  assert.deepEqual(resolveStartCapabilities('slack', undefined), { ok: true })
  // Google keeps its default set when none is named, exactly as before.
  const google = resolveStartCapabilities('google', undefined)
  assert.equal(google.ok && google.capabilities!.includes('gmail.read'), true)
  const calendar = resolveStartCapabilities('google', ['calendar.read'])
  assert.equal(calendar.ok && calendar.scopes!.includes('https://www.googleapis.com/auth/calendar.readonly'), true)
})
