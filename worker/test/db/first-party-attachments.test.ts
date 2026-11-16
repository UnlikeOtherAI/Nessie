import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { blocksPrivateConversationWrite } from '../../src/run/execute/private-conversation-write-gate.js'
import { admitRunAttachmentRead, createRunAttachmentLoader } from '../../src/run/first-party-attachments.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { localInferenceRecipientRefusal } from '../../src/run/execute/local-inference-recipient.js'
import { seedSpreadsheetRun } from './spreadsheet-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('first-party receipts admit saved owner files, refuse foreign owners and refresh membership', async (t) => {
  const f = await seedSpreadsheetRun('receipt-access')
  t.after(f.cleanup)
  f.context.actorContext = { ...f.context.actorContext,
    actor: { actorType: 'user', actorId: f.userId, roles: ['owner'] },
  }
  const bytes = Buffer.from('receipt')
  const attachment = await f.prisma.attachment.create({ data: {
    organizationId: f.organizationId, uploaderId: f.userId, filename: 'receipt.pdf',
    kind: 'document', mime: 'application/pdf', sizeBytes: bytes.length, storageKey: `receipt-${randomUUID()}`,
  } })
  const sink = createConsumedSourceSink()
  let reads = 0
  const load = createRunAttachmentLoader(f.prisma, {
    organizationId: f.context.channel.organizationId, channelId: f.context.channel.id,
    owningTeamId: f.teamId, actorContext: f.context.actorContext, consumedSources: sink,
  }, { openStream: async () => { reads += 1; return { stream: Readable.from(bytes), attachment } } })
  const result = await load(attachment.id, { maxBytes: 1024 })
  assert.equal(result.kind, 'file')
  if (result.kind === 'file') assert.deepEqual(result.file.bytes, bytes)
  assert.equal(reads, 1)
  await f.prisma.attachment.update({ where: { id: attachment.id }, data: { uploaderId: randomUUID() } })
  assert.deepEqual(await load(attachment.id, { maxBytes: 1024 }), { kind: 'refused', reason: 'not_found' })
  assert.equal(reads, 1)
  await f.prisma.attachment.update({ where: { id: attachment.id }, data: { uploaderId: f.userId } })
  await f.prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: f.organizationId, userId: f.userId } },
    data: { deactivatedAt: new Date() },
  })
  assert.deepEqual(await load(attachment.id, { maxBytes: 1024 }), { kind: 'refused', reason: 'not_found' })
  assert.equal(reads, 1, 'no bytes opened after requester access is revoked')
})

runDatabaseTest('first-party receipts inherit private message provenance and refuse another team', async (t) => {
  const f = await seedSpreadsheetRun('receipt-private')
  const foreign = await seedSpreadsheetRun('receipt-private-author')
  t.after(f.cleanup)
  t.after(foreign.cleanup)
  f.context.actorContext = { ...f.context.actorContext,
    actor: { actorType: 'user', actorId: f.userId, roles: ['owner'] },
  }
  const channel = await f.prisma.channel.update({
    where: { id: f.context.channel.id }, data: { visibility: 'private' },
  })
  await f.prisma.channelMember.create({ data: { channelId: channel.id, userId: f.userId } })
  const message = await f.prisma.message.findFirstOrThrow({ where: { threadId: f.context.run.threadId } })
  const attachment = await f.prisma.attachment.create({ data: {
    organizationId: f.organizationId, uploaderId: f.userId, messageId: message.id, filename: 'receipt.pdf',
    kind: 'document', mime: 'application/pdf', sizeBytes: 7, storageKey: `receipt-${randomUUID()}`,
  } })
  const sink = createConsumedSourceSink()
  const scope = { organizationId: f.context.channel.organizationId, channelId: channel.id,
    owningTeamId: f.teamId, actorContext: f.context.actorContext, consumedSources: sink }
  const files = { openStream: async () => ({ stream: Readable.from(Buffer.from('receipt')), attachment }) }
  assert.equal((await createRunAttachmentLoader(f.prisma, scope, files)(attachment.id, { maxBytes: 1024 })).kind, 'file')
  assert.ok(sink.list().some((entry) => entry.scopeType === 'channel' && entry.scopeId === channel.id))
  assert.deepEqual(sink.privateConversationSources(), [{ sourceChannelId: channel.id, sourceAuthorUserId: f.userId }])
  // A computer is sent what its person can read; who wrote a private message decides sharing, not this.
  const maySendToOwner = (consumedSources: typeof sink, scopes = consumedSources.list()) =>
    localInferenceRecipientRefusal({
      context: { consumedSources }, ownerUserId: f.userId, viewer: { kind: 'user', userId: f.userId, scopes },
    }) === null
  assert.equal(maySendToOwner(sink), true, 'an owner may send their own message file to their selected model')
  assert.equal(maySendToOwner(sink, []), false, 'a file from a room its person cannot read is not sent')
  const source = await f.prisma.messageDisclosureSource.create({ data: {
    organizationId: f.organizationId, messageId: message.id, sourceChannelId: channel.id,
    sourceAuthorUserId: foreign.userId,
  } })
  const inherited = createConsumedSourceSink()
  assert.ok(await admitRunAttachmentRead(f.prisma, { ...scope, consumedSources: inherited }, attachment.id))
  assert.deepEqual(inherited.privateConversationSources().map((entry) => entry.sourceAuthorUserId).sort(),
    [f.userId, foreign.userId].sort(), 'reading a file retains another private author')
  assert.equal(maySendToOwner(inherited), true, 'a room member may send a colleague\'s message file to their model')
  await f.prisma.messageDisclosureSource.delete({ where: { id: source.id } })
  await f.prisma.message.update({ where: { id: message.id },
    data: { role: 'assistant', userId: null, agentId: f.context.agentId } })
  const legacy = createConsumedSourceSink()
  assert.ok(await admitRunAttachmentRead(f.prisma, { ...scope, consumedSources: legacy }, attachment.id))
  assert.deepEqual(legacy.privateConversationSources(), [{ sourceChannelId: channel.id, sourceAuthorUserId: null }],
    'a legacy file never borrows its uploader as its source author')
  assert.equal(blocksPrivateConversationWrite({
    context: { consumedSources: sink, agent: { agentKind: 'shared' } } as never,
    isExternal: true, toolName: 'xero_bill_attach',
  }), true, 'existing external gate closes private receipt exports')
  await f.prisma.messageBasisScope.create({ data: {
    organizationId: f.organizationId, messageId: message.id, scopeType: 'user', scopeId: randomUUID(),
  } })
  assert.equal(await admitRunAttachmentRead(f.prisma, scope, attachment.id), null,
    'channel membership does not reveal a message carrying unavailable private source')
  await f.prisma.messageBasisScope.deleteMany({ where: { messageId: message.id } })
  const otherTeam = randomUUID()
  const actorContext = { ...scope.actorContext, tenant: { ...scope.actorContext.tenant, teamId: otherTeam } }
  assert.deepEqual(await createRunAttachmentLoader(f.prisma, {
    ...scope, owningTeamId: otherTeam, actorContext: actorContext as typeof scope.actorContext,
  }, files)(attachment.id, { maxBytes: 1024 }), { kind: 'refused', reason: 'not_found' })
})
