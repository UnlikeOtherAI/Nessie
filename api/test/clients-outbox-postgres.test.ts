import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prepareClientsOutbox, recoverClientsOutboxSend, settleCommsReply, SmsDomainError } from '@nessie/team-admin'
import { withOutboxFixture } from './outbox-fixture.js'
import { runClientsOutboxTool } from '../../worker/src/run/pa-tools/clients-outbox.js'
import type { BuiltinToolRuntimeContext } from '../../worker/src/run/tool-types.js'

if (!process.env.DATABASE_URL) throw new Error('Outbox tests require a migrated DATABASE_URL')

test('preparation is durable and idempotent, appends one request and keeps one conversation doorway', async () => {
  await withOutboxFixture(async f => {
    const [first, replay] = await Promise.all([f.prepare(), f.prepare()])
    assert.equal(first.requestId, replay.requestId)
    assert.equal((await f.items(first.requestId)).length, 2)
    await f.prepare(['another'], first.requestId)
    assert.equal((await f.items(first.requestId)).length, 3)
    assert.equal(await f.prisma.message.count({ where: { threadId: f.thread.id } }), 1)
    assert.equal(await f.prisma.approvalRequest.count({ where: { channelId: f.channel.id } }), 0)
    const response = await f.get('')
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().data.items.length, 3)
    const empty = (await f.get(`?request=${first.requestId}&view=skipped`)).json().data
    assert.equal(empty.items.length, 0)
    assert.equal(empty.requests[0].id, first.requestId, 'the explicit filter remains visible when its list is empty')
    assert.equal(f.sent.length, 0)
  })
})

test('editing, Undo, Skip and Review again retain revisions and refuse another reviewer’s stale write', async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    const edit = await f.post(item!.id, 'edit', { expectedRevision: 0,
      message: { subject: 'A different subject', body: 'Ahoj, ochutnáte naše pivo?' } })
    assert.equal(edit.statusCode, 200, edit.body)
    assert.equal(edit.json().data.revision, 1)
    assert.equal(edit.json().data.agentMessage.body, item!.agentBody)
    assert.equal((await f.post(item!.id, 'skip', { expectedRevision: 0 })).statusCode, 409)
    const undo = await f.post(item!.id, 'edit', { expectedRevision: 1,
      message: { subject: item!.agentSubject, body: item!.agentBody } })
    assert.equal(undo.statusCode, 200, undo.body)
    assert.equal((await f.post(item!.id, 'skip', { expectedRevision: 2 })).json().data.status, 'skipped')
    assert.equal((await f.post(item!.id, 'restore', { expectedRevision: 3 })).json().data.status, 'to_review')
  })
})

test('read access follows the selected team and requester or channel sending grant, without an admin bypass',
  async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    await f.prisma.teamMember.create({ data: { teamId: f.teamId, userId: f.outsiderId } })
    await f.as(f.outsiderId)
    assert.equal((await f.get('')).json().data.items.length, 0)
    assert.equal((await f.get('/' + item!.id)).statusCode, 404)
    await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpointId,
      grantedByUserId: f.memberId, userId: f.outsiderId, role: 'responder' } })
    assert.equal((await f.get('/' + item!.id)).statusCode, 200)
    assert.equal((await f.post(item!.id, 'send-back', { expectedRevision: 0, note: 'Shorter please' })).statusCode, 403,
      'a sending grant does not admit the requester’s private conversation')
    await f.as(f.memberId)
    await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.endpointId, userId: f.memberId } })
    assert.equal((await f.get('/' + item!.id)).statusCode, 200, 'the original requester can still read')
    assert.equal((await f.post(item!.id, 'send', { expectedRevision: 0 })).statusCode, 403)
    assert.equal(f.sent.length, 0)
    const team = await f.prisma.team.create({ data: { projectId: (await f.prisma.team.findUniqueOrThrow({
      where: { id: f.teamId } })).projectId, name: 'Other team' } })
    await f.prisma.teamMember.create({ data: { teamId: team.id, userId: f.memberId } })
    await f.as(f.memberId, team.id)
    assert.equal((await f.get('/' + item!.id)).statusCode, 404)
  })
})

