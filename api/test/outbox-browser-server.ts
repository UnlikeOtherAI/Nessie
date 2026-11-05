import { createOutboxFixture } from './outbox-fixture.js'
import { withFixture } from './comms-fixture.js'
import { runClientsOutboxTool } from '../../worker/src/run/pa-tools/clients-outbox.js'
import type { BuiltinToolRuntimeContext } from '../../worker/src/run/tool-types.js'
import { settleCommsReply, SmsDomainError } from '@nessie/team-admin'
import { randomUUID } from 'node:crypto'
import { createApiResponse } from '../src/lib/api.js'
import { SmtpError } from '@nessie/agent-mail'

if (process.env.NESSIE_OUTBOX_E2E_FIXTURE !== '1' || !process.env.DATABASE_URL?.includes('outbox')) {
  throw new Error('Outbox browser fixture requires its explicit flag and a dedicated outbox database.')
}
await withFixture(async base => {
  const f = await createOutboxFixture(base, true)
  const request = await f.prepare()
  let finish: () => void = () => undefined
  let releaseSend: () => void = () => undefined
  const finished = new Promise<void>(resolve => { finish = resolve })
  f.app.post('/api/__fixture/finish', async () => { releaseSend(); setImmediate(finish); return { ok: true } })
  f.app.get('/health', () => ({ ok: true }))
  // An unrelated conversation-card composer reads the project directory on mount.
  f.app.get('/api/projects', () => createApiResponse([]))
  f.app.get('/api/billing/capability', () => createApiResponse({ canManageBilling: true }))
  f.app.get('/api/__fixture/state', async () => ({ organizationId: f.organizationId, teamId: f.teamId,
    userId: f.memberId, requestId: request.requestId, threadId: f.thread.id,
    items: await f.items(request.requestId), sent: f.sent.map(mail => ({ text: mail.text, subject: mail.subject })),
    smsSent: f.sms!.sent }))
  f.app.post('/api/__fixture/sms', async () => {
    const prepared = await f.prepareSms()
    return { ...prepared, itemId: (await f.items(prepared.requestId))[0]!.id }
  })
  const reserve = f.sms!.prepaid.reserve
  f.app.post('/api/__fixture/credits', async () => {
    f.sms!.prepaid.reserve = async () => {
      throw new SmsDomainError('BILLING_SMS_INSUFFICIENT_CREDITS', 402)
    }
    const prepared = await f.prepareSms(['needs-credits'])
    return { ...prepared, itemId: (await f.items(prepared.requestId)).find(row => row.recipientKey === 'needs-credits')!.id }
  })
  f.app.post('/api/__fixture/fund', async () => { f.sms!.prepaid.reserve = reserve; return { ok: true } })
  f.app.post('/api/__fixture/large', async () => {
    await f.prepare(Array.from({ length: 70 }, (_, index) => `pub-${index}`), request.requestId)
    const item = (await f.items(request.requestId)).find(row => row.status === 'to_review')!
    const fileId = randomUUID()
    await f.prisma.clientsOutboxItem.update({ where: { id: item.id }, data: {
      evidence: [{ id: 'price-sheet', kind: 'file', title: 'Brewery price sheet',
        resourceId: fileId, href: `/attachments/${fileId}` }],
    } })
    return { requestId: request.requestId, itemId: item.id }
  })
  f.app.post('/api/__fixture/no-send', async () => {
    await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.endpointId, userId: f.memberId } })
    return { ok: true }
  })
  f.app.get('/api/__fixture/card', async () => ({ ...await f.prisma.message.findUniqueOrThrow({
    where: { id: request.cardMessageId }, select: { id: true, threadId: true, role: true, content: true,
      createdAt: true, metadata: true } }), attachmentCount: 0 }))
  // Test-only provider failure: the real durable mailbox sender owns the resulting state.
  const send = f.transport.send
  f.app.post('/api/__fixture/reject-send-once', async () => {
    f.transport.send = async () => {
      f.transport.send = send
      throw new SmtpError('Synthetic temporary refusal before DATA', 451, 'transient', false)
    }
    return { ok: true }
  })
  f.app.post('/api/__fixture/hold-send', async () => {
    const released = new Promise<void>(resolve => { releaseSend = resolve })
    f.transport.send = async (...args) => { await released; await send(...args) }
    return { ok: true }
  })
  f.app.post('/api/__fixture/release-send', async () => { releaseSend(); return { ok: true } })
  f.app.post('/api/__fixture/fail-send', async () => {
    f.transport.send = async () => { throw new Error('synthetic connection loss after SMTP admission') }
    return { ok: true }
  })
  f.app.post('/api/__fixture/fail-rewrite', async () => {
    const run = await f.prisma.run.findFirstOrThrow({ where: { threadId: f.thread.id }, orderBy: { createdAt: 'desc' } })
    await f.prisma.run.update({ where: { id: run.id }, data: { status: 'failed', finishedAt: new Date() } })
    return { ok: true }
  })
  f.app.post('/api/__fixture/settle-send', async () => {
    const item = (await f.items(request.requestId)).find(row => row.deliveryState === 'delivery_unknown')
    if (!item?.sendKey) throw new Error('No uncertain delivery to reconcile.')
    await f.prisma.$transaction(tx => settleCommsReply(tx, { clientRequestId: item.sendKey!, deliveryState: 'sent' }))
    return { ok: true }
  })
  f.app.post('/api/__fixture/rewrite', async () => {
    const items = await f.items(request.requestId)
    const run = await f.prisma.run.findFirstOrThrow({ where: { threadId: f.thread.id }, orderBy: { createdAt: 'desc' } })
    const context = { prisma: f.prisma, actorContext: f.current(), agentId: f.agent.id,
      channel: { ...f.channel, owningTeamId: f.teamId },
      run: { id: run.id, threadId: f.thread.id, messageId: run.triggerMessageId!, interactive: true },
    } as unknown as BuiltinToolRuntimeContext
    await runClientsOutboxTool(context, { action: 'rewrite', items: items.filter(row => row.status === 'with_agent')
      .map(item => ({ itemId: item.id, expectedRevision: item.revision,
        message: { subject: item.subject, body: 'Would you like to join a tasting?' },
        reason: item.reason, findings: item.findings, evidence: item.evidence })) })
    return { ok: true }
  })
  const port = Number(process.env.NESSIE_API_PORT)
  if (!Number.isInteger(port) || port < 1024) throw new Error('Choose the fixture API port explicitly.')
  await f.app.listen({ host: '127.0.0.1', port })
  console.log(`Outbox fixture API ready on 127.0.0.1:${port}`)
  process.once('SIGTERM', finish)
  process.once('SIGINT', finish)
  await finished
  await f.close()
})
