import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { createNativeKnowledgeProvider, readableKnowledgePage, reviewProjectBodyDisclosure,
  shareProjectBodyDisclosure, preparePublishedBodyDisclosureRead } from '@nessie/knowledge'
import { resolveDisclosureViewer } from '@nessie/runtime'
import { emailTriggerReplyConsent, prepareEmailTriggerReplyDispatch } from '@nessie/team-admin'
import { emailReplyFixture, EMAIL_REPLY_TEST_KEY } from '../../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { runKbListTool, runKbPageReadTool, runKbSearchTool } from '../../src/run/pa-tools/knowledge.js'
import { runEmailTriggerReplyTool } from '../../src/run/pa-tools/email-trigger-replies.js'
import { PersonalInferenceInputAuthoritySchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { authorizeContextSources, currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { prepareRunExecution } from '../../src/run/execute/run-setup.js'
import { retainContextEvidence, readContextEvidence } from '../../src/run/execute/context-state-store.js'
import { coverProviderInputComponent, finalizeProvenancedProviderInput, retainPersonalProviderInputAuthority }
  from '../../src/run/execute/provenanced-provider-input.js'
import type { DeepWaterHandoffGuard } from '../../src/run/deepwater-handoff-guard.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { withSmtp } from './clients-email-smtp-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('existing published v4 requires exact human body release; confined read and SMTP retain current fences', async t => {
  const f = await emailReplyFixture(t)
  await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
  const foreign = await f.prisma.project.create({ data: { organizationId: f.org.id,
    teamId: f.team.id, name: 'Other source project', members: { create: { userId: f.owner.id } } } })
  const sourceChannel = await f.prisma.channel.create({ data: { organizationId: f.org.id,
    projectId: foreign.id, teamId: f.team.id, visibility: 'private', label: 'Original private source',
    slug: `body-source-${randomUUID()}`, members: { create: { userId: f.owner.id } } } })
  const sourceThread = await f.prisma.thread.create({ data: { channelId: sourceChannel.id } })
  await f.prisma.message.create({ data: { threadId: sourceThread.id, role: 'user', userId: f.owner.id,
    content: 'Fictional launch question, owned by the sharing person.' } })
  const space = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, name: 'Reviewed decisions', createdBy: f.owner.id } })
  const page = await f.prisma.knowledgePage.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, spaceId: space.id, title: 'Decisions', createdBy: f.owner.id } })
  const versions = []
  for (let number = 1; number <= 4; number++) versions.push(await f.prisma.knowledgePageVersion.create({ data: {
    pageId: page.id, versionNumber: number, authorType: 'agent', authorId: f.agent.id,
    body: number === 4 ? '<p>Paper Kite launches 27 November.</p>' : `<p>RAW_ANCESTOR_${number}</p>`,
    basisScopes: { create: [
      { organizationId: f.org.id, scopeType: 'project', scopeId: f.project.id },
      { organizationId: f.org.id, scopeType: 'project', scopeId: foreign.id },
      { organizationId: f.org.id, scopeType: 'user', scopeId: f.owner.id },
      { organizationId: f.org.id, scopeType: 'channel', scopeId: sourceChannel.id },
    ] }, disclosureSources: { create: { organizationId: f.org.id, sourceChannelId: sourceChannel.id,
      sourceAuthorUserId: f.owner.id } },
  } }))
  const v4 = versions[3]!
  await f.prisma.knowledgePage.update({ where: { id: page.id }, data: {
    status: 'published', publishedVersionId: v4.id } })
  await createNativeKnowledgeProvider(f.prisma).publishPage({ organizationId: f.org.id,
    pageId: page.id, expectedVersionId: v4.id, actorUserId: f.owner.id })
  const pending = await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id,
    { kind: 'request', input: { senderAccount: f.source.senderAccount, projectId: f.project.id } })
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id,
    { kind: 'approve', consentId: pending.requests[0]!.id, duration: '10m' })
  const ref = await f.createRun({ uidUntil: 11 })
  const permission = await prepareEmailTriggerReplyDispatch(f.prisma, ref)
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: ref.runId } })
  const task = await f.prisma.task.create({ data: { runId: run.id, agentId: f.agent.id,
    organizationId: f.org.id, purpose: 'Use only the reviewed published body' } })
  const context: RunContext = { agent: { ...f.agent, agentKind: 'personal_assistant', effort: 'medium' },
    run, task, channel: { ...f.channel, owningTeamId: f.team.id }, boundAgentIds: [],
    consumedSources: createConsumedSourceSink(), soleReaderUserId: f.owner.id,
    emailTriggerReply: { scope: permission.scope, payload: permission.payload, run: ref } }
  const kickoff = await f.prisma.message.create({ data: { threadId: f.thread.id, role: 'system',
    content: 'Reply to the approved arrival using its reviewed project.', agentId: f.agent.id } })
  const payload = RunExecuteJobPayloadSchema.parse({ actorContext: { ...f.actor,
    actor: { actorType: 'agent', actorId: f.agent.id }, actionContext: { ...f.actor.actionContext,
      effectiveUserId: f.owner.id, purpose: 'email.trigger.reply' } }, runId: run.id,
    agentId: f.agent.id, taskId: task.id, threadId: f.thread.id, messageId: kickoff.id, interactive: false })
  const forbid = () => { throw new Error('Unrelated recall or provider inference was attempted') }
  const deps = { prisma: f.prisma, modelClient: { embed: forbid }, searchConfig: { pool: { query: forbid } },
    queueProvider: {}, realtimeTransport: {} } as unknown as ExecutionDependencies
  const setup = await prepareRunExecution(deps, payload, context, {
    deepWaterHandoffGuard: { suppressBuiltin: async () => false } as DeepWaterHandoffGuard,
    isHandoffTurn: false, prompt: kickoff.content, trigger: { id: kickoff.id, rootMessageId: null },
  })
  assert.ok(context.emailTriggerReply)
  assert.deepEqual([...setup.resolvedToolIds].sort(),
    ['email_trigger_reply', 'kb_list', 'kb_page_read', 'kb_search', 'mailbox_read'].sort())
  assert.equal(setup.executorToolset.descriptors.length, 0)
  assert.equal(setup.mcpToolset.entries.length, 0)
  const builtin = { prisma: f.prisma, actorContext: payload.actorContext, agentId: f.agent.id,
    agentKind: 'personal_assistant', channel: context.channel, runContext: context,
    consumedSources: context.consumedSources, run: { id: run.id, threadId: f.thread.id,
      originatingUserId: f.owner.id, interactive: false } } as BuiltinToolRuntimeContext
  const list = () => runKbListTool(builtin, { spaceId: space.id, publishedOnly: true })
  assert.match((await list()).outputPreview, /no readable published pages in this scope/)
  assert.ok(!(await runKbPageReadTool(builtin, { pageId: page.id })).outputPreview.includes('27 November'))
  const publisher = { organizationId: f.org.id, teamId: f.team.id, userId: f.owner.id, pageId: page.id }
  const review = await reviewProjectBodyDisclosure(f.prisma, publisher)
  assert.equal(review.versionId, v4.id)
  assert.equal(review.versionNumber, 4)
  assert.ok(!JSON.stringify(review).includes('RAW_ANCESTOR'))
  await assert.rejects(shareProjectBodyDisclosure(f.prisma, { ...publisher, ...review, projectId: foreign.id }))
  await assert.rejects(shareProjectBodyDisclosure(f.prisma, { ...publisher, ...review, contentHash: '0'.repeat(64) }))
  const grant = await shareProjectBodyDisclosure(f.prisma, { ...publisher, ...review })
  assert.equal(await f.prisma.scopeDisclosureGrant.count({ where: { organizationId: f.org.id } }), 0)
  await f.prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 5,
    authorType: 'agent', authorId: f.agent.id, body: '<p>PRIVATE_NEW_DRAFT</p>',
    basisScopes: { create: { organizationId: f.org.id, scopeType: 'user', scopeId: f.other.id } } } })
  await f.prisma.knowledgePage.update({ where: { id: page.id }, data: { status: 'draft', title: 'PRIVATE_NEW_TITLE' } })
  assert.match((await list()).outputPreview, /27 November/)
  const read = await runKbPageReadTool(builtin, { pageId: page.id })
  assert.match(read.outputPreview, /27 November/)
  assert.ok(!read.outputPreview.includes('PRIVATE_') && !read.outputPreview.includes('RAW_ANCESTOR'))
  assert.ok(!(await runKbPageReadTool(builtin, { pageId: page.id, versionId: versions[0]!.id }))
    .outputPreview.includes('RAW_ANCESTOR'))
  const search = await runKbSearchTool(builtin, { projectId: f.project.id, spaceId: space.id, query: 'Paper Kite', publishedOnly: true })
  assert.match(search.outputPreview, /27 November/)
  assert.ok(!search.outputPreview.includes('PRIVATE_'))
  const receipt = context.consumedSources.admittedVersions?.().find(row => row.id === v4.id)
  assert.equal(receipt?.disclosureGrantId, grant.id)
  const sourceReceipt = currentContextSourceReceipt(context)
  const message = coverProviderInputComponent({ role: 'tool' as const, content: read.outputPreview },
    'tool_result', [sourceReceipt])
  const finalized = finalizeProvenancedProviderInput([message])
  if (finalized.kind !== 'ready') return assert.fail('The real read must admit sealed provider input')
  const proof = retainPersonalProviderInputAuthority(finalized.providerInput, 'a'.repeat(64),
    [message], sourceReceipt, [sourceReceipt])
  assert.ok(proof)
  const evidenceId = await withRunExecutorFence(run.id, async () => {
    assert.equal((await claimRunForExecution(f.prisma, run.id)).claimed, true)
    return retainContextEvidence({ prisma: f.prisma, runId: run.id, payload: { inputAuthority: proof, message },
      sourceReceipts: [sourceReceipt] })
  })
  context.assertContextSources = async () => {
    const retained = await readContextEvidence({ prisma: f.prisma, runId: run.id, evidenceId,
      authorize: receipts => authorizeContextSources(deps, payload, context, receipts) })
    const sealed = PersonalInferenceInputAuthoritySchema.parse((retained as { inputAuthority: unknown }).inputAuthority)
    assert.equal(sealed.consumedReceipt.versions[0]?.disclosureGrantId, grant.id)
    await authorizeContextSources(deps, payload, context, sealed.contextReceipts)
  }
  await context.assertContextSources()
  assert.deepEqual(context.consumedSources.list(), [{ scopeType: 'project', scopeId: f.project.id }])
  assert.equal(await f.prisma.knowledgePageVersionBasisScope.count({ where: { versionId: v4.id } }), 4)
  const provider = createNativeKnowledgeProvider(f.prisma)
  const outsider = await resolveDisclosureViewer(f.prisma, f.org.id, f.other.id, { teamId: f.team.id })
  const sourcePage = (await provider.getPage(f.org.id, page.id))!
  assert.equal(await readableKnowledgePage(provider, sourcePage, outsider, true), null)
  await f.prisma.projectMember.delete({ where: { projectId_userId: {
    projectId: foreign.id, userId: f.owner.id } } })
  await assert.rejects(list(), /current.*source|source.*access|read every source/i)
  await f.prisma.projectMember.create({ data: { projectId: foreign.id, userId: f.owner.id } })
  await withSmtp(async (send, received) => {
    builtin.atRestEncryptionKeyRing = EMAIL_REPLY_TEST_KEY
    builtin.commsMailboxSend = send
    const original = { uid: 10, uidValidity: 7, from: f.correspondent.address, fromName: 'Allowed',
      to: [f.mailbox.address], cc: [], subject: 'Launch?', date: new Date().toISOString(),
      messageId: `${randomUUID()}@example.test`, text: 'Kdy? pls', attachments: [], truncated: false,
      replySafety: { fromAddressCount: 1, replyToAddress: null, classification: 'normal' as const } }
    const args = { text: 'Paper Kite launches 27 November.',
      message: { kind: 'mailbox', uid: 10, uidValidity: 7, folder: 'INBOX' } }
    builtin.commsMailboxRead = async () => {
      await f.prisma.disclosureGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } })
      return original
    }
    await assert.rejects(runEmailTriggerReplyTool(builtin, args))
    assert.equal(received.length, 0, 'release revoked after reading never reaches SMTP')
    await shareProjectBodyDisclosure(f.prisma, { ...publisher, ...review })
    builtin.commsMailboxRead = async () => original
    for (const mutation of [
      { visibility: 'private' as const }, { deletedAt: new Date() }, { publishedVersionId: versions[0]!.id },
    ]) {
      await f.prisma.knowledgePage.update({ where: { id: page.id }, data: mutation })
      await assert.rejects(runEmailTriggerReplyTool(builtin, args))
      assert.equal(received.length, 0)
      await f.prisma.knowledgePage.update({ where: { id: page.id }, data: {
        visibility: 'project', deletedAt: null, publishedVersionId: v4.id } })
    }
    const contaminated = createConsumedSourceSink()
    contaminated.addAll(context.consumedSources.list())
    for (const current of context.consumedSources.admittedVersions?.() ?? []) {
      contaminated.recordAdmittedVersion?.(current)
    }
    contaminated.add({ scopeType: 'project', scopeId: foreign.id })
    await assert.rejects(runEmailTriggerReplyTool({ ...builtin, consumedSources: contaminated }, args))
    assert.equal(received.length, 0, 'release does not authorize a separately read raw source')
    await f.prisma.project.update({ where: { id: foreign.id }, data: { teamId: null } })
    await assert.rejects(runEmailTriggerReplyTool(builtin, args))
    assert.equal(received.length, 0)
    await f.prisma.project.update({ where: { id: foreign.id }, data: { teamId: f.team.id } })
    await f.prisma.channel.update({ where: { id: sourceChannel.id }, data: { deletedAt: new Date() } })
    await assert.rejects(runEmailTriggerReplyTool(builtin, args))
    assert.equal(received.length, 0)
    await f.prisma.channel.update({ where: { id: sourceChannel.id }, data: { deletedAt: null } })
    const savedReceipt = receipt!
    context.consumedSources.recordAdmittedVersion?.({ ...savedReceipt, disclosureGrantId: randomUUID() })
    await assert.rejects(runEmailTriggerReplyTool(builtin, args))
    context.consumedSources.recordAdmittedVersion?.(savedReceipt)
    builtin.commsMailboxSend = async (...args) => {
      await assert.rejects(f.prisma.$transaction(tx => tx.$queryRaw`
        SELECT id FROM disclosure_grants WHERE id = ${grant.id}::uuid FOR UPDATE NOWAIT`), /55P03|could not obtain lock/)
      // Actual state writers overlap the held provider operation and must not pass its authority fence.
      await assert.rejects(f.prisma.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`
        await tx.project.update({ where: { id: foreign.id }, data: { teamId: null } })
      }), /55P03|lock timeout/)
      await assert.rejects(f.prisma.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`
        await tx.channel.update({ where: { id: sourceChannel.id }, data: { deletedAt: new Date() } })
      }), /55P03|lock timeout/)
      return send(...args)
    }
    assert.match((await runEmailTriggerReplyTool(builtin, args)).outputPreview, /sent/)
    assert.match((await runEmailTriggerReplyTool(builtin, args)).outputPreview, /sent/)
    assert.equal(received.length, 1)
  })
})


