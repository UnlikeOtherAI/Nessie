import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { createNativeKnowledgeProvider, searchNativePagesHybrid } from '@nessie/knowledge'
import { EMBEDDING_DIMENSIONS, EMAIL_TRIGGER_REPLY_PURPOSE, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { emailTriggerReplyConsent, EmailTriggerReplyError } from '@nessie/team-admin'
import { emailReplyFixture, EMAIL_REPLY_TEST_KEY } from '../../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { loadEmailReplyConfinement } from '../../src/run/execute/email-trigger-reply-confinement.js'
import { dispatchKbTool } from '../../src/run/kb-tool-dispatch.js'
import { runKbSearchTool } from '../../src/run/pa-tools/knowledge.js'
import { runEmailTriggerReplyTool } from '../../src/run/pa-tools/email-trigger-replies.js'
import { emailReplyReviewedDocumentSources } from '../../src/run/pa-tools/knowledge-email-reply-scope.js'
import type { RunContext } from '../../src/run/execute/types.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { withSmtp } from './clients-email-smtp-fixture.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

const vector = `[${[1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)].join(',')}]`

runDatabaseTest('real hybrid publication changes cannot relabel old snippets, including mixed retrieval lanes', async t => {
  const f = await emailReplyFixture(t)
  const provider = createNativeKnowledgeProvider(f.prisma)
  const space = await provider.createSpace({ organizationId: f.org.id, projectId: f.project.id,
    teamId: f.team.id, name: 'Decisions', createdBy: f.owner.id, visibility: 'project' })
  const page = await provider.createPage({ organizationId: f.org.id, spaceId: space.id, title: 'Decisions',
    body: '<p>deadline PRIVATE_OLD_PUBLICATION</p>', authorId: f.owner.id, authorType: 'user', createdBy: f.owner.id,
    basisScopes: [{ scopeType: 'user', scopeId: f.owner.id }] })
  const a = page.latestVersion!.id
  await provider.publishPage({ organizationId: f.org.id, pageId: page.id, expectedVersionId: a })
  // Independent immutable historical snapshots: no old source is cleared or mutated to make B clean.
  const b = await f.prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 2,
    authorId: f.owner.id, authorType: 'user', body: '<p>deadline CURRENT_PROJECT_DECISION</p>',
    basisScopes: { create: { organizationId: f.org.id, scopeType: 'project', scopeId: f.project.id } } } })
  const publishB = async () => {
    await provider.publishPage({ organizationId: f.org.id, pageId: page.id, expectedVersionId: b.id })
    await f.prisma.$executeRaw(Prisma.sql`UPDATE knowledge_page_chunks
      SET embedding = ${vector}::vector, embedding_model = 'source-race-test'
      WHERE version_id = ${b.id}::uuid`)
  }
  const request = await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'request',
    input: { senderAccount: f.source.senderAccount, projectId: f.project.id } })
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id,
    { kind: 'approve', consentId: request.requests[0]!.id, duration: '10m' })
  const ref = await f.createRun({ uidUntil: 11 })
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: ref.runId } })
  const task = await f.prisma.task.create({ data: { runId: run.id, agentId: f.agent.id,
    organizationId: f.org.id, purpose: 'Exact publication source test' } })
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, role: 'system',
    agentId: f.agent.id, content: 'Received UID 10' } })
  const actorContext = await admitLocalActor(f.prisma, { ...f.actor,
    actor: { actorType: 'agent' as const, actorId: f.agent.id },
    actionContext: { ...f.actor.actionContext, purpose: EMAIL_TRIGGER_REPLY_PURPOSE } })
  const context = { agent: { ...f.agent, agentKind: 'personal_assistant', effort: 'medium' },
    channel: { ...f.channel, owningTeamId: f.team.id }, run, task, boundAgentIds: [],
    consumedSources: createConsumedSourceSink() } as RunContext
  context.emailTriggerReply = (await loadEmailReplyConfinement(f.prisma, context,
    RunExecuteJobPayloadSchema.parse({ ...ref, actorContext, messageId: message.id, taskId: task.id })))!
  let swapped = false
  const raced = new Proxy(f.prisma, { get(target, key) {
    if (key === 'knowledgePage') return new Proxy(target.knowledgePage, { get(delegate, method) {
      if (method === 'findMany') return async (args: Parameters<typeof delegate.findMany>[0]) => {
        if (!swapped) { swapped = true; await publishB() }
        return delegate.findMany(args)
      }
      return Reflect.get(delegate, method)
    } })
    return Reflect.get(target, key)
  } })
  const builtin = { prisma: raced, actorContext, agentId: f.agent.id, agentKind: 'personal_assistant',
    channel: context.channel, runContext: context, consumedSources: context.consumedSources,
    run: { id: run.id, threadId: f.thread.id, interactive: false } } as BuiltinToolRuntimeContext
  const old = await runKbSearchTool(builtin, { query: 'deadline', spaceId: space.id })
  assert(!old.outputPreview.includes('PRIVATE_OLD_PUBLICATION'))
  assert.deepEqual(context.consumedSources.admittedVersions?.(), [])
  builtin.prisma = f.prisma
  const clean = await runKbSearchTool(builtin, { query: 'deadline', spaceId: space.id })
  assert(clean.outputPreview.includes('CURRENT_PROJECT_DECISION'))
  assert(context.consumedSources.admittedVersions?.().some(source => source.id === b.id))
  assert(!context.consumedSources.admittedVersions?.().some(source => source.id === a))
  await emailReplyReviewedDocumentSources(builtin)

  // Separate immutable snapshots make both real retrieval lanes cross the publication boundary.
  const laneSpace = await provider.createSpace({ organizationId: f.org.id, projectId: f.project.id,
    teamId: f.team.id, name: 'Lane decisions', createdBy: f.owner.id, visibility: 'project' })
  const lanePage = await provider.createPage({ organizationId: f.org.id, spaceId: laneSpace.id, title: 'Lane decisions',
    body: '<p>handoff PRIVATE_LANE_A</p>', authorId: f.owner.id, authorType: 'user', createdBy: f.owner.id,
    basisScopes: [{ scopeType: 'user', scopeId: f.owner.id }] })
  await provider.publishPage({ organizationId: f.org.id, pageId: lanePage.id,
    expectedVersionId: lanePage.latestVersion!.id })
  const laneB = await f.prisma.knowledgePageVersion.create({ data: { pageId: lanePage.id, versionNumber: 2,
    authorId: f.owner.id, authorType: 'user', body: '<p>handoff CURRENT_LANE_B</p>',
    basisScopes: { create: { organizationId: f.org.id, scopeType: 'project', scopeId: f.project.id } } } })
  const originalQuery = f.prisma.$queryRaw.bind(f.prisma)
  let lexicalDone!: () => void
  const lexical = new Promise<void>(done => { lexicalDone = done })
  const mixed = new Proxy(f.prisma, { get(target, key) {
    if (key === '$queryRaw') return async (query: Prisma.Sql) => {
      if (query.sql.includes('websearch_to_tsquery')) {
        const rows = await originalQuery(query)
        await provider.publishPage({ organizationId: f.org.id, pageId: lanePage.id,
          expectedVersionId: laneB.id })
        await f.prisma.$executeRaw(Prisma.sql`UPDATE knowledge_page_chunks
          SET embedding = ${vector}::vector, embedding_model = 'source-race-test'
          WHERE version_id = ${laneB.id}::uuid`)
        lexicalDone(); return rows
      }
      await lexical
      return originalQuery(query)
    }
    return Reflect.get(target, key)
  } })
  const result = await searchNativePagesHybrid(mixed, { organizationId: f.org.id, spaceId: laneSpace.id,
    query: 'handoff', publishedOnly: true, limit: 1, embeddingModel: 'source-race-test',
    queryEmbedding: [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)],
    disclosureViewer: { kind: 'user', userId: f.owner.id, scopes: [
      { scopeType: 'user', scopeId: f.owner.id }, { scopeType: 'project', scopeId: f.project.id }] } })
  assert.equal(result.data.length, 1)
  assert.equal(result.data[0]!.page.latestVersion!.id, laneB.id)
  assert(!JSON.stringify(result.data).includes('PRIVATE_LANE_A'))
  assert(result.data[0]!.passages?.every(passage => passage.content.includes('CURRENT_LANE_B')))

  await withSmtp(async (sendMailbox, received) => {
    builtin.atRestEncryptionKeyRing = EMAIL_REPLY_TEST_KEY
    builtin.commsMailboxSend = sendMailbox
    builtin.commsMailboxRead = async () => {
      const c = (await provider.updatePage(page.id, { organizationId: f.org.id, baseVersionId: b.id,
        body: '<p>deadline LATER_PROJECT_DECISION</p>', authorType: 'user', authorId: f.owner.id }))!
      await provider.publishPage({ organizationId: f.org.id, pageId: page.id,
        expectedVersionId: c.latestVersion!.id })
      return { uid: 10, uidValidity: 7, from: f.correspondent.address, fromName: 'Allowed', to: [f.mailbox.address], cc: [],
        subject: 'Decision update', messageId: 'source-race@example.test', text: 'Jak jsme na tom?',
        date: new Date().toISOString(), attachments: [], truncated: false,
        replySafety: { fromAddressCount: 1, replyToAddress: null, classification: 'normal' as const } }
    }
    await assert.rejects(runEmailTriggerReplyTool(builtin, { text: 'CURRENT_PROJECT_DECISION',
      message: { kind: 'mailbox', uid: 10, uidValidity: 7, folder: 'INBOX' } }), EmailTriggerReplyError)
    assert.equal(received.length, 0, 'changing the exact publication after read refuses before SMTP')
    assert.equal((await provider.listVersions(f.org.id, page.id)).length, 3, 'all version history survives')
  })
})

