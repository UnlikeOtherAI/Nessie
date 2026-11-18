import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { GmailApiError, GmailReauthorizationRequiredError } from '@nessie/comms-google'
import { MicrosoftApiError } from '@nessie/comms-microsoft'
import { visibleUserAlertWhere } from '@nessie/db'

import { noteCalendarFailure } from '../src/calendar-connections.js'
import { markCommsConnectionNeedsReauthorization } from '../src/comms-credential-coordinator.js'
import {
  classifyCalendarFailure, markMailboxNeedsReauthorizationWithHealth, recordCommsConnectionHealth,
} from '../src/connection-health.js'

/**
 * A person's own mail or calendar connection that stops working tells its
 * owner once per change of state, with the remedy, and never a teammate
 * (docs/standards/capability-health-alerts.md → "A person's mail and calendar").
 */

test('a calendar failure is classified from the provider\'s typed error, never its words', () => {
  assert.equal(classifyCalendarFailure(new GmailReauthorizationRequiredError()), 'sign_in_again')
  assert.equal(classifyCalendarFailure({ needsReauthorization: true }), 'sign_in_again')
  assert.equal(classifyCalendarFailure(new GmailApiError({ status: 403, retryable: false, operation: 'events.list',
    reason: 'insufficientPermissions', scopeMissing: true })), 'calendar_not_allowed')
  assert.equal(classifyCalendarFailure(new MicrosoftApiError({ status: 403, retryable: false, operation: 'calendarView',
    code: 'ErrorAccessDenied', authorizationBlocked: true })), 'calendar_not_allowed')
  // A rate limit, an outage or anything else changes nothing.
  assert.equal(classifyCalendarFailure(new GmailApiError({ status: 429, retryable: true, operation: 'events.list' })), null)
  assert.equal(classifyCalendarFailure(new MicrosoftApiError({ status: 503, retryable: true, operation: 'calendarView' })), null)
  assert.equal(classifyCalendarFailure(new Error('insufficient permissions to read the calendar')), null)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the owner is told once per change of state, a teammate never, and connecting again rings nothing', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `connection-health-${randomUUID()}` } })
  const [owner, teammate] = await Promise.all(['owner', 'teammate'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@test.local` } })))
  assert.ok(owner && teammate)
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Home' } })
    for (const person of [owner, teammate]) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'member' } })
      await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
    }
    const connection = await prisma.commsConnection.create({ data: {
      organizationId: org.id, teamId: team.id, ownerUserId: owner.id, provider: 'google',
      externalTenantId: 't', externalUserId: 'sarah@gmail.test', grantedScopes: [], status: 'active',
    } })
    const alerts = (userId: string) => prisma.userAlert.findMany({
      where: { userId, kind: 'connection_health' }, orderBy: { createdAt: 'asc' } })
    const visible = (userId: string) => prisma.userAlert.count({
      where: visibleUserAlertWhere({ organizationId: org.id, userId, teamId: team.id }) })
    const health = () => prisma.commsConnection.findUniqueOrThrow({ where: { id: connection.id },
      select: { status: true, healthReason: true, healthRevision: true } })

    // The provider refuses the saved sign-in.
    await markCommsConnectionNeedsReauthorization(prisma, connection.id)
    assert.deepEqual(await health(), { status: 'needs_reauthorization', healthReason: 'sign_in_again', healthRevision: 1 })
    const first = await alerts(owner.id)
    assert.equal(first.length, 1)
    assert.equal(first[0]?.eventKey, `connection-health:comms:${connection.id}:1`)
    assert.equal(first[0]?.commsConnectionId, connection.id)
    assert.deepEqual(first[0]?.metadata, { source: 'comms', reason: 'sign_in_again', provider: 'google',
      account: 'sarah@gmail.test' })
    assert.equal(await visible(owner.id), 1)
    assert.equal((await alerts(teammate.id)).length, 0)
    assert.equal(await visible(teammate.id), 0)

    // The same failure again, from another path or replica, is no new change of state.
    await markCommsConnectionNeedsReauthorization(prisma, connection.id)
    await noteCalendarFailure(prisma, connection.id, new GmailReauthorizationRequiredError())
    assert.equal((await health()).healthRevision, 1)
    assert.equal((await alerts(owner.id)).length, 1)

    // Connecting again is the explicit recovery: the row stops surfacing, nothing rings.
    await prisma.commsConnection.update({ where: { id: connection.id }, data: { status: 'active' } })
    assert.equal(await recordCommsConnectionHealth(prisma, { connectionId: connection.id, reason: null }), 2)
    assert.equal((await alerts(owner.id)).length, 1)
    assert.equal(await visible(owner.id), 0)
    assert.equal(await recordCommsConnectionHealth(prisma, { connectionId: connection.id, reason: null }), null)

    // Later the provider stops letting Nessie read the calendar: a new state, a new row.
    await noteCalendarFailure(prisma, connection.id, new GmailApiError({ status: 403, retryable: false,
      operation: 'events.list', scopeMissing: true }))
    assert.deepEqual(await health(), { status: 'active', healthReason: 'calendar_not_allowed', healthRevision: 3 })
    const second = await alerts(owner.id)
    assert.equal(second.length, 2)
    assert.equal(second[1]?.eventKey, `connection-health:comms:${connection.id}:3`)
    assert.equal((second[1]?.metadata as { reason?: string }).reason, 'calendar_not_allowed')
    assert.equal(await visible(owner.id), 2)
    // A transient failure changes nothing.
    await noteCalendarFailure(prisma, connection.id, new GmailApiError({ status: 429, retryable: true, operation: 'x' }))
    assert.equal((await health()).healthRevision, 3)

    // Disconnected, it neither surfaces nor changes.
    await prisma.commsConnection.update({ where: { id: connection.id }, data: { status: 'disconnected' } })
    assert.equal(await visible(owner.id), 0)
    assert.equal(await recordCommsConnectionHealth(prisma, { connectionId: connection.id, reason: 'sign_in_again' }), null)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, teammate.id] } } })
    await prisma.$disconnect()
  }
})

dbTest('a personal mailbox that stops signing in tells its owner once; a shared team mailbox tells nobody', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mailbox-health-${randomUUID()}` } })
  const owner = await prisma.user.create({ data: { displayName: 'owner', email: `owner-${randomUUID()}@test.local` } })
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Home' } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: 'member' } })
    const mailbox = (extra: { ownerUserId?: string; teamId?: string }) => prisma.mailboxConnection.create({ data: {
      organizationId: org.id, label: 'Mail', address: `mail-${randomUUID()}@icloud.test`, imapHost: 'imap.test',
      imapPort: 993, smtpHost: 'smtp.test', smtpPort: 587, username: 'u', ...extra,
    } })
    const personal = await mailbox({ ownerUserId: owner.id })
    const shared = await mailbox({ teamId: team.id })
    const mark = (connectionId: string) => markMailboxNeedsReauthorizationWithHealth(prisma, {
      connectionId, statusReason: 'The mailbox refused the password.' })

    assert.equal(await mark(personal.id), true)
    assert.equal(await mark(personal.id), false, 'already failing: no second change of state')
    const rows = await prisma.userAlert.findMany({ where: { kind: 'connection_health', organizationId: org.id } })
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.userId, owner.id)
    assert.equal(rows[0]?.eventKey, `connection-health:mailbox:${personal.id}:1`)
    assert.equal(rows[0]?.mailboxConnectionId, personal.id)
    assert.equal(await prisma.userAlert.count({
      where: visibleUserAlertWhere({ organizationId: org.id, userId: owner.id, teamId: team.id }) }), 1)

    assert.equal(await mark(shared.id), true)
    assert.equal(await prisma.userAlert.count({ where: { kind: 'connection_health', organizationId: org.id } }), 1)

    // Working again (the owner tested it with a new password), the row stops surfacing.
    await prisma.mailboxConnection.update({ where: { id: personal.id }, data: { status: 'active', statusReason: null } })
    assert.equal(await prisma.userAlert.count({
      where: visibleUserAlertWhere({ organizationId: org.id, userId: owner.id, teamId: team.id }) }), 0)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