for (const state of ['active', 'revoked_team', 'revoked_issuer', 'unavailable', 'changed_epoch'] as const) {
  dbTest(`published body release revalidates bound publisher without a stored-membership fallback: ${state}`, async t => {
    const f = await emailReplyFixture(t)
    await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
    const space = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.org.id,
      projectId: f.project.id, name: 'Decisions', createdBy: f.owner.id } })
    const page = await f.prisma.knowledgePage.create({ data: { organizationId: f.org.id,
      projectId: f.project.id, spaceId: space.id, title: 'Decision', createdBy: f.owner.id,
      versions: { create: { versionNumber: 4, authorType: 'agent', authorId: f.agent.id, body: '<p>27 November</p>',
        basisScopes: { create: { organizationId: f.org.id, scopeType: 'user', scopeId: f.owner.id } } } },
    }, include: { versions: true } })
    await f.prisma.knowledgePage.update({ where: { id: page.id }, data: {
      status: 'published', publishedVersionId: page.versions[0]!.id } })
    const publisher = { organizationId: f.org.id, teamId: f.team.id, userId: f.owner.id, pageId: page.id }
    const review = await reviewProjectBodyDisclosure(f.prisma, publisher)
    await shareProjectBodyDisclosure(f.prisma, { ...publisher, ...review })
    const externalOrgId = `body-org-${randomUUID()}`
    const externalTeamId = `body-team-${randomUUID()}`
    await f.prisma.organization.update({ where: { id: f.org.id }, data: { externalOrgId } })
    await f.prisma.team.update({ where: { id: f.team.id }, data: { externalOrgId, externalTeamId } })
    assert.ok(await f.prisma.integratedProduct.findUnique({ where: { slug: 'nessie' } }))
    await f.prisma.productAccountLink.create({ data: { organizationId: f.org.id, userId: f.owner.id,
      productSlug: 'nessie', status: 'linked', activeOrgId: externalOrgId, activeTeamId: externalTeamId,
      uoaSub: `body-subject-${f.owner.id}`, uoaTokenVersion: 4 } })
    // These legacy local membership rows cannot authorize a bound tenant.
    await f.prisma.organizationMember.updateMany({ where: { organizationId: f.org.id },
      data: { deactivatedAt: new Date() } })
    const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
    let locked = false
    let reads = 0
    const deps = { settings: { authBaseUrl: 'https://uoa.example.test', clientSecret: 'synthetic-body-test',
      configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
      privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() },
      resolveHost: async () => ['8.8.8.8'] as never,
      fetchImpl: (async () => {
        assert.equal(locked, false, 'no network read may happen under transport locks')
        reads++
        if (state === 'unavailable') return new Response('', { status: 503 })
        return new Response(JSON.stringify({ org: { org_id: externalOrgId, org_role: 'owner',
          teams: state === 'revoked_team' ? [] : [externalTeamId] } }))
      }) as never }
    if (state === 'revoked_issuer') await f.prisma.productAccountLink.update({ where: {
      organizationId_userId_productSlug: { organizationId: f.org.id, userId: f.owner.id, productSlug: 'nessie' },
    }, data: { status: 'revoked' } })
    const prepare = () => preparePublishedBodyDisclosureRead(f.prisma, { organizationId: f.org.id,
      versionId: review.versionId, viewer: { kind: 'user', userId: f.owner.id, teamId: f.team.id,
        scopes: [{ scopeType: 'project', scopeId: f.project.id }] } }, deps)
    if (state === 'unavailable' || state === 'revoked_issuer') {
      await assert.rejects(prepare(), state === 'unavailable' ? /UOA_AUTHORIZATION_UNAVAILABLE/ : /UOA_AUTHORIZATION_DENIED/)
    } else {
      const prepared = await prepare()
      const before = reads
      if (state === 'changed_epoch') await f.prisma.productAccountLink.update({ where: {
        organizationId_userId_productSlug: { organizationId: f.org.id, userId: f.owner.id, productSlug: 'nessie' },
      }, data: { uoaTokenVersion: 5 } })
      locked = true
      if (state === 'active') assert.equal((await f.prisma.$transaction(tx => prepared(tx, true)))?.versionId,
        review.versionId)
      else await assert.rejects(f.prisma.$transaction(tx => prepared(tx, true)), /current.*source|read every source/i)
      assert.equal(reads, before)
    }
    assert.equal(await f.prisma.mailboxSendAction.count({ where: { connectionId: f.mailbox.id } }), 0)
  })
}
