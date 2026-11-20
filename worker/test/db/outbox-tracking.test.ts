import assert from 'node:assert/strict'
import { claimOutboxItemForSend, prepareOutboxItems, sendOutboxClaim } from '@nessie/team-admin'
import { outreachWorkerFixture } from './outreach-fixture.js'
import { withSmtp } from './clients-email-smtp-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('the email leaving the Outbox carries a pixel only when both switches allow it', async (t) => {
  const f = await outreachWorkerFixture(t)
  const secret = 'outbox-tracking-wire-fixture'
  const endpoint = await f.emailChannel(secret)
  // The loopback fixture supplies the connected socket used by the implicit-TLS handshake.
  await f.prisma.mailboxConnection.update({ where: { id: endpoint.mailboxConnectionId! },
    data: { smtpPort: 465, smtpSecurity: 'tls' } })
  const agent = await f.prisma.agent.create({ data: { name: 'Sales',
    organizationId: f.organization.id, role: 'Sales' } })
  const oldOrigin = process.env.NESSIE_API_PUBLIC_URL
  process.env.NESSIE_API_PUBLIC_URL = 'https://outbox.example'
  t.after(() => {
    if (oldOrigin === undefined) delete process.env.NESSIE_API_PUBLIC_URL
    else process.env.NESSIE_API_PUBLIC_URL = oldOrigin
  })
  await withSmtp(async (sendMailbox, received) => {
    for (const [index, trackOpens] of [true, false, true].entries()) {
      if (index === 2) await f.prisma.team.update({ where: { id: f.team.id }, data: { outboxTrackingEnabled: false } })
      const message = { body: 'A message with <brackets>.', subject: 'A sample', trackOpens }
      const prepared = await f.prisma.$transaction((tx) => prepareOutboxItems(tx, {
        agentId: agent.id, channel: 'email', endpointId: endpoint.id, now: new Date(),
        organizationId: f.organization.id,
        requestedByUserId: f.user.id, request: { title: 'Samples' }, runId: null, teamId: f.team.id, threadId: null,
        messages: [{ body: message.body, subject: message.subject, reason: 'Requested sample',
          to: { address: 'person@example.test', name: 'Pat' } }],
      }))
      const id = prepared.created[0]!.id
      const claim = await f.prisma.$transaction((tx) => claimOutboxItemForSend(tx, f.scope, id,
        { expectedRevision: 0, message }))
      assert.deepEqual(await sendOutboxClaim(f.prisma, claim, { authorize: async () => true, sms: null,
        email: { encryptionSecret: secret, sendMailbox, threadTokenSecret: secret } }), { kind: 'sent' })
      const row = await f.prisma.outboxItem.findUniqueOrThrow({ where: { id } })
      assert.equal(Boolean(row.pixelToken), index === 0)
      assert.equal(received.length, index + 1)
      const wire = received[index]!
      assert.equal(wire.includes('text/html'), index === 0)
      if (row.pixelToken) {
        // Decode HTML transfer encoding before looking for the exact public URL on the wire.
        const htmlPart = wire.split(/Content-Type: text\/html/i)[1]!
        const encoded = htmlPart.split(/\r?\n\r?\n/)[1]!.split(/\r?\n--/)[0]!
        const decoded = /base64/i.test(htmlPart.split(/\r?\n\r?\n/)[0]!)
          ? Buffer.from(encoded, 'base64').toString() : encoded.replace(/=\r?\n/g, '').replace(/=3D/gi, '=')
        assert.ok(decoded.includes('https://outbox.example/api/outbox/open/' + row.pixelToken))
      }
    }
  })
})
