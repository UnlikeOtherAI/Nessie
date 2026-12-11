import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { createPgPool } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runMessageSearchTool } from '../../src/run/pa-tools/agent-messages.js'
import { runAttachmentListTool } from '../../src/run/pa-tools/attachments.js'
import { runAuthoredMessageSearchTool, runTeamSearchTool } from '../../src/run/pa-tools/conversation-search.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

/**
 * The agent's message searches and the attachment list (ontology step 2, T2;
 * evals CH-F1, CH-H1, DC-H5/FL-H1).
 *
 * Ada's Personal Assistant reads as Ada: #ops (public, Ada a member), #board
 * (protected, Ada a member) and #closed (protected, Ada not a member). The
 * readable messages in #ops have twins that outscore them in #closed and, in
 * #ops itself, with a disclosure basis.
 */

const MODEL = 'test-agent-message-embed'
const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}

runDatabaseTest('the agent searches messages through the shared search and stamps only what it returns', async (t) => {
  const prisma = new PrismaClient()
  const pool = createPgPool(process.env.DATABASE_URL!, { max: 2, min: 0 })
  const organizationId = randomUUID()
  const [adaId, benId] = [randomUUID(), randomUUID()]
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [adaId, benId] } } })
    await prisma.$disconnect()
    await pool.end()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Shared message search' } })
  for (const [id, name] of [[adaId, 'Ada'], [benId, 'Ben']] as const) {
    await prisma.user.create({ data: { id, displayName: name, email: `${id}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId: id, role: 'member' } })
  }
  const project = await prisma.project.create({ data: { organizationId, name: 'Home' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [{ teamId: team.id, userId: adaId }, { teamId: team.id, userId: benId }] })
  const room = async (label: string, visibility: 'public' | 'protected', members: string[]) => {
    const channel = await prisma.channel.create({ data: {
      organizationId, projectId: project.id, teamId: team.id, label, slug: label, visibility,
      members: { create: members.map((userId) => ({ userId })) },
    } })
    return { channel, thread: await prisma.thread.create({ data: { channelId: channel.id } }) }
  }
  const ops = await room('ops', 'public', [adaId, benId])
  // Ada's Personal Assistant and her home with it: the run reads a room's own
  // threads through the agent running it.
  const assistant = await prisma.agent.create({ data: {
    name: 'Assistant', organizationId, systemManaged: true, agentKind: 'personal_assistant',
    surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user',
  } })
  const home = await prisma.channel.create({ data: {
    organizationId, projectId: project.id, teamId: team.id, label: 'ada-assistant', slug: 'ada-assistant',
    type: 'dm', visibility: 'private', dmKey: randomUUID(), members: { create: { userId: adaId } },
  } })
  await prisma.agentBinding.create({ data: { agentId: assistant.id, channelId: home.id, principalUserId: adaId } })
  const board = await room('board', 'protected', [adaId])
  const closed = await room('closed', 'protected', [benId])

  let clock = Date.parse('2026-11-01T09:00:00Z')
  const message = async (where: { thread: { id: string } }, content: string, extra: Record<string, unknown> = {},
    vector: number[] | null = null) => {
    clock += 1000
    const created = await prisma.message.create({ data: {
      threadId: where.thread.id, role: 'user', userId: adaId, content, createdAt: new Date(clock), ...extra,
    } })
    if (vector) {
      await prisma.$executeRawUnsafe(`INSERT INTO message_embeddings
        (id, message_id, content_hash, embedding, embedding_model, dims, status, updated_at)
        VALUES (gen_random_uuid(), $1::uuid, 'fixture', $2::vector, $3, $4, 'indexed', now())`,
      created.id, `[${vector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS)
    }
    return created.id
  }
  const readable = [
    await message(ops, 'Invoice rounding drift case one'),
    await message(ops, 'Invoice rounding drift case two'),
  ]
  const loud = 'rounding drift rounding drift rounding drift rounding drift'
  const twins = [
    await message(closed, loud, { userId: benId }),
    await message(closed, loud, { userId: benId }),
    await message(ops, loud, { basisScopes: { create: { organizationId, scopeType: 'user', scopeId: benId } } }),
  ]
  const czech = await message(ops, 'Musíme opravit zaokrouhlování faktur do pátku')
  const german = await message(board, 'Der Rundungsfehler beim Export bleibt bestehen')
  const meaning = await message(ops, 'Totals are off by a cent after the export', {}, unit([0, 1]))
  const benPost = await message(ops, 'Ben wrote the zaokrouhlování note too', { userId: benId })

  const contextFor = async (overrides: Partial<BuiltinToolRuntimeContext> = {}) => ({
    actorContext: await admitLocalActor(prisma, {
      actor: { actorType: 'user', actorId: adaId }, tenant: { organizationId, teamId: team.id },
      actionContext: { effectiveUserId: adaId, requestId: randomUUID() },
    }),
    agentKind: 'personal_assistant', agentId: assistant.id,
    channel: ops.channel, consumedSources: createConsumedSourceSink(), memoryCaptureConfig: { pool },
    personDisplays: createLivePersonDisplayResolver(), prisma, run: { id: randomUUID(), threadId: ops.thread.id },
    ...overrides,
  }) as unknown as BuiltinToolRuntimeContext

  await t.test('hidden twins that outscore the readable messages are neither returned nor counted', async () => {
    const result = await runMessageSearchTool(await contextFor(), { query: 'rounding drift', limit: 2 })
    const text = result.outputPreview ?? ''
    for (const id of readable) assert.ok(text.includes(id), text)
    for (const id of twins) assert.ok(!text.includes(id), text)
    assert.match(text, /^Messages \(2\)/)
  })

  await t.test('Czech and German find their message by their own words', async () => {
    const czechResult = (await runMessageSearchTool(await contextFor(), { query: 'zaokrouhlování' })).outputPreview
    assert.ok(czechResult?.includes(czech), czechResult)
    assert.ok(czechResult?.includes('Musíme opravit zaokrouhlování faktur'), czechResult)
    const germanResult = (await runMessageSearchTool(await contextFor(), { query: 'rundungsfehler' })).outputPreview
    assert.ok(germanResult?.includes(german), germanResult)
  })

  await t.test('a misspelling or slang is carried by the meaning arm when the run has a model', async () => {
    const modelClient = { embeddingModel: MODEL, embed: async () => unit([0, 1], [1, 0.25]) }
    // No word in the query overlaps the message literally (under any-word matching, shared stopwords would match).
    const words = await runMessageSearchTool(await contextFor(), { query: 'totls miscalc penies' })
    assert.ok(!words.outputPreview?.includes(meaning))
    const both = await runMessageSearchTool(await contextFor({ modelClient } as never), { query: 'totls miscalc penies' })
    assert.ok(both.outputPreview?.includes(meaning), both.outputPreview)
  })

  await t.test('the run is stamped for exactly the returned messages, from their basis', async () => {
    const context = await contextFor()
    await runMessageSearchTool(context, { query: 'rundungsfehler' })
    assert.deepEqual(context.consumedSources!.list(), [{ scopeId: board.channel.id, scopeType: 'channel' }])
    assert.deepEqual(context.consumedSources!.privateConversationSources(),
      [{ sourceAuthorUserId: adaId, sourceChannelId: board.channel.id }])
    const quiet = await contextFor()
    await runMessageSearchTool(quiet, { query: 'zaokrouhlování', channelId: ops.channel.id })
    assert.deepEqual(quiet.consumedSources!.list(), [])
    assert.deepEqual(quiet.consumedSources!.privateConversationSources(), [])
  })

  await t.test('team and authored searches use the same search, each with its own reach', async () => {
    const team = (await runTeamSearchTool(await contextFor(), 'zaokrouhlování')).outputPreview ?? ''
    assert.ok(team.includes(czech) && team.includes(benPost), team)
    const authored = (await runAuthoredMessageSearchTool(await contextFor(), 'zaokrouhlování')).outputPreview ?? ''
    assert.ok(authored.includes(czech), authored)
    assert.ok(!authored.includes(benPost), authored)
    const hidden = (await runTeamSearchTool(await contextFor(), 'rounding drift')).outputPreview ?? ''
    for (const id of twins) assert.ok(!hidden.includes(id), hidden)
  })

  await t.test('attachment_list stamps only the messages whose files it returns', async () => {
    const stamped = await message(board, 'A restricted note with no file', { basisScopes: { create: {
      organizationId, scopeType: 'user', scopeId: adaId } } })
    const withFile = await message(board, 'The supplier list')
    await prisma.attachment.create({ data: {
      organizationId, messageId: withFile, uploaderId: adaId, kind: 'file', mime: 'text/csv',
      filename: 'suppliers.csv', sizeBytes: 12, storageKey: `test/${randomUUID()}`,
    } })
    const context = await contextFor()
    const result = await runAttachmentListTool(context, { channelId: board.channel.id })
    assert.match(result.outputPreview ?? '', /suppliers\.csv/)
    // The file's own message is read; the restricted message beside it is not.
    assert.ok(stamped)
    assert.deepEqual(context.consumedSources!.list(), [{ scopeId: board.channel.id, scopeType: 'channel' }])
    const empty = await contextFor()
    const none = await runAttachmentListTool(empty, { channelId: ops.channel.id })
    assert.equal(none.outputPreview, 'No attachments found.')
    assert.deepEqual(empty.consumedSources!.list(), [])
    // A room Ada cannot see lists nothing.
    await prisma.attachment.create({ data: {
      organizationId, messageId: twins[0]!, uploaderId: benId, kind: 'file', mime: 'text/plain',
      filename: 'closed.txt', sizeBytes: 3, storageKey: `test/${randomUUID()}`,
    } })
    const outside = await runAttachmentListTool(await contextFor(), { channelId: closed.channel.id })
    assert.equal(outside.outputPreview, 'No attachments found.')
  })
})
