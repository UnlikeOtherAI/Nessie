import assert from 'node:assert/strict'
import { verifyOutreachRecipientToken, type ConnectedMailDeps } from '@nessie/team-admin'

import { createOutreachChannelSend } from '../../src/control/outreach/channel-send.js'
import { outreachWorkerFixture } from './outreach-fixture.js'
import { runDatabaseTest } from './support.js'

const encryptionSecret = 'outreach-email-worker-test-key'
const secret = 'outreach-email-worker-link-secret'
const origins = { admin: 'https://nessie.example', api: 'https://api.nessie.example' }

const mailboxSpy = () => {
  const sent: Parameters<NonNullable<ConnectedMailDeps['sendMailbox']>>[1][] = []
  const sendMailbox: NonNullable<ConnectedMailDeps['sendMailbox']> = async (_endpoints, mail) => { sent.push(mail) }
  return { sendMailbox, sent }
}

runDatabaseTest("a marketing email leaves with the newsletter's footer and one-click unsubscribe, each its reader's own",
  async (t) => {
    const f = await outreachWorkerFixture(t)
    const endpoint = await f.emailChannel(encryptionSecret)
    const batch = await f.sendingBatch(['jana@firma.example', 'kunde@beispiel.de'],
      { body: 'Ahoj {{first_name}}, tento víkend máme slevu 20 %.', endpointId: endpoint.id, sourceLanguage: 'cs',
        subject: 'Víkendová akce' })
    // Approved as marketing: the CRM's consent is not what is under test here, the email's way out is.
    await f.prisma.outreachBatch.update({ where: { id: batch.id }, data: { purpose: 'marketing' } })
    // The German reader, with the German text the approver saw.
    const { revision } = await f.batchOf(batch.id)
    const nowIso = new Date().toISOString()
    await f.prisma.outreachBatch.update({
      where: { id: batch.id },
      data: {
        renderings: [{
          id: 'rendering-de',
          language: 'de',
          subject: 'Wochenendangebot',
          body: 'Hallo {{first_name}}, dieses Wochenende 20 % Rabatt.',
          translatedFromRevision: revision,
          createdAt: nowIso,
          updatedAt: nowIso,
        }],
      },
    })
    await f.prisma.outreachRecipient.updateMany({ where: { address: 'kunde@beispiel.de', batchId: batch.id },
      data: { language: 'de' } })
    const mailbox = mailboxSpy()
    const send = createOutreachChannelSend({ encryptionSecret, prisma: f.prisma, publicLinks: () => ({ origins, secret }),
      sendMailbox: mailbox.sendMailbox, threadTokenSecret: 'outreach-thread-key' })

    await f.sendThrough({ authorityEpochId: batch.epochId, batchId: batch.id }, send)

    assert.equal(mailbox.sent.length, 2)
    const rows = await f.prisma.outreachRecipient.findMany({ where: { batchId: batch.id } })
    for (const mail of mailbox.sent) {
      const row = rows.find((recipient) => mail.to.includes(recipient.address))
      assert.ok(row && row.state === 'sent')
      const token = mail.listUnsubscribe?.url.split('/').at(-1) ?? ''
      assert.equal(verifyOutreachRecipientToken(token, secret), row.id, "the header names the reader's own row")
      assert.ok(mail.text.includes(`${origins.admin}/newsletter/unsubscribe/${token}?scope=all`))
    }
    const czech = mailbox.sent.find((mail) => mail.to.includes('jana@firma.example'))!
    assert.ok(czech.text.startsWith('Ahoj Jana, tento víkend máme slevu 20 %.\n\n----------\n\n'))
    assert.ok(czech.text.includes('Odhlásit všechny newslettery od Front desk'))
    const german = mailbox.sent.find((mail) => mail.to.includes('kunde@beispiel.de'))!
    assert.equal(german.subject, 'Wochenendangebot')
    assert.ok(german.text.startsWith('Hallo Jana, dieses Wochenende 20 % Rabatt.'))
    assert.ok(german.text.includes('Alle Newsletter von Front desk abbestellen'))
  })

runDatabaseTest('a service email carries no footer and no unsubscribe header', async (t) => {
  const f = await outreachWorkerFixture(t)
  const endpoint = await f.emailChannel(encryptionSecret)
  const batch = await f.sendingBatch(['jana@firma.example'], { body: 'Ahoj {{first_name}}, v sobotu máme zavřeno.',
    endpointId: endpoint.id, subject: 'Sobota' })
  const mailbox = mailboxSpy()
  const send = createOutreachChannelSend({ encryptionSecret, prisma: f.prisma, publicLinks: () => ({ origins, secret }),
    sendMailbox: mailbox.sendMailbox, threadTokenSecret: 'outreach-thread-key' })
  await f.sendThrough({ authorityEpochId: batch.epochId, batchId: batch.id }, send)
  assert.equal(mailbox.sent.length, 1)
  assert.equal(mailbox.sent[0]!.listUnsubscribe, undefined)
  assert.equal(mailbox.sent[0]!.text, 'Ahoj Jana, v sobotu máme zavřeno.')
})
