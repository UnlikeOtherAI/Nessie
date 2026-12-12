import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { NEWSLETTER_CONSENT_WRITE_TOPIC } from '@nessie/schemas'

import { startCommsEmailConversation } from '../src/comms-email-start.js'
import type { ConnectedMailDeps } from '../src/connected-mail.js'
import {
  issueNewsletterRecipientToken,
  issueOutreachRecipientToken,
  verifyNewsletterRecipientToken,
  verifyOutreachRecipientToken,
} from '../src/newsletter-tokens.js'
import { outreachHardStops } from '../src/outreach/stops.js'
import {
  outreachEmailCompliance,
  outreachFooterLanguage,
  readOutreachUnsubscribe,
  resubscribeOutreachRecipient,
  unsubscribeOutreachRecipient,
} from '../src/outreach/unsubscribe.js'
import { personSmsPrepaidAuthority } from '../src/uoa-billing/person-sms-prepaid.js'
import { outreachFixture } from './outreach-fixture.js'

type Fixture = Awaited<ReturnType<typeof outreachFixture>>

const secret = 'outreach-unsubscribe-test-secret'
const origins = { admin: 'https://nessie.example', api: 'https://api.nessie.example' }

const consentJobs = (f: Fixture) => f.prisma.queueJob.findMany({ where: { topic: NEWSLETTER_CONSENT_WRITE_TOPIC,
  idempotencyKey: { startsWith: `newsletter-consent:${f.team.id}:` } }, orderBy: { enqueuedAt: 'asc' } })

const cleanConsentJobs = (f: Fixture) => f.prisma.queueJob.deleteMany({ where: {
  topic: NEWSLETTER_CONSENT_WRITE_TOPIC, idempotencyKey: { startsWith: `newsletter-consent:${f.team.id}:` } } })

/** An email batch's recipients, read and waiting: rows a token can name. */
const emailRecipients = async (f: Fixture, addresses: string[]) => {
  const batch = await f.readyBatch({ audience: { items: addresses.map((to) => ({ name: 'Jana Nováková', to })),
    kind: 'addresses' }, endpointId: f.email.id, subject: 'Sobotní akce' })
  return f.prisma.outreachRecipient.findMany({ where: { batchId: batch.id }, orderBy: { address: 'asc' } })
}

test("an outreach token is the newsletter's signed shape under its own kind and o: mark, and neither stands in for the other",
  () => {
    const id = randomUUID()
    const outreach = issueOutreachRecipientToken(id, secret)
    assert.ok(outreach.startsWith('o:'))
    assert.equal(verifyOutreachRecipientToken(outreach, secret), id)
    assert.equal(verifyNewsletterRecipientToken(outreach, secret), null)
    assert.equal(verifyOutreachRecipientToken(issueNewsletterRecipientToken(id, secret), secret), null)
    assert.equal(verifyOutreachRecipientToken(`o:${issueNewsletterRecipientToken(id, secret)}`, secret), null,
      'a newsletter signature with the mark added is still not an outreach token')
    assert.equal(verifyOutreachRecipientToken(outreach, 'another-secret'), null)
  })

test("a marketing email ends with the newsletter's footer in the recipient's language; a service email has none",
  async (t) => {
    const f = await outreachFixture(t)
    await f.prisma.team.update({
      where: { id: f.team.id },
      data: {
        newsletterSettings: {
          picturesSpaceId: null, picturesFolderPageId: null, postalAddress: 'Náměstí Míru 1\n120 00 Praha',
          challengeProvider: null, challengeSiteKey: null, challengeSecretRef: null, brand: {},
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        },
      },
    })
    const recipientId = randomUUID()
    const batch = { organizationId: f.organization.id, purpose: 'marketing', teamId: f.team.id }
    const czech = await outreachEmailCompliance(f.prisma, { batch, origins, recipient: { id: recipientId,
      language: 'cs' }, secret })
    assert.ok(czech)
    assert.match(czech.footer, /^----------\n\n/u)
    assert.ok(czech.footer.includes('Tento e-mail dostáváte, protože jste v seznamu odběratelů Front desk.'))
    const token = issueOutreachRecipientToken(recipientId, secret)
    assert.ok(czech.footer.includes(
      `Odhlásit všechny newslettery od Front desk: ${origins.admin}/newsletter/unsubscribe/${token}?scope=all`))
    assert.ok(czech.footer.includes('Náměstí Míru 1\n120 00 Praha'))
    assert.ok(!czech.footer.includes('Odhlásit se z tohoto seznamu'), 'a batch has no list of its own to leave')
    assert.deepEqual(czech.listUnsubscribe, { url: `${origins.api}/api/newsletter/unsubscribe/${token}` })

    const german = await outreachEmailCompliance(f.prisma, { batch, origins, recipient: { id: recipientId,
      language: 'de-AT' }, secret })
    assert.ok(german?.footer.includes('Alle Newsletter von Front desk abbestellen'))
    assert.equal(outreachFooterLanguage('pt-BR'), 'en-GB', 'a language Nessie has no footer in reads English')
    assert.equal(await outreachEmailCompliance(f.prisma, { batch: { ...batch, purpose: 'service' }, origins,
      recipient: { id: recipientId, language: 'cs' }, secret }), null)
  })

