import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { CommsConnectionStartRequestSchema } from '../comms.js'
import {
  DEFAULT_MICROSOFT_CAPABILITIES,
  MICROSOFT_CAPABILITIES,
  MICROSOFT_IDENTITY_SCOPES,
  MicrosoftCapabilityListSchema,
  microsoftCapabilityIsGranted,
  microsoftScopesForCapabilities,
  normalizeMicrosoftScope,
  usableMicrosoftCapabilities,
} from '../microsoft-capabilities.js'

describe('microsoft capability catalog', () => {
  it('gives every capability a scope and unique ids', () => {
    const ids = MICROSOFT_CAPABILITIES.map((capability) => capability.id)
    assert.equal(new Set(ids).size, ids.length)
    for (const capability of MICROSOFT_CAPABILITIES) assert.ok(capability.scopes.length > 0)
  })

  it('keeps an unchanged client on mail only', () => {
    assert.deepEqual([...DEFAULT_MICROSOFT_CAPABILITIES], ['mail.read'])
  })

  it('always asks for the identity scopes, so a calendar-only connection proves its account', () => {
    const scopes = microsoftScopesForCapabilities(['calendar.read'])
    for (const scope of MICROSOFT_IDENTITY_SCOPES) assert.ok(scopes.includes(scope))
    assert.ok(scopes.includes('Calendars.Read'))
    assert.ok(!scopes.includes('Mail.Read'))
  })

  it('reads granted scopes in both forms Microsoft answers, case-insensitively', () => {
    // Microsoft's token response is documented with resource-qualified scopes
    // (`https://graph.microsoft.com/mail.read`); Graph also answers them bare.
    assert.equal(microsoftCapabilityIsGranted('calendar.read', ['Calendars.Read']), true)
    assert.equal(microsoftCapabilityIsGranted('calendar.read', ['https://graph.microsoft.com/calendars.read']), true)
    assert.equal(microsoftCapabilityIsGranted('mail.read', ['https://graph.microsoft.com/mail.read']), true)
  })

  it('fails closed on what was not granted', () => {
    assert.equal(microsoftCapabilityIsGranted('calendar.read', []), false)
    assert.equal(microsoftCapabilityIsGranted('calendar.read', ['Mail.Read', 'User.Read']), false)
    // ReadBasic is a narrower grant than the catalog asks for.
    assert.equal(microsoftCapabilityIsGranted('calendar.read', ['Calendars.ReadBasic']), false)
    assert.equal(microsoftCapabilityIsGranted('calendar.write', ['Calendars.Read']), false)
    // A scope of another resource with the same name is not a Graph scope.
    assert.equal(microsoftCapabilityIsGranted('calendar.read', ['https://outlook.office.com/Calendars.Read']), false)
    assert.equal(normalizeMicrosoftScope('api://other/Calendars.Read'), null)
    assert.equal(normalizeMicrosoftScope('   '), null)
  })

  it('lets the documented write scope satisfy its read capability, and nothing wider', () => {
    assert.equal(microsoftCapabilityIsGranted('calendar.read', ['Calendars.ReadWrite']), true)
    assert.equal(microsoftCapabilityIsGranted('mail.read', ['Calendars.ReadWrite']), false)
    assert.deepEqual(usableMicrosoftCapabilities(['Mail.Read', 'User.Read']), ['mail.read'])
    assert.deepEqual(usableMicrosoftCapabilities(['Calendars.ReadWrite']), ['calendar.read', 'calendar.write'])
  })

  it('rejects unknown capability ids', () => {
    assert.equal(MicrosoftCapabilityListSchema.safeParse(['calendar.read']).success, true)
    assert.equal(MicrosoftCapabilityListSchema.safeParse(['calendar.everything']).success, false)
    assert.equal(MicrosoftCapabilityListSchema.safeParse([]).success, false)
  })

  it('takes either catalog on the connect request', () => {
    assert.equal(CommsConnectionStartRequestSchema.safeParse({ capabilities: ['mail.read'] }).success, true)
    assert.equal(CommsConnectionStartRequestSchema.safeParse({ capabilities: ['gmail.read'] }).success, true)
    assert.equal(CommsConnectionStartRequestSchema.safeParse({ capabilities: ['nope'] }).success, false)
  })
})
