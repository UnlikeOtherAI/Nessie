import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  CommsConnectionStartRequestSchema,
  CommsCapabilitiesPatchRequestSchema,
} from '../comms.js'
import {
  DEFAULT_MICROSOFT_CAPABILITIES,
  MICROSOFT_CAPABILITIES,
  MICROSOFT_IDENTITY_SCOPES,
  MicrosoftCapabilityListSchema,
  SELF_GRANTABLE_MICROSOFT_CAPABILITIES,
  getMicrosoftCapability,
  microsoftCapabilityIsGranted,
  microsoftScopesForCapabilities,
  usableMicrosoftCapabilities,
} from '../microsoft-capabilities.js'

describe('microsoft capability catalog', () => {
  it('gives every capability a scope, a product and unique ids', () => {
    const ids = MICROSOFT_CAPABILITIES.map((capability) => capability.id)
    assert.equal(new Set(ids).size, ids.length)
    for (const capability of MICROSOFT_CAPABILITIES) {
      assert.ok(capability.scopes.length > 0, `${capability.id} has no scope`)
      assert.ok(capability.explains.length > 0)
      assert.ok(capability.product.length > 0)
    }
  })

  it('covers the five products this tranche lists, plus the existing mail import', () => {
    assert.deepEqual(
      [...new Set(MICROSOFT_CAPABILITIES.map((capability) => capability.product))].sort(),
      ['microsoft-excel', 'microsoft-teams', 'onedrive', 'outlook-calendar', 'outlook-mail', 'sharepoint'],
    )
  })

  it('keeps an unchanged first connection mail-only', () => {
    assert.deepEqual(DEFAULT_MICROSOFT_CAPABILITIES, ['outlook.mail.read'])
    assert.deepEqual(
      microsoftScopesForCapabilities(DEFAULT_MICROSOFT_CAPABILITIES).sort(),
      ['Mail.Read', 'User.Read', 'email', 'offline_access', 'openid', 'profile'].sort(),
    )
  })

  it('always asks for the identity scopes, de-duplicated', () => {
    const scopes = microsoftScopesForCapabilities(['onedrive.read', 'onedrive.read'])
    for (const identity of MICROSOFT_IDENTITY_SCOPES) assert.ok(scopes.includes(identity), identity)
    assert.equal(new Set(scopes).size, scopes.length)
  })

  it('records which permissions need an administrator, and never preselects them', () => {
    const adminOnly = MICROSOFT_CAPABILITIES.filter((capability) => capability.adminConsent).map(({ id }) => id)
    assert.deepEqual(adminOnly, ['teams.channels.read'])
    assert.deepEqual(getMicrosoftCapability('teams.channels.read').scopes, ['ChannelMessage.Read.All'])
    for (const id of adminOnly) assert.equal(SELF_GRANTABLE_MICROSOFT_CAPABILITIES.includes(id), false)
  })

  it('reads granted scopes all-of, in either spelling and any case', () => {
    assert.equal(microsoftCapabilityIsGranted('teams.teams.read', ['Team.ReadBasic.All']), false)
    assert.equal(microsoftCapabilityIsGranted('teams.teams.read', ['team.readbasic.all', 'CHANNEL.READBASIC.ALL']), true)
    assert.equal(microsoftCapabilityIsGranted('onedrive.read', ['https://graph.microsoft.com/Files.Read']), true)
    // A broader grant is not silently read as a narrower one: the catalog names
    // the exact permission each operation was built against.
    assert.equal(microsoftCapabilityIsGranted('outlook.calendar.read', ['Calendars.ReadWrite']), false)
    assert.equal(microsoftCapabilityIsGranted('sharepoint.read', []), false)
  })

  it('drops a locally blocked capability from what a connection can use', () => {
    const granted = ['Calendars.Read', 'Calendars.ReadWrite', 'Files.Read']
    assert.deepEqual(usableMicrosoftCapabilities({ grantedScopes: granted, disabledCapabilities: [] }),
      ['outlook.calendar.read', 'outlook.calendar.write', 'onedrive.read'])
    assert.deepEqual(
      usableMicrosoftCapabilities({ grantedScopes: granted, disabledCapabilities: ['outlook.calendar.write'] }),
      ['outlook.calendar.read', 'onedrive.read'],
    )
  })

  it('refuses an unknown or empty capability list', () => {
    assert.equal(MicrosoftCapabilityListSchema.safeParse([]).success, false)
    assert.equal(MicrosoftCapabilityListSchema.safeParse(['files.everything']).success, false)
    assert.equal(MicrosoftCapabilityListSchema.safeParse(['excel.write']).success, true)
  })

  it('lets the shared start and block requests carry Microsoft capabilities', () => {
    assert.equal(CommsConnectionStartRequestSchema.safeParse({ capabilities: ['teams.chats.read'] }).success, true)
    assert.equal(CommsCapabilitiesPatchRequestSchema.safeParse({ disabledCapabilities: ['excel.write'] }).success, true)
    assert.equal(CommsCapabilitiesPatchRequestSchema.safeParse({ disabledCapabilities: ['nope'] }).success, false)
  })
})