test('a concurrent human Send sends the exact edited message once and opens its durable Inbox conversation',
  async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    await f.post(item!.id, 'edit', { expectedRevision: 0, message: { subject: 'Reviewed', body: 'Only these words.' } })
    const results = await Promise.all([f.post(item!.id, 'send', { expectedRevision: 1 }),
      f.post(item!.id, 'send', { expectedRevision: 1 })])
    assert.ok(results.every(result => [200, 409].includes(result.statusCode)), results.map(r => r.body).join('\n'))
    assert.equal(f.sent.length, 1)
    assert.equal(f.sent[0]!.text, 'Only these words.')
    const result = (await f.get('/' + item!.id)).json().data
    assert.equal(result.status, 'sent')
    assert.match(result.sent.conversationHref, /^\/comms\/conversations\//u)
    await f.post(item!.id, 'send', { expectedRevision: 1 })
    assert.equal(f.sent.length, 1)
  })
})

test('Send back with all waiting creates one durable run and retrying the request does not create another',
  async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    const body = { expectedRevision: 0, note: 'Neuváděj cenu, pozvi je na ochutnávku.', everyWaiting: true }
    const response = await f.post(item!.id, 'send-back', body)
    assert.equal(response.statusCode, 200, response.body)
    assert.ok((await f.items(request.requestId)).every(row => row.status === 'with_agent' && row.sentBackNote === body.note))
    assert.equal(await f.prisma.run.count({ where: { threadId: f.thread.id } }), 1)
    assert.equal((await f.post(item!.id, 'send-back', body)).statusCode, 200)
    assert.equal(await f.prisma.run.count({ where: { threadId: f.thread.id } }), 1)
    assert.equal(f.sent.length, 0)
  })
})

test('a crashed send with no transport receipt recovers without sending and a late lease loses authority', async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    await f.prisma.clientsOutboxItem.update({ where: { id: item!.id }, data: { deliveryState: 'sending',
      sendKey: randomUUID(), sendStartedAt: new Date(Date.now() - 180_000), sendByUserId: f.memberId } })
    await recoverClientsOutboxSend(f.prisma, item!.id)
    assert.equal((await f.items(request.requestId))[0]!.deliveryState, 'failed')
    assert.equal(f.sent.length, 0)
    assert.equal((await f.post(item!.id, 'send', { expectedRevision: 0 })).statusCode, 200)
    assert.equal(f.sent.length, 1)
  })
})

test('bulk Send back racing Send never returns a dispatched message to the preparing agent', async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    const results = await Promise.all([f.post(item!.id, 'send', { expectedRevision: 0 }),
      f.post(item!.id, 'send-back', { expectedRevision: 0, note: 'Shorter please.', everyWaiting: true })])
    assert.ok(results.every(result => [200, 409].includes(result.statusCode)), results.map(r => r.body).join('\n'))
    const current = await f.prisma.clientsOutboxItem.findUniqueOrThrow({ where: { id: item!.id } })
    if (f.sent.length) assert.equal(current.status, 'sent')
    else assert.equal(current.status, 'with_agent')
  })
})

