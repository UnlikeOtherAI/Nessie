import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  CommsCapabilitiesPatchRequestSchema,
  CommsConnectionStartRequestSchema,
} from '../comms.js'
import {
  DEFAULT_MICROSOFT_CAPABILITIES,
  MICROSOFT_CAPABILITIES,
  MICROSOFT_IDENTITY_SCOPES,
  MicrosoftCapabilityIdSchema,
  MicrosoftCapabilityListSchema,
  selfGrantableMicrosoftCapabilities,
  getMicrosoftCapability,
  microsoftCapabilityIsGranted,
  microsoftScopesForCapabilities,
  normalizeMicrosoftScope,
  usableMicrosoftCapabilities,
} from '../microsoft-capabilities.js'

describe('microsoft capability catalog', () => {
  it('gives every capability a scope and unique ids', () => {
    const ids = MICROSOFT_CAPABILITIES.map((capability) => capability.id)
    assert.equal(new Set(ids).size, ids.length)
    // The list schema's bound counts the enum, so the enum and the catalog name the same ids.
    assert.deepEqual([...ids].sort(), [...MicrosoftCapabilityIdSchema.options].sort())
    for (const capability of MICROSOFT_CAPABILITIES) {
      assert.ok(capability.scopes.length > 0, `${capability.id} has no scope`)
      assert.ok(capability.explains.length > 0)
    }
  })

  it('covers mail, the calendar and the Microsoft 365 apps, each under its product', () => {
    assert.deepEqual(
      [...new Set(MICROSOFT_CAPABILITIES.map((capability) => capability.product))].sort(),
      ['microsoft-excel', 'microsoft-teams', 'onedrive', 'outlook-calendar', 'outlook-mail', 'sharepoint'],
    )
    assert.equal(getMicrosoftCapability('calendar.write').product, 'outlook-calendar')
  })

  it('keeps an unchanged client on mail only and exposes opt-in write and send mail capabilities', () => {
    assert.deepEqual([...DEFAULT_MICROSOFT_CAPABILITIES], ['mail.read'])
    assert.deepEqual(
      microsoftScopesForCapabilities(DEFAULT_MICROSOFT_CAPABILITIES).sort(),
      ['Mail.Read', 'User.Read', 'email', 'offline_access', 'openid', 'profile'].sort(),
    )
    assert.deepEqual(getMicrosoftCapability('mail.write').scopes, ['Mail.ReadWrite'])
    assert.deepEqual(getMicrosoftCapability('mail.send').scopes, ['Mail.Send'])
    assert.equal(microsoftCapabilityIsGranted('mail.read', ['Mail.ReadWrite']), true)
    assert.equal(microsoftCapabilityIsGranted('mail.send', ['Mail.ReadWrite']), false)
  })

  it('de-duplicates what a capability set asks for', () => {
    const scopes = microsoftScopesForCapabilities(['onedrive.read', 'onedrive.read'])
    for (const identity of MICROSOFT_IDENTITY_SCOPES) assert.ok(scopes.includes(identity), identity)
    assert.equal(new Set(scopes).size, scopes.length)
  })

  it('records which permissions need an administrator, and never preselects them', () => {
    const adminOnly = MICROSOFT_CAPABILITIES.filter((capability) => capability.adminConsent).map(({ id }) => id)
    assert.deepEqual(adminOnly, ['teams.channels.read'])
    assert.deepEqual(getMicrosoftCapability('teams.channels.read').scopes, ['ChannelMessage.Read.All'])
    for (const id of adminOnly) assert.equal(selfGrantableMicrosoftCapabilities().includes(id), false)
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
    // All-of: Teams needs both of its scopes, in any case.
    assert.equal(microsoftCapabilityIsGranted('teams.teams.read', ['Team.ReadBasic.All']), false)
    assert.equal(microsoftCapabilityIsGranted('teams.teams.read', ['team.readbasic.all', 'CHANNEL.READBASIC.ALL']), true)
    assert.equal(microsoftCapabilityIsGranted('onedrive.read', ['https://graph.microsoft.com/Files.Read']), true)
    assert.equal(microsoftCapabilityIsGranted('sharepoint.read', []), false)
  })

  it('lets the documented write scope satisfy its read capability, and nothing wider', () => {
    assert.equal(microsoftCapabilityIsGranted('calendar.read', ['Calendars.ReadWrite']), true)
    assert.equal(microsoftCapabilityIsGranted('mail.read', ['Calendars.ReadWrite']), false)
    assert.deepEqual(usableMicrosoftCapabilities(['Mail.Read', 'User.Read']), ['mail.read'])
    assert.deepEqual(usableMicrosoftCapabilities(['Calendars.ReadWrite']), ['calendar.read', 'calendar.write'])
    // Files.ReadWrite is not read as Files.Read: only the two documented widenings.
    assert.deepEqual(usableMicrosoftCapabilities(['Files.ReadWrite']), ['excel.write'])
  })

  it('drops a locally blocked capability from what a connection can use', () => {
    const granted = ['Calendars.Read', 'Calendars.ReadWrite', 'Files.Read']
    assert.deepEqual(usableMicrosoftCapabilities(granted), ['calendar.read', 'calendar.write', 'onedrive.read'])
    assert.deepEqual(usableMicrosoftCapabilities(granted, ['calendar.write']), ['calendar.read', 'onedrive.read'])
  })

  it('rejects unknown capability ids', () => {
    assert.equal(MicrosoftCapabilityListSchema.safeParse(['calendar.read']).success, true)
    assert.equal(MicrosoftCapabilityListSchema.safeParse(['calendar.everything']).success, false)
    assert.equal(MicrosoftCapabilityListSchema.safeParse([]).success, false)
  })

  it('takes either catalog on the connect request', () => {
    assert.equal(CommsConnectionStartRequestSchema.safeParse({ capabilities: ['mail.read'] }).success, true)
    assert.equal(CommsConnectionStartRequestSchema.safeParse({ capabilities: ['gmail.read'] }).success, true)
    assert.equal(CommsConnectionStartRequestSchema.safeParse({ capabilities: ['teams.chats.read'] }).success, true)
    assert.equal(CommsConnectionStartRequestSchema.safeParse({ capabilities: ['nope'] }).success, false)
  })

  it('lets the shared block request carry Microsoft capabilities', () => {
    assert.equal(CommsCapabilitiesPatchRequestSchema.safeParse({ disabledCapabilities: ['excel.write'] }).success, true)
    assert.equal(CommsCapabilitiesPatchRequestSchema.safeParse({ disabledCapabilities: ['calendar.read'] }).success, true)
    assert.equal(CommsCapabilitiesPatchRequestSchema.safeParse({ disabledCapabilities: ['nope'] }).success, false)
  })
})
