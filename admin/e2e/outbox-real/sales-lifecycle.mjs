import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '../../../packages/comms-connect/dist/index.js'
import {
  claimOutboxItemForSend, prepareOutboxItems, sendOutboxClaim, settleOutboxSend,
} from '../../../packages/team-admin/dist/outbox/index.js'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { call, eventually } from '../agent-store-real/http.mjs'

// The mailbox adapter records delivered envelopes in memory. The actual send
// claim, revision freeze, receipt triggers, grants, HTTP reads and UI stay live.
export async function walkSalesLifecycle({ prisma, person, scope, token, step }) {
  const { page, snap } = person
  const { organizationId, teamId, userId } = scope
  const to = 'buyer@example.test'
  const address = 'studio@example.test'
  const firstBody = 'Would you like a sample?'
  const reviewedBody = 'Would you like one of our paper samples?'
  const subject = 'Paper samples'
  const secret = randomUUID()
  const mailbox = await prisma.mailboxConnection.create({ data: { organizationId, teamId, address,
    label: 'Studio', username: address, imapHost: 'imap.example.test', smtpHost: 'smtp.example.test',
    imapPort: 993, smtpPort: 587, status: 'active' } })
  await prisma.mailboxConnectionCredential.create({ data: { connectionId: mailbox.id,
    secretCiphertext: sealSecret(secret, 'fixture-only', AT_REST_SECRET_PURPOSE.mailboxCredential) } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId, address,
    mailboxConnectionId: mailbox.id, externalAccountId: mailbox.id, label: 'Studio', provider: 'email',
    status: 'active', grants: { create: { role: 'manager', userId, grantedByUserId: userId } } } })
  const agent = await call('/api/v1/agents', { method: 'POST', token,
    body: { name: 'Studio sales', modelTier: 'medium', systemPrompt: 'Prepare paper samples for review.' } })
  const prepared = await prisma.$transaction(tx => prepareOutboxItems(tx, { organizationId, teamId,
    agentId: agent.id, requestedByUserId: userId, endpointId: endpoint.id, channel: 'email',
    now: new Date(), request: { title: 'Offer a paper sample' }, runId: null, threadId: null,
    messages: [{ subject, body: firstBody, reason: 'Introduce the sample book.', to: { name: 'Studio buyer', address: to } }] }))
  assert.equal(prepared.created.length, 1)
  const id = prepared.created[0].id
  const open = path => page.goto(ADMIN_URL + path, { waitUntil: 'domcontentloaded' })
  const read = path => call('/api/v1/comms/outbox/' + path, { token })
  const current = async stage => (await read('items?lifecycle=' + stage)).items.map(row => row.id)
  const envelopes = []
  const deliver = async itemId => {
    const row = await read('items/' + itemId)
    const claim = await prisma.$transaction(tx => claimOutboxItemForSend(tx, scope, itemId,
      { expectedRevision: row.revision, message: row.message }))
    const outcome = await sendOutboxClaim(prisma, claim, { sms: null,
      authorize: async () => Boolean(await prisma.commsEndpointGrant.findUnique({
        where: { endpointId_userId: { endpointId: endpoint.id, userId } } })),
      email: { encryptionSecret: secret, threadTokenSecret: secret,
        sendMailbox: async (_, mail) => { envelopes.push(mail) } } })
    assert.equal((await settleOutboxSend(prisma, claim, outcome)).status, 'sent')
    return prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: claim.sendKey } })
  }
  assert.deepEqual(await current('uncontacted'), [id])
  await open('/comms/outbox')
  await page.getByRole('link', { name: /Not sent yet/ }).click()
  assert.deepEqual((await read('items?unsent=true')).items.map(row => row.id), [id])
  await page.getByText('Studio buyer', { exact: true }).first().click()
  step('the prepared introduction can be opened from the first Outbox Lifecycle filter')
  const editor = page.getByRole('textbox', { name: 'Text', exact: true })
  await editor.fill(reviewedBody)
  await eventually(async () => assert.equal((await read('items/' + id)).message.body, reviewedBody))
  step('the browser saved the reviewer’s edit on the original item')
  const first = await deliver(id)
  assert.deepEqual((await read('items?unsent=true')).items, [])
  assert.deepEqual(await current('cold'), [id])
  const waiting = await prisma.commsConversation.findUniqueOrThrow({ where: { id: first.conversationId } })
  assert.equal(waiting.awaitingFirstReply, true)
  await open('/comms/outbox?lifecycle=cold')
  await page.getByText('Studio buyer', { exact: true }).first().click()
  await page.getByText('Revision history', { exact: true }).click()
  await page.getByRole('button', { name: /Version 1\b/ }).click()
  await page.getByText(firstBody, { exact: true }).waitFor()
  step('opened an accepted cold email and read the earlier draft beneath the sent copy')

  const at = new Date()
  const reply = await prisma.commsMessage.create({ data: { kind: 'inbound', conversationId: first.conversationId,
    streamId: first.streamId, body: 'Please send the sample book.', occurredAt: at, salesTransportAt: at,
    salesInboundKind: 'customer', salesParticipant: to, salesInReplyTo: first.rfcMessageId,
    rfcMessageId: 'request@example.test', providerMessageId: randomUUID() } })
  assert.deepEqual(await current('cold'), [])
  await open('/comms/conversations/' + first.conversationId)
  await page.getByText(reply.body, { exact: true }).first().waitFor()
  await page.getByText(reviewedBody, { exact: false }).first().waitFor()
  const nextBody = 'Your sample book is ready.'
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill(nextBody)
  await page.getByRole('button', { name: 'Prepare in Outbox' }).click()
  await page.waitForURL(/\/comms\/outbox\/[\da-f-]+/u)
  const followup = new URL(page.url()).pathname.split('/').at(-1)
  assert.deepEqual(await current('cold'), [followup])
  const detail = await read('items/' + followup)
  for (const field of ['requestId', 'requestTitle', 'agent', 'agentMessage']) assert.equal(detail[field], null)
  await snap('follow-up')
  const next = await deliver(followup)
  assert.equal(next.conversationId, first.conversationId)
  assert.equal(next.streamId, first.streamId)
  assert.equal(next.replyToMessageId, reply.id)
  assert.equal(envelopes.length, 2)
  assert.equal(envelopes[1].inReplyTo, reply.rfcMessageId)
  step('the reply moved the original thread to Inbox; its human follow-up kept the stage, recipient and thread')
}