test('an incomplete rewrite can be requested again without deleting its run or admitting the old wake', async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    await f.post(item!.id, 'send-back', { expectedRevision: 0, note: 'Please make it shorter.', everyWaiting: true })
    const original = await f.prisma.run.findFirstOrThrow({ where: { threadId: f.thread.id } })
    assert.equal((await f.post(item!.id, 'retry-rewrite', { expectedRevision: 1 })).statusCode, 409)
    await f.prisma.run.update({ where: { id: original.id }, data: { status: 'failed', finishedAt: new Date() } })
    assert.equal((await f.get('/' + item!.id)).json().data.rewriteFailed, true)
    const retry = await f.post(item!.id, 'retry-rewrite', { expectedRevision: 1 })
    assert.equal(retry.statusCode, 200, retry.body)
    assert.equal(await f.prisma.run.count({ where: { threadId: f.thread.id } }), 2)
    assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: original.id } })).status, 'failed')
    assert.equal((await f.post(item!.id, 'retry-rewrite', { expectedRevision: 1 })).statusCode, 200)
    const current = (await f.items(request.requestId))[0]!
    const context = { prisma: f.prisma, actorContext: f.current(), agentId: f.agent.id,
      channel: { ...f.channel, owningTeamId: f.teamId },
      run: { id: original.id, threadId: f.thread.id, messageId: original.triggerMessageId!, interactive: true },
    } as unknown as BuiltinToolRuntimeContext
    await assert.rejects(runClientsOutboxTool(context, { action: 'rewrite', items: [{ itemId: current.id,
      expectedRevision: current.revision, message: { subject: 'Shorter', body: 'A shorter message.' },
      reason: 'Shorter as requested.', findings: [], evidence: [] }] }), /send-back run/u)
  })
})

test('uncertain provider delivery stays read-only and replay never issues another send', async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    let calls = 0
    f.transport.send = async () => { calls++; throw new Error('Connection lost after dispatch') }
    const sent = await f.post(item!.id, 'send', { expectedRevision: 0 })
    assert.equal(sent.statusCode, 200, sent.body)
    assert.equal(sent.json().data.delivery.state, 'delivery_unknown')
    assert.match(sent.json().data.delivery.conversationHref, /^\/comms\/conversations\//u)
    assert.equal((await f.post(item!.id, 'send', { expectedRevision: 1 })).statusCode, 200)
    assert.equal((await f.post(item!.id, 'skip', { expectedRevision: 1 })).statusCode, 409)
    assert.equal(calls, 1)
    const current = await f.prisma.clientsOutboxItem.findUniqueOrThrow({ where: { id: item!.id } })
    await f.prisma.$transaction(tx => settleCommsReply(tx, { clientRequestId: current.sendKey!, deliveryState: 'sent' }))
    await recoverClientsOutboxSend(f.prisma, item!.id)
    assert.equal((await f.get('/' + item!.id)).json().data.status, 'sent')
    assert.equal(calls, 1)
  })
})

test('human SMS Send reserves once, reaches its provider, continues an owned conversation and refuses another holder', async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepareSms()
    const [item] = await f.items(request.requestId)
    const first = await f.post(item!.id, 'send', { expectedRevision: 0 })
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(first.json().data.status, 'sent')
    assert.equal(f.sms!.sent.length, 1)
    assert.equal(f.sms!.reservations.length, 1)
    assert.equal((await f.post(item!.id, 'send', { expectedRevision: 0 })).statusCode, 200)
    assert.equal(f.sms!.sent.length, 1)
    await f.prepareSms(['second'], request.requestId)
    const second = (await f.items(request.requestId)).find(row => row.recipientKey === 'second')!
    const continued = await f.post(second.id, 'send', { expectedRevision: 0 })
    assert.equal(continued.statusCode, 200, continued.body)
    assert.equal(continued.json().data.sent.conversationHref, first.json().data.sent.conversationHref)
    assert.equal(f.sms!.sent.length, 2)
    assert.equal(f.sms!.reservations.length, 2)
    const receipt = await f.prisma.commsMessage.findUniqueOrThrow({
      where: { id: (await f.prisma.clientsOutboxItem.findUniqueOrThrow({ where: { id: item!.id } })).sentMessageId! },
    })
    await f.prisma.commsConversation.update({ where: { id: receipt.conversationId },
      data: { assignedUserId: f.outsiderId } })
    await f.prepareSms(['held'], request.requestId)
    const held = (await f.items(request.requestId)).find(row => row.recipientKey === 'held')!
    const refused = await f.post(held.id, 'send', { expectedRevision: 0 })
    assert.equal(refused.statusCode, 409, refused.body)
    assert.equal(refused.json().error.code, 'CONVERSATION_HELD')
    assert.equal(f.sms!.sent.length, 2)
    assert.equal(f.sms!.reservations.length, 2)
    await f.prisma.commsConversation.update({ where: { id: receipt.conversationId },
      data: { assignedUserId: f.memberId } })
    const reserve = f.sms!.prepaid.reserve
    f.sms!.prepaid.reserve = async () => { throw new SmsDomainError('BILLING_SMS_INSUFFICIENT_CREDITS', 402) }
    await f.prepareSms(['needs-credits'], request.requestId)
    const noCredits = (await f.items(request.requestId)).find(row => row.recipientKey === 'needs-credits')!
    assert.equal((await f.post(noCredits.id, 'send', { expectedRevision: 0 })).statusCode, 402)
    assert.equal((await f.get('/' + noCredits.id)).json().data.delivery.code, 'BILLING_SMS_INSUFFICIENT_CREDITS')
    assert.equal(f.sms!.sent.length, 2)
    f.sms!.prepaid.reserve = reserve
    assert.equal((await f.post(noCredits.id, 'send', { expectedRevision: 1 })).json().data.status, 'sent')
    assert.equal(f.sms!.sent.length, 3)
  }, true)
})

