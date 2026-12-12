import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, computeScopeHash, sealSecret } from '@nessie/comms-connect'
import { CALENDAR_VISIBILITY_SETTING_KEY } from '@nessie/schemas'

import {
  calendarCapabilityUsable,
  loadUserCalendarCredential,
  MicrosoftCalendarConnectionError,
  selectUserCalendarConnection,
} from '../src/calendar-connections.js'
import { CommsCredentialCoordinatorError } from '../src/comms-credential-coordinator.js'
import { readCalendarVisibilities } from '../src/calendar-visibility.js'

const KEY_RING = 'calendar-connections-test-key'
const GOOGLE_READ = 'https://www.googleapis.com/auth/calendar.readonly'

test('a connection is a calendar only by the provider\'s own catalog, all of it, unblocked', () => {
  assert.equal(calendarCapabilityUsable({ provider: 'google', grantedScopes: [GOOGLE_READ] }, 'calendar.read'), true)
  assert.equal(calendarCapabilityUsable({ provider: 'google', grantedScopes: [GOOGLE_READ],
    disabledCapabilities: ['calendar.read'] }, 'calendar.read'), false)
  assert.equal(calendarCapabilityUsable({ provider: 'google', grantedScopes: [] }, 'calendar.read'), false)
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: ['Mail.Read', 'User.Read'] }, 'calendar.read'), false)
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: ['Calendars.Read'] }, 'calendar.read'), true)
  // Microsoft has no free/busy scope of its own: availability comes from the events.
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: ['Calendars.Read'] }, 'calendar.freebusy'), true)
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: ['Calendars.Read'] }, 'calendar.write'), false)
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: ['Calendars.ReadWrite'] }, 'calendar.write'), true)
  // A Microsoft block is the account page's own switch, enforced here because Microsoft cannot revoke one permission.
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: ['Calendars.ReadWrite'],
    disabledCapabilities: ['calendar.write'] }, 'calendar.write'), false)
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: ['Calendars.ReadWrite'],
    disabledCapabilities: ['calendar.write'] }, 'calendar.read'), true)
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: ['Calendars.Read'],
    disabledCapabilities: ['calendar.read'] }, 'calendar.freebusy'), false)
  assert.equal(calendarCapabilityUsable({ provider: 'slack', grantedScopes: [GOOGLE_READ] }, 'calendar.read'), false)
  assert.equal(calendarCapabilityUsable({ provider: 'microsoft', grantedScopes: 'Calendars.Read' }, 'calendar.read'), false)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('one calendar per person, across Google and Microsoft, and never another team\'s', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `calendar-connections-${randomUUID()}` } })
  const people = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@test.local` } })))
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Home' } })
    const otherProject = await prisma.project.create({ data: { organizationId: org.id, name: 'Work' } })
    const other = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Work' } })
    const connect = async (userId: string, provider: 'google' | 'microsoft', scopes: string[],
      extra: { teamId?: string; status?: 'active' | 'needs_reauthorization'; disabled?: string[] } = {}) => {
      const row = await prisma.commsConnection.create({ data: {
        organizationId: org.id, teamId: extra.teamId ?? team.id, ownerUserId: userId, provider,
        externalTenantId: 't', externalUserId: `${userId}@${provider}.test`, grantedScopes: scopes,
        status: extra.status ?? 'active', disabledCapabilities: extra.disabled ?? [],
        credentialAccessTokenCiphertext: sealSecret(KEY_RING, `token-${userId}-${provider}`, AT_REST_SECRET_PURPOSE.commsCredential),
        credentialExpiresAt: new Date(Date.now() + 3_600_000),
        credentialScopeHash: computeScopeHash(scopes),
      } })
      await prisma.commsConnection.update({
        where: { id: row.id },
        data: { credentialAccessTokenCiphertext: sealSecret(KEY_RING, `token-${row.id}`, AT_REST_SECRET_PURPOSE.commsCredential) },
      })
      return row
    }
    const [a, b, c, d, e, f, g] = people.map((person) => person.id) as
      [string, string, string, string, string, string, string]
    const googleA = await connect(a, 'google', [GOOGLE_READ])
    const microsoftB = await connect(b, 'microsoft', ['User.Read', 'Calendars.Read'])
    await connect(b, 'google', [GOOGLE_READ], { teamId: other.id })
    await connect(c, 'google', [GOOGLE_READ])
    await connect(c, 'microsoft', ['Calendars.Read'])
    const mailOnly = await connect(d, 'microsoft', ['User.Read', 'Mail.Read'])
    const expired = await connect(e, 'microsoft', ['Calendars.Read'], { status: 'needs_reauthorization' })
    await connect(f, 'google', [GOOGLE_READ], { disabled: ['calendar.read'] })
    const blockedMicrosoft = await connect(g, 'microsoft', ['Calendars.Read'], { disabled: ['calendar.read'] })

    const select = (userId: string) => selectUserCalendarConnection(prisma, {
      organizationId: org.id, teamId: team.id, userId, capabilityId: 'calendar.read' })
    assert.deepEqual(await select(a), { id: googleA.id, provider: 'google' })
    assert.deepEqual(await select(b), { id: microsoftB.id, provider: 'microsoft' }, 'the other team\'s Google is not considered')
    await assert.rejects(select(c), (error: unknown) =>
      error instanceof CommsCredentialCoordinatorError && error.code === 'AMBIGUOUS_ACCOUNT')
    await assert.rejects(select(d), (error: unknown) => error instanceof MicrosoftCalendarConnectionError
      && error.code === 'SCOPE_MISSING' && error.connectionId === mailOnly.id)
    await assert.rejects(select(e), (error: unknown) => error instanceof MicrosoftCalendarConnectionError
      && error.code === 'NEEDS_REAUTHORIZATION' && error.connectionId === expired.id)
    await assert.rejects(select(f), (error: unknown) =>
      error instanceof CommsCredentialCoordinatorError && error.code === 'CAPABILITY_BLOCKED')
    // A Microsoft calendar switched off on its account page names that switch, not a new consent.
    await assert.rejects(select(g), (error: unknown) => error instanceof MicrosoftCalendarConnectionError
      && error.code === 'CAPABILITY_BLOCKED' && error.connectionId === blockedMicrosoft.id)
    const nobody = await prisma.user.create({ data: { displayName: 'z', email: `z-${randomUUID()}@test.local` } })
    people.push(nobody)
    await assert.rejects(select(nobody.id), (error: unknown) =>
      error instanceof CommsCredentialCoordinatorError && error.code === 'CONNECTION_NOT_FOUND')
    await assert.rejects(selectUserCalendarConnection(prisma, { organizationId: org.id, teamId: team.id, userId: b,
      capabilityId: 'calendar.write' }), CommsCredentialCoordinatorError, 'read permission is not write permission')

    // Google calendar not approved for this installation's Google sign-in: a
    // Microsoft calendar still serves, and a Microsoft person hears Microsoft's
    // remedy, never the Google operator's. Google's refusal stands only when no
    // Microsoft account could have been the calendar.
    const configured = process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES
    process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES = 'gmail.read'
    try {
      assert.deepEqual(await select(b), { id: microsoftB.id, provider: 'microsoft' })
      await assert.rejects(select(d), (error: unknown) => error instanceof MicrosoftCalendarConnectionError
        && error.code === 'SCOPE_MISSING' && error.connectionId === mailOnly.id)
      await assert.rejects(select(g), (error: unknown) => error instanceof MicrosoftCalendarConnectionError
        && error.code === 'CAPABILITY_BLOCKED' && error.connectionId === blockedMicrosoft.id)
      await assert.rejects(select(a), (error: unknown) =>
        error instanceof CommsCredentialCoordinatorError && error.code === 'CAPABILITY_NOT_APPROVED')
    } finally {
      if (configured === undefined) delete process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES
      else process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES = configured
    }

    const credential = await loadUserCalendarCredential(prisma, { organizationId: org.id, teamId: team.id, userId: b,
      capabilityId: 'calendar.read', encryptionSecret: KEY_RING })
    assert.equal(credential.provider, 'microsoft')
    assert.equal(credential.credential.accessToken, `token-${microsoftB.id}`)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    await prisma.$disconnect()
  }
})

dbTest('a person\'s calendar choice is read from their own level only, and fails closed', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `calendar-visibility-${randomUUID()}` } })
  const otherOrg = await prisma.organization.create({ data: { name: `calendar-visibility-other-${randomUUID()}` } })
  const people = await Promise.all(['chose', 'never', 'broken', 'elsewhere'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@test.local` } })))
  const [chose, never, broken, elsewhere] = people.map((person) => person.id) as [string, string, string, string]
  try {
    for (const person of people) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'member' } })
      await prisma.organizationMember.create({ data: { organizationId: otherOrg.id, userId: person.id, role: 'member' } })
    }
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Home' } })
    const row = (data: { organizationId?: string; scope: 'organization' | 'team' | 'user'; userId?: string; teamId?: string; value: string }) =>
      prisma.scopedSetting.create({ data: { organizationId: data.organizationId ?? org.id, scope: data.scope,
        userId: data.userId ?? null, teamId: data.teamId ?? null, key: CALENDAR_VISIBILITY_SETTING_KEY,
        value: data.value, updatedByUserId: chose } })
    await row({ scope: 'user', userId: chose, value: 'nothing' })
    await row({ scope: 'user', userId: broken, value: 'every thing' })
    await row({ scope: 'user', userId: elsewhere, organizationId: otherOrg.id, value: 'everything' })
    // Rows an administrator could only have written around the guard: never read.
    await row({ scope: 'organization', value: 'everything' })
    await row({ scope: 'team', teamId: team.id, value: 'everything' })

    const read = await readCalendarVisibilities(prisma, { organizationId: org.id, userIds: [chose, never, broken, elsewhere] })
    assert.equal(read.get(chose), 'nothing')
    assert.equal(read.get(never), 'busy', 'no choice is the default, and an organisation row does not widen it')
    assert.equal(read.get(broken), 'nothing', 'a value that does not parse shows nothing')
    assert.equal(read.get(elsewhere), 'busy', 'another organisation\'s choice is not this one\'s')
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.organization.delete({ where: { id: otherOrg.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    await prisma.$disconnect()
  }
})
