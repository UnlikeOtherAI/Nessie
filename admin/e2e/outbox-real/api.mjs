import { writeFile } from 'node:fs/promises'
import { parseInboundEmail } from '../../../packages/agent-mail/dist/index.js'
import { startApiServer } from '../../../api/dist/index.js'
import { withSmtp } from '../../../worker/test/db/clients-email-smtp-fixture.ts'

const capture = process.env.OUTBOX_REAL_SMTP_CAPTURE
if (!capture || process.env.NESSIE_MODE !== 'local') throw new Error('This entry is only for the local Outbox journey.')

await withSmtp(async (send, received) => {
  const { app } = await startApiServer({ outboxTransport: { sendMailbox: async (endpoints, message, options) => {
    await send(endpoints, message, options)
    const raw = received.at(-1)
    if (!raw) throw new Error('The SMTP fixture received no MIME.')
    const parsed = await parseInboundEmail(raw)
    await writeFile(capture, JSON.stringify({
      from: endpoints.address, html: message.html, contentIds: message.inlineImages?.map(image => image.contentId),
      subject: parsed.subject, decodedHtml: parsed.htmlBody, raw,
    }))
  } } })
  await new Promise(resolve => app.server.once('close', resolve))
})