test('a large request pages every item and returns one atomic rewrite batch for one human note', async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare(Array.from({ length: 70 }, (_, index) => `pub-${index}`))
    const [first] = await f.items(request.requestId)
    const result = await f.post(first!.id, 'send-back', { expectedRevision: 0,
      note: 'Invite each pub for a tasting.', everyWaiting: true })
    assert.equal(result.statusCode, 200, result.body)
    const run = await f.prisma.run.findFirstOrThrow({ where: { threadId: f.thread.id } })
    const context = { prisma: f.prisma, actorContext: f.current(), agentId: f.agent.id,
      channel: { ...f.channel, owningTeamId: f.teamId },
      run: { id: run.id, threadId: f.thread.id, messageId: run.triggerMessageId!, interactive: true },
    } as unknown as BuiltinToolRuntimeContext
    const revisions: Record<string, unknown>[] = []
    let cursor: string | undefined
    do {
      const read = await runClientsOutboxTool(context, { action: 'read', requestId: request.requestId,
        ...(cursor ? { cursor } : {}) })
      const page = JSON.parse(read.outputPreview) as { items: {
        id: string; revision: number; canRewrite: boolean; recipient: { name: string }
      }[]; nextCursor: string | null }
      for (const item of page.items) {
        assert.equal(item.canRewrite, true)
        revisions.push({ itemId: item.id, expectedRevision: item.revision,
          message: { subject: 'A tasting', body: `Hello ${item.recipient.name}, join us for a tasting.` },
          reason: 'A tasting as requested.', findings: [], evidence: [] })
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    assert.equal(revisions.length, 70)
    const stale = revisions.map((revision, index) => index === 69 ? { ...revision, expectedRevision: 0 } : revision)
    await assert.rejects(runClientsOutboxTool(context, { action: 'rewrite', items: stale }), { code: 'OUTBOX_CHANGED' })
    assert.equal((await f.items(request.requestId)).every(item => item.status === 'with_agent'), true,
      'a conflict rolls back the whole batch')
    await runClientsOutboxTool(context, { action: 'rewrite', items: revisions })
    assert.equal((await f.items(request.requestId)).every(item => item.status === 'to_review'), true)
    assert.equal(await f.prisma.run.count({ where: { threadId: f.thread.id } }), 1)
    assert.equal(f.sent.length, 0)
  })
})

test('preparation refuses another team’s account and WhatsApp without manufacturing a sender', async () => {
  await withOutboxFixture(async f => {
    await assert.rejects(prepareClientsOutbox(f.prisma, { organizationId: f.organizationId,
      teamId: randomUUID(), userId: f.memberId }, { agentId: f.agent.id, threadId: f.thread.id,
      originKey: randomUUID(), title: 'Other', endpointIds: [f.endpointId], items: [f.input('crown')] }),
    { code: 'OUTBOX_CHANNEL_UNAVAILABLE' })
    await f.prisma.commsEndpoint.update({ where: { id: f.endpointId }, data: { provider: 'whatsapp' } })
    await assert.rejects(f.prepare(), { code: 'OUTBOX_CHANNEL_UNAVAILABLE' })
    assert.equal(f.sent.length, 0)
  })
})