test('leaving from an outreach email stops every newsletter and outreach email to the address and declines marketing',
  async (t) => {
    const f = await outreachFixture(t)
    t.after(() => cleanConsentJobs(f).then(() => undefined))
    const [jana, other] = await emailRecipients(f, ['jana@firma.example', 'petr@firma.example'])
    assert.ok(jana && other)
    assert.deepEqual(await readOutreachUnsubscribe(f.prisma, jana.id),
      { email: 'jana@firma.example', scope: null, teamName: 'Front desk' })

    const left = await unsubscribeOutreachRecipient(f.prisma, { reason: null, recipientId: jana.id })
    assert.deepEqual(left, { email: 'jana@firma.example', scope: 'all', teamName: 'Front desk' })
    const stops = await f.prisma.newsletterSuppression.findMany({ where: { teamId: f.team.id } })
    assert.deepEqual(stops.map((row) => [row.email, row.kind, row.scopeKey]),
      [['jana@firma.example', 'unsubscribed', 'all']])
    const declined = await consentJobs(f)
    assert.deepEqual(declined.map((job) => (job.payload as { email: string; state: string })).map(
      (payload) => [payload.email, payload.state]), [['jana@firma.example', 'declined']])
    // The next batch's second look reads the same skip list.
    const later = await outreachHardStops(f.prisma, { audience: { items: [], kind: 'addresses' },
      channel: 'email', endpointId: f.email.id, id: randomUUID(), teamId: f.team.id },
    ['jana@firma.example', 'petr@firma.example'], new Date())
    assert.deepEqual([...later.entries()], [['jana@firma.example', 'suppressed']])

    const back = await resubscribeOutreachRecipient(f.prisma, jana.id)
    assert.deepEqual(back?.scope, null)
    assert.equal(await f.prisma.newsletterSuppression.count({ where: { teamId: f.team.id } }), 0)
    const states = (await consentJobs(f)).map((job) => (job.payload as { state: string }).state)
    assert.deepEqual(states, ['declined', 'confirmed'])
  })

test('a token for a text, or for nobody, opens no unsubscribe page', async (t) => {
  const f = await outreachFixture(t)
  const batch = await f.readyBatch({ audience: { items: [{ name: 'Jana', to: '+420777123456' }], kind: 'addresses' } })
  const text = await f.prisma.outreachRecipient.findFirstOrThrow({ where: { batchId: batch.id } })
  assert.equal(await readOutreachUnsubscribe(f.prisma, text.id), null)
  assert.equal(await unsubscribeOutreachRecipient(f.prisma, { reason: null, recipientId: randomUUID() }), null)
})

test("the mailbox sends a marketing email's one-click unsubscribe header, and the footer in its words", async (t) => {
  const f = await outreachFixture(t)
  const encryptionSecret = 'outreach-mailbox-test-key'
  const mailbox = await f.prisma.mailboxConnection.create({ data: { address: `desk-${randomUUID()}@example.test`,
    imapHost: 'imap.example.test', imapPort: 993, label: 'Desk', organizationId: f.organization.id,
    smtpHost: 'smtp.example.test', smtpPort: 587, status: 'active', teamId: f.team.id,
    username: 'desk@example.test' } })
  await f.prisma.mailboxConnectionCredential.create({ data: { connectionId: mailbox.id,
    secretCiphertext: sealSecret(encryptionSecret, 'fixture-only-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } })
  const endpoint = await f.prisma.commsEndpoint.create({ data: { address: mailbox.address,
    createdAt: new Date(Date.now() - 86_400_000), externalAccountId: mailbox.id, label: 'Desk', mailboxConnectionId: mailbox.id, monitorUserId: f.user.id,
    organizationId: f.organization.id, provider: 'email', status: 'active', teamId: f.team.id } })
  await f.prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, grantedByUserId: f.user.id,
    role: 'manager', userId: f.user.id } })
  const sent: Parameters<NonNullable<ConnectedMailDeps['sendMailbox']>>[1][] = []
  const deps: ConnectedMailDeps = { encryptionSecret, sendMailbox: async (_endpoints, mail) => { sent.push(mail) },
    threadTokenSecret: 'outreach-thread-key' }
  const listUnsubscribe = { url: `${origins.api}/api/newsletter/unsubscribe/${issueOutreachRecipientToken(randomUUID(),
    secret)}` }
  const body = 'Hallo Jana, diesen Samstag gibt es 20 % Rabatt.\n\n----------\n\nAlle Newsletter abbestellen: …'
  const started = await startCommsEmailConversation(f.prisma, { author: { kind: 'person', userId: f.user.id },
    authorize: async () => true, body, endpointId: endpoint.id, idempotencyKey: randomUUID(), listUnsubscribe,
    organizationId: f.organization.id, subject: 'Samstagsangebot', teamId: f.team.id, to: 'kunde@beispiel.de' }, deps)
  assert.equal(started.deliveryState, 'sent')
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0]!.listUnsubscribe, listUnsubscribe)
  assert.ok(sent[0]!.text.startsWith(body))

  // Another team's channel is not this team's to send from.
  await assert.rejects(startCommsEmailConversation(f.prisma, { author: { kind: 'person', userId: f.user.id },
    authorize: async () => true, body, endpointId: endpoint.id, idempotencyKey: randomUUID(),
    organizationId: f.organization.id, subject: 'Samstagsangebot', teamId: f.otherTeam.id, to: 'kunde@beispiel.de' },
  deps), { code: 'NOT_FOUND' })
})

test('without an SMS runtime key no person is charged for a text', async () => {
  const saved = process.env.UOA_SMS_RUNTIME_APP_KEY_NESSIE
  delete process.env.UOA_SMS_RUNTIME_APP_KEY_NESSIE
  try {
    assert.equal(await personSmsPrepaidAuthority({} as never, { actor: {} as never, provider: {} as never,
      teamId: randomUUID() }), null)
  } finally {
    if (saved !== undefined) process.env.UOA_SMS_RUNTIME_APP_KEY_NESSIE = saved
  }
})