runDatabaseTest('kb_search dispatcher uses same-model semantic retrieval and retains authorized lexical fallback', async t => {
  const f = await emailReplyFixture(t)
  const provider = createNativeKnowledgeProvider(f.prisma)
  const space = await provider.createSpace({ organizationId: f.org.id, projectId: f.project.id,
    teamId: f.team.id, name: 'Retrieval', createdBy: f.owner.id, visibility: 'project' })
  const create = async (title: string, body: string) => provider.createPage({
    organizationId: f.org.id, spaceId: space.id, title, body,
    authorId: f.owner.id, authorType: 'user', createdBy: f.owner.id,
    basisScopes: [{ scopeType: 'project', scopeId: f.project.id }],
  })
  const semantic = await create('Recovery handbook', '<p>Restore service after an outage.</p>')
  await create('deployment checklist', '<p>deployment steps</p>')
  const privatePage = await create('Hidden recovery', '<p>deployment PRIVATE_SEMANTIC_SOURCE</p>')
  await f.prisma.knowledgePage.update({ where: { id: privatePage.id },
    data: { privateToAgentId: f.agent.id } })
  await f.prisma.$executeRaw(Prisma.sql`UPDATE knowledge_page_chunks
    SET embedding = ${vector}::vector, embedding_model = 'kb-dispatch-test'
    WHERE page_id IN (${semantic.id}::uuid, ${privatePage.id}::uuid)`)
  const privateChunks = await f.prisma.$executeRaw(Prisma.sql`UPDATE knowledge_page_chunks
    SET private_to_agent_id = ${f.agent.id}::uuid WHERE page_id = ${privatePage.id}::uuid`)
  assert.ok(privateChunks > 0, 'the exclusion check needs an indexed private candidate')
  let calls = 0
  const builtin = { prisma: f.prisma, actorContext: f.actor, agentId: f.agent.id,
    agentKind: 'personal_assistant', channel: { ...f.channel, owningTeamId: f.team.id },
    run: { id: f.agent.id, threadId: f.thread.id, interactive: false },
  } as BuiltinToolRuntimeContext
  const search = async () => {
    const result = await dispatchKbTool('kb_search', { query: 'deployment', spaceId: space.id }, builtin, 'deployment')
    assert.ok(result)
    assert.equal(result.success, true, result.output)
    assert.doesNotMatch(result.output, /PRIVATE_SEMANTIC_SOURCE|Hidden recovery/)
    return result.output
  }
  const tail = Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)
  const validVector = [1, ...tail]
  const client = (embeddingModel?: string, response: number[] | Error = validVector) => ({ embeddingModel,
    embed: async () => {
      calls++
      if (response instanceof Error) throw response
      return response
    },
  }) as unknown as BuiltinToolRuntimeContext['modelClient']
  builtin.modelClient = client('kb-dispatch-test')
  assert.match(await search(), /Recovery handbook/)
  assert.equal(calls, 1, 'one existing embedding call')
  for (const model of [undefined, 'incompatible-model']) {
    builtin.modelClient = client(model)
    const output = await search()
    assert.doesNotMatch(output, /Recovery handbook/)
    assert.match(output, /deployment checklist/)
  }
  for (const response of [new Error('synthetic embedding failure'), [1], [0, ...tail],
    [NaN, ...tail], [Number.MAX_VALUE, ...tail], [Number.MIN_VALUE, ...tail]]) {
    builtin.modelClient = client('kb-dispatch-test', response)
    const fallback = await search()
    assert.match(fallback, /deployment checklist/)
    assert.doesNotMatch(fallback, /Recovery handbook/)
  }
  builtin.modelClient = undefined
  assert.match(await search(), /deployment checklist/)
})
