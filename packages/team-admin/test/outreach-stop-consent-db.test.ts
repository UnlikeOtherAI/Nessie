import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { NEWSLETTER_CONSENT_WRITE_TOPIC } from '@nessie/schemas'

import { queueSmsStopConsent } from '../src/sms-stop-consent.js'
import { outreachFixture } from './outreach-fixture.js'

type Fixture = Awaited<ReturnType<typeof outreachFixture>>

/** A Clients contact known by a number and, when given, an email; linked to a CRM record when `linked`. */
const contact = async (f: Fixture, input: { number: string; emails: string[]; linked: boolean }) => {
  const now = new Date()
  const row = await f.prisma.commsContact.create({ data: { organizationId: f.organization.id, teamId: f.team.id } })
  const identity = (provider: 'email' | 'sms', senderKey: string) => f.prisma.commsContactIdentity.create({ data: {
    contactId: row.id, firstSeenAt: now, lastSeenAt: now, organizationId: f.organization.id, provider, senderKey,
    teamId: f.team.id } })
  await identity('sms', input.number)
  for (const email of input.emails) await identity('email', email)
  if (input.linked) {
    const authority = await f.prisma.commsCrmAuthority.upsert({ where: { organizationId_teamId: {
      organizationId: f.organization.id, teamId: f.team.id } }, update: {},
    create: { connectionRef: `crm-${randomUUID()}`, organizationId: f.organization.id, provider: 'deepcrm',
      teamId: f.team.id } })
    await f.prisma.commsContactRecordLink.create({ data: { authorityId: authority.id, contactId: row.id,
      providerRecordId: randomUUID(), recordType: 'person', source: 'manual' } })
  }
  return row
}

const consentJobs = (f: Fixture) => f.prisma.queueJob.findMany({ where: { topic: NEWSLETTER_CONSENT_WRITE_TOPIC,
  idempotencyKey: { startsWith: `newsletter-consent:${f.team.id}:` } } })

test('a STOP from a number the CRM knows declines marketing for every email that person is known by', async (t) => {
  const f = await outreachFixture(t)
  t.after(() => f.prisma.queueJob.deleteMany({ where: { topic: NEWSLETTER_CONSENT_WRITE_TOPIC,
    idempotencyKey: { startsWith: `newsletter-consent:${f.team.id}:` } } }).then(() => undefined))
  await contact(f, { emails: ['jana.novakova@example.cz', 'jana@firma.example'], linked: true,
    number: '+420777123456' })
  const at = new Date('2026-11-03T10:00:00.000Z')

  const queued = await f.prisma.$transaction((tx) => queueSmsStopConsent(tx, { at, number: '+420777123456',
    organizationId: f.organization.id, teamId: f.team.id }))
  assert.equal(queued, 2)
  const jobs = await consentJobs(f)
  assert.deepEqual(jobs.map((job) => (job.payload as { email: string }).email).sort(),
    ['jana.novakova@example.cz', 'jana@firma.example'])
  for (const job of jobs) {
    assert.deepEqual({ ...(job.payload as Record<string, unknown>), email: undefined }, { at: at.toISOString(),
      email: undefined, source: 'unsubscribe', state: 'declined', teamId: f.team.id })
  }

  // A replayed receipt is the same act: the same jobs, nothing more.
  await f.prisma.$transaction((tx) => queueSmsStopConsent(tx, { at, number: '+420777123456',
    organizationId: f.organization.id, teamId: f.team.id }))
  assert.equal((await consentJobs(f)).length, 2)
})

test('a STOP from a number with no CRM record, or from another team, writes no consent', async (t) => {
  const f = await outreachFixture(t)
  await contact(f, { emails: ['kunde@beispiel.de'], linked: false, number: '+4915112345678' })
  const stop = (number: string, teamId = f.team.id) => f.prisma.$transaction((tx) => queueSmsStopConsent(tx, {
    at: new Date(), number, organizationId: f.organization.id, teamId }))
  assert.equal(await stop('+4915112345678'), 0, 'a contact without a record names nobody in the CRM')
  assert.equal(await stop('+447700900999'), 0, 'a number nobody knows')
  await contact(f, { emails: ['who@example.test'], linked: true, number: '+447700900555' })
  assert.equal(await stop('+447700900555', f.otherTeam.id), 0, "another team's contact is not this team's")
  assert.equal((await consentJobs(f)).length, 0)
})