test('internal evidence uses its own viewer rule and an inaccessible reference stays in the response', async () => {
  await withOutboxFixture(async f => {
    const request = await f.prepare()
    const [item] = await f.items(request.requestId)
    const evidence = [{ id: 'conversation', kind: 'conversation', title: 'Research conversation',
      resourceId: f.thread.id, href: `/channels/${f.channel.id}/threads/${f.thread.id}` },
    { id: 'web', kind: 'link', title: 'Public website', href: 'https://example.test', external: true }]
    await f.prisma.clientsOutboxItem.update({ where: { id: item!.id }, data: { evidence,
      findings: [{ text: 'A fact', evidenceId: 'conversation' }] } })
    const own = await f.get('/' + item!.id)
    assert.equal(own.statusCode, 200, own.body)
    assert.equal(own.json().data.evidence[0].available, true)
    await f.prisma.teamMember.create({ data: { teamId: f.teamId, userId: f.outsiderId } })
    await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpointId,
      userId: f.outsiderId, grantedByUserId: f.memberId, role: 'responder' } })
    await f.as(f.outsiderId)
    const other = await f.get('/' + item!.id)
    assert.equal(other.statusCode, 200, other.body)
    assert.equal(other.json().data.evidence.length, 2)
    assert.equal(other.json().data.evidence[0].available, false)
    assert.equal(other.json().data.evidence[1].available, true)
  })
})

test('the actual agent tool prepares, reads and rewrites only the items admitted by the person’s send-back wake', async () => {
  await withOutboxFixture(async f => {
    const context = { prisma: f.prisma, actorContext: f.current(), agentId: f.agent.id, toolCallId: randomUUID(),
      channel: { ...f.channel, owningTeamId: f.teamId },
      run: { id: randomUUID(), threadId: f.thread.id, messageId: randomUUID(), interactive: true },
      realtimeTransport: { publishWs: async () => undefined },
    } as unknown as BuiltinToolRuntimeContext
    const result = await runClientsOutboxTool(context, { action: 'prepare', title: 'Local pubs',
      items: [f.input('crown')] })
    const request = JSON.parse(result.outputPreview) as { requestId: string }
    const [item] = await f.items(request.requestId)
    const rewrite = { itemId: item!.id, expectedRevision: 1,
      message: { subject: 'Ochutnávka', body: 'Ahoj, zveme vás na ochutnávku.' },
      reason: 'An invitation without a price.', findings: [], evidence: [] }
    await assert.rejects(runClientsOutboxTool(context, { action: 'rewrite', items: [rewrite] }), /send-back run/u)
    assert.equal((await f.post(item!.id, 'send-back', { expectedRevision: 0, note: 'Neuváděj cenu.' })).statusCode, 200)
    const run = await f.prisma.run.findFirstOrThrow({ where: { threadId: f.thread.id } })
    context.run.id = run.id
    context.run.messageId = run.triggerMessageId!
    const read = await runClientsOutboxTool(context, { action: 'read', requestId: request.requestId })
    assert.match(read.outputPreview, /Neuváděj cenu/u)
    await runClientsOutboxTool(context, { action: 'rewrite', items: [rewrite] })
    const revised = (await f.items(request.requestId))[0]!
    assert.equal(revised.status, 'to_review')
    assert.equal(revised.body, rewrite.message.body)
    assert.equal(revised.agentBody, rewrite.message.body)
    assert.equal(revised.sentBackNote, 'Neuváděj cenu.')
    assert.equal(revised.revision, 2)
    assert.equal(f.sent.length, 0)
  })
})
