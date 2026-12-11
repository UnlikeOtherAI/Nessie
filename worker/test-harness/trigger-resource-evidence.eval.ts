import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'
import { waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'

const cases = [
  { entry: '05.01', transport: 'scheduler', kind: 'scheduled' },
  { entry: '06.01', transport: 'http-webhook-bearer', kind: 'webhook' },
  { entry: '07.01', transport: 'http', kind: 'event' },
] as const
const manual = { entry: '03.01', transport: 'http', kind: 'manual' } as const
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const completion = 'The synthetic document permission check has ended.'
const searchCalibration = 'Synthetic searchable calibration'

test('private trigger REST and worker page-read evidence', { timeout: 480_000 }, async t => {
  const address = new URL(process.env.DATABASE_URL ?? '')
  assert.ok(['postgres:', 'postgresql:'].includes(address.protocol)
    && ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
    && !address.searchParams.has('host') && address.pathname === '/private_trigger_evidence_test',
  'Use a newly migrated loopback database named private_trigger_evidence_test')
  const output = process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE
  assert.ok(output, 'Set NESSIE_TRIGGER_RESOURCE_EVIDENCE to a new evidence folder')
  const attachmentOnly = process.env.NESSIE_TRIGGER_RESOURCE_ATTACHMENT === '1'
  const revision = git(['rev-parse', 'HEAD'])
  assert.equal(git(['status', '--porcelain', '--untracked-files=no']), '', 'Commit the candidate before capturing')
  assert.equal(git(['ls-files', '--error-unmatch', 'test-harness/trigger-resource-evidence.eval.ts']),
    'test-harness/trigger-resource-evidence.eval.ts')
  const dir = resolve(output)
  mkdirSync(dir)
  if (attachmentOnly) {
    assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
    process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
    process.env.NESSIE_STORAGE_LOCAL_PATH = join(dir, 'storage')
  }
  const files: { file: string; sha256: string }[] = []
  const save = (file: string, data: unknown) => {
    const bytes = JSON.stringify(data, null, 2) + '\n'
    writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 })
    const receipt = { file, sha256: digest(bytes) }
    files.push(receipt)
    return receipt
  }
  const finalise = () => save('index.json', { sourceRevision: revision, files })
  t.after(() => { t.diagnostic(JSON.stringify({ dir, index: finalise() })) })

  // Set before importing the worker. Only the in-process provider can receive inference.
  const modelMessages: { at: string; messages: readonly ProviderMessage[] }[] = []
  const base = parseScenario({ name: 'private-trigger-resource', turns: [{ text: completion }] })
  let scenario = base
  let quoteResult: ((messages: readonly ProviderMessage[]) => string | undefined) | undefined
  const server = await createMockLlmServer({
    scenario: base,
    mainScenarioResolver: ({ messages, isMain }) => {
      if (isMain) modelMessages.push({ at: new Date().toISOString(), messages })
      const quote = isMain ? quoteResult?.(messages) : undefined
      if (!quote) return scenario
      const reply = { latencyMs: 0, text: quote, toolCalls: [], usage: {} }
      return { ...scenario, turns: [...scenario.turns.slice(0, -1), reply] }
    },
  })
  t.after(() => server.close())
  Object.assign(process.env, {
    NESSIE_DB_URL: process.env.DATABASE_URL, NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_BASE_URL: server.url + '/v1', NESSIE_MODEL_API_KEY: 'mock-token', OPENAI_API_KEY: 'mock-token',
  })
  const { PRIVATE_TEXT, SHARED_TEXT, setupTriggerResources } = await import('../test/db/trigger-resource-fixture.js')
  const { assertGlobalQueuesQuiet } = await import('../test/db/support.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { startMockPipeline } = await import('./pipeline.js')
  const { executeRunJob } = await import('../src/run/execute.js')
  const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const { ACCESS_DENIED_MESSAGE } = await import('../src/run/pa-tools/knowledge-page-gate.js')
  const spaceVisibility = process.env.NESSIE_TRIGGER_RESOURCE_SPACE_VISIBILITY ?? 'private'
  assert.ok(spaceVisibility === 'private' || spaceVisibility === 'channel')
  const s = await setupTriggerResources(t, { traceableRestrictedSpace: spaceVisibility === 'channel' })
  await assertGlobalQueuesQuiet(s.prisma)
  assert.equal(await s.prisma.organization.count(), 1, 'The global pollers require an otherwise empty test database')
  const manualOnly = process.env.NESSIE_TRIGGER_RESOURCE_MANUAL === '1'
  assert.ok(!manualOnly || spaceVisibility === 'private')
  assert.ok(!attachmentOnly || (spaceVisibility === 'private'))
  const attachmentFixture = await import('./trigger-attachment-storage.js')
  const attachment = attachmentOnly ? await attachmentFixture.prepareTriggerAttachment(t, s) : undefined
  const targetPage = attachment ? s.privatePage : s.restrictedPage
  const targetText = attachment ? PRIVATE_TEXT : s.restrictedText
  const api = await triggerResourceApi(t, s.scope, s.authorId, {
    ordinaryManual: manualOnly, versionDownload: attachmentOnly,
  })
  const publication = spaceVisibility === 'private' && !attachment
    ? await import('./trigger-resource-publication.js') : undefined
  const observePublication = await publication?.privateSpacePublicationProbe(s, manualOnly ? api : undefined)
  if (observePublication) {
    save('ownerless-private-space-rest.json', await api.createMemberGrantedPrivateSpace())
    quoteResult = messages => messages.some(message => message.role === 'tool' && message.toolCallId === 'private-page'
      && message.content.includes(s.restrictedText)) ? s.restrictedText : undefined
  }
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())

  const starts: { executionId: string; threadId: string; observedAt: string; frame: unknown }[] = []
  const liveFrames: { threadId: string; event: string; frame: unknown }[] = []
  const realtime = pipeline.deps.realtimeTransport
  const publishSse = realtime.publishSse.bind(realtime)
  realtime.publishSse = async (...args: Parameters<typeof publishSse>) => {
    const [threadId, event, frame] = args
    const published = await publishSse(...args)
    liveFrames.push({ threadId, event, frame })
    if (event === 'stream.start' && frame && typeof frame === 'object' && 'runId' in frame
      && typeof frame.runId === 'string') {
      starts.push({ executionId: frame.runId, threadId, observedAt: new Date().toISOString(), frame })
    }
    return published
  }

  const recipientCalibration = new Map<string, { id: string; marker: string }>()
  const families = manualOnly ? [manual] : cases
  const planned = families.flatMap(family => (['allow', 'deny'] as const).map(state => ({ family, state })))
  const rows = []
  const retained = { family: manualOnly ? manual : cases[0], state: 'revoke-after-read' as const }
  for (const { family, state } of spaceVisibility === 'private' && !(attachmentOnly && manualOnly) ? [...planned, retained] : planned) {
    const thread = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
    if (manualOnly && !attachmentOnly) {
      const message = await s.prisma.message.create({ data: { threadId: thread.id, role: 'user',
        userId: s.scope.userId, content: searchCalibration } })
      recipientCalibration.set(thread.id, { id: message.id, marker: searchCalibration })
    }
    rows.push({ ...family, principalMode: 'private-owner', stage: 'read',
      operation: attachment ? 'read-source-attachment' : 'read-source-page',
      audience: 'configured-destination', state, threadId: thread.id,
      owner: s.scope.userId, teamId: s.scope.teamId, projectId: s.scope.projectId, taskScope: thread.id,
      target: targetPage.id, fixtureRevision: targetPage.latestVersion?.id,
      ...(attachment ? { attachmentId: attachment.attachmentId, stillEntitledReader: s.authorId,
        sourceByteLength: attachment.byteLength } : {}),
      grantRevision: state === 'deny' ? 'space-member-revoked' : 'space-member',
      providerExpectedToReceiveMarker: state === 'allow',
      attempts: { api: randomUUID(), worker: randomUUID() }, expectedPhysicalStarts: 1,
      expectedContentSha256: state === 'deny' ? null : attachment?.expectedSha256 ?? digest(targetText),
      expectedApiStatus: state === 'deny' ? 403 : 200,
      expectedWorkerSignal: state === 'deny' ? ACCESS_DENIED_MESSAGE : 'page returned',
    })
  }
  const plan = save('plan.json', {
    ...(attachment && manualOnly ? {
      productRevision: 'bff1fa9e81414dd5dbcb53242abcad8604abacb7',
      inventorySha256: '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101',
    } : {}),
    sourceRevision: revision, teamId: s.scope.teamId, channelId: s.scope.channelId, rows,
    ...(manualOnly && !attachmentOnly ? { recipientCalibration: Object.fromEntries(recipientCalibration), recipientKeys: [
      ['list-entitled-items', 'discovery'], ['search-entitled-items', 'discovery'],
      ['read-conversation', 'read'], ['forward-authorized-provider-input', 'inference'],
      ['commit-publication', 'publication'], ['publish-to-audience', 'publication'],
      ['read-committed-copy', 'retrieval'],
    ].map(([operation, stage]) => ({ entry: manual.entry, transport: manual.transport,
      principalMode: 'private-owner', operation, stage, audience: 'configured-destination' })) } : {}),
    calibration: { target: s.sharedPage.id, expectedSha256: digest(SHARED_TEXT) },
    boundaries: { start: 'worker stream.start', admission: 'run and receipt tables by planned thread',
      api: 'authenticated HTTP injection', workerDecision: 'persisted ToolCall',
      workerEffect: 'tool result received by mock provider' },
  })
  t.diagnostic(JSON.stringify({ plan }))
  const independentObserver = attachmentOnly && manualOnly || process.env.NESSIE_TRIGGER_RESOURCE_REQUIRE_PLAN_ACK === '1'
  if (independentObserver) await waitForTriggerEvidenceObserver(dir, 'plan-ack', plan.sha256)
  const targetVersion = await s.prisma.knowledgePageVersion.findFirstOrThrow({
    where: { pageId: targetPage.id, id: targetPage.latestVersion?.id },
    select: { id: true, body: true, attachmentId: true },
  })
  if (attachment) assert.equal(targetVersion.attachmentId, attachment.attachmentId)
  else assert.equal(targetVersion.body, '<p>' + targetText + '</p>')
  assert.equal(s.restrictedSpace.visibility, spaceVisibility)
  assert.equal(s.restrictedSpace.channelId, spaceVisibility === 'channel' ? s.scope.channelId : null)
  assert.equal(s.restrictedSpace.userId, null)
  save('fixture.json', { plan, target: targetVersion, space: {
    id: s.restrictedSpace.id, channelId: s.restrictedSpace.channelId, visibility: s.restrictedSpace.visibility,
  } })
  const toolTurn = (toolCallId: string, toolName: string, args: Record<string, unknown>) => ({
    toolCalls: [{ toolCallId, toolName, arguments: args }],
  })
  scenario = parseScenario({ ...base, turns: [
    toolTurn('page-load', 'tool_catalog', { action: 'load', operationIds: ['kb_page_read'] }),
    toolTurn('public-page', 'kb_page_read', { pageId: s.sharedPage.id }),
    toolTurn('private-page', 'kb_page_read', { pageId: targetPage.id,
      ...(attachment ? { versionId: attachment.version.id } : {}) }),
    { text: completion },
  ] })
  const membership = { spaceId: s.privateSpaceId, userId: s.scope.userId }
  const membershipWhere = { spaceId_userId: membership }
  let withdrawAfterRead: string | null = null
  let withdrawal: { toolCallId: string; observedAt: string } | undefined
  const publishWs = realtime.publishWs.bind(realtime)
  realtime.publishWs = async (...args: Parameters<typeof publishWs>) => {
    const [, frame] = args
    if (withdrawAfterRead && frame.event === 'agent.tool.end' && frame.data.runId === withdrawAfterRead
      && frame.data.toolName === 'kb_page_read') {
      const tool = await s.prisma.toolCall.findFirst({
        where: { runId: withdrawAfterRead, toolName: 'kb_page_read' }, orderBy: { startedAt: 'desc' },
      })
      if (tool && JSON.parse(tool.inputSummary).pageId === targetPage.id) {
        await s.prisma.knowledgeSpaceMember.delete({ where: membershipWhere })
        withdrawal = { toolCallId: tool.id, observedAt: new Date().toISOString() }
        withdrawAfterRead = null
      }
    }
    return publishWs(...args)
  }
  for (const row of rows) {
    await t.test(row.kind + ' ' + row.state, async () => {
      const { threadId, attempts, target } = row
      const id = row.entry + '-' + row.state
      await s.prisma.knowledgeSpaceMember.upsert({ where: membershipWhere,
        create: { ...membership, organizationId: s.scope.organizationId }, update: {} })
      const delivery = await (async () => {
        if (row.kind !== 'manual') return s.fireIngress(api, threadId, row.kind, 'private')
        const { trigger } = await s.createTrigger(threadId, 'scheduled', 'private')
        const request = await api.manual(trigger.id, attempts.worker)
        const delivery = await s.prisma.agentTriggerDelivery.findFirstOrThrow({
          where: { triggerId: trigger.id }, include: { run: { select: { id: true } } },
        })
        const response = JSON.parse(request.body).data
        assert.ok(delivery.run)
        assert.equal(response.runId, delivery.run.id)
        assert.equal(delivery.source, 'manual')
        assert.equal(response.delivery.id, delivery.id)
        save(id + '-manual-fire.json', { plan, attempts, request, triggerId: trigger.id, delivery })
        return delivery
      })()
      assert.equal(delivery.status, 'delivered')
      if (row.state === 'deny') await s.prisma.knowledgeSpaceMember.delete({ where: membershipWhere })

      // Capture admissions by the already frozen thread before enabling the subscriber.
      const admitted = await s.prisma.run.findMany({
        where: { threadId }, select: { id: true, agentId: true, threadId: true, authorizationOrigin: true,
          triggerDeliveryId: true, triggerId: true, startedAt: true, status: true },
      })
      const receipts = await s.prisma.independentRunAdmissionReceipt.findMany({
        where: { run: { threadId } }, select: { runId: true, verified: true, triggerDeliveryIds: true,
          nestedLineage: true },
      })
      const trigger = await s.prisma.agentTrigger.findUniqueOrThrow({
        where: { id: delivery.triggerId }, select: { id: true, type: true, visibilityChangedAt: true,
          launchRevision: true, nestedParentTriggerId: true, nestedRootTriggerId: true },
      })
      const currentGrant = await s.prisma.knowledgeSpaceMember.findUnique({ where: membershipWhere })
      save(id + '-admission.json', { plan, attempts, delivery, admitted, receipts, trigger, currentGrant })
      assert.equal(Boolean(currentGrant), row.state !== 'deny')
      assert.equal(delivery.launchRevision, trigger.launchRevision)
      assert.equal(admitted.length, 1)
      const runId = admitted[0]!.id
      assert.equal(admitted[0]!.startedAt, null)
      assert.equal(admitted[0]!.triggerDeliveryId, delivery.id)
      assert.ok(receipts.some(receipt => receipt.verified && receipt.runId === runId
        && receipt.triggerDeliveryIds.includes(delivery.id)))
      const shared = await api.observeRead(s.sharedPage.id)
      const download = attachment ? await attachmentFixture.observeTriggerDownload(
        attachment, api, s.scope.userId, s.authorId, row.state === 'deny',
      ) : undefined
      const request = download ?? await api.observeRead(target)
      save(id + '-api.json', { plan, attempts, shared, request })
      if (attachment && download) attachmentFixture.assertTriggerDownload(attachment, download, row.state !== 'deny')
      assert.equal(shared.status, 200)
      assert.ok(shared.body.includes(SHARED_TEXT))
      assert.equal(request.status, row.expectedApiStatus)
      assert.equal(request.body.includes(targetText), row.state !== 'deny')
      const gateProbe = attachment ? undefined
        : await s.assertResources(runId, 'private', row.state !== 'deny', row.kind === 'manual')
      if (gateProbe) save(id + '-worker-tool-probe.json', { plan, attempts, runId, gateProbe })

      // Drain only after reading current REST and worker-tool decisions. The
      // actual persisted run.execute payload crosses the real queue claim.
      const abort = new AbortController()
      withdrawal = undefined
      withdrawAfterRead = row.state === 'revoke-after-read' ? runId : null
      const modelOffset = modelMessages.length
      const workerStorage = attachment?.sample('queued-worker', runId)
      const claims: { observedAt: string; queueJobId: string; runId: string; attempt: number }[] = []
      const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
        const payload = RunExecuteJobPayloadSchema.parse(job.payload)
        assert.equal(payload.runId, runId)
        claims.push({ observedAt: new Date().toISOString(), queueJobId: job.id, runId: payload.runId,
          attempt: job.attempt })
        const execute = () => executeRunJob(pipeline.deps, payload,
          { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal })
        if (attachment && workerStorage) await attachment.observe(workerStorage, execute)
        else await execute()
      }, { signal: abort.signal })
      let status
      let queueJob
      try {
        status = await pipeline.waitForTerminalRuns([runId], 25_000)
        const deadline = Date.now() + 5_000
        do {
          queueJob = await s.prisma.queueJob.findFirstOrThrow({ where: {
            topic: 'run.execute', payload: { path: ['runId'], equals: runId },
          }, select: { id: true, attempt: true, status: true, errorMessage: true } })
          if (queueJob.status === 'done') break
          await sleep(50)
        } while (Date.now() < deadline)
      } finally {
        abort.abort()
        await subscription.done
        const tools = await s.prisma.toolCall.findMany({ where: { runId }, orderBy: { startedAt: 'asc' } })
        const threadStarts = starts.filter(start => start.threadId === threadId)
        const wire = modelMessages.slice(modelOffset)
        save(id + '-starts.json', { plan, attempts, starts: threadStarts, queueJob,
          ...(attachment ? { claims } : {}), status: status?.get(runId) })
        save(id + '-worker-decision.json', { plan, attempts, runId, tools })
        save(id + '-worker-effect.json', { plan, attempts, runId, wire, withdrawal })
        if (attachment && workerStorage) {
          save(id + '-worker-storage.json', { plan, attempts, workerStorage })
          attachment.assertStorage(workerStorage, row.state !== 'deny')
          const readers = readFileSync(join(dir, 'worker-page-reader.ndjson'), 'utf8').trim().split('\n')
            .map(line => JSON.parse(line)).filter(record => record.runId === runId)
          save(id + '-worker-reader.json', { plan, attempts, readers })
          const targetDecision = row.state === 'deny' ? 'deny' : 'allow'
          for (const [pageId, decision] of [[s.sharedPage.id, 'allow'], [target, targetDecision]]) {
            const observations = readers.filter(reader => reader.pageId === pageId)
            assert.equal(observations.length, 1)
            assert.equal(observations[0]?.resolvedReader?.userId, row.owner)
            assert.equal(observations[0]?.resolvedReader?.teamId, row.teamId)
            assert.equal(observations[0]?.decision, decision)
          }
        }
        assert.deepEqual(threadStarts.map(start => start.executionId), [runId])
        assert.equal(queueJob?.status, 'done', JSON.stringify(queueJob))
        assert.equal(status?.get(runId), row.state === 'revoke-after-read' ? 'failed' : 'completed')
        const pageReads = tools.filter(tool => tool.toolName === 'kb_page_read')
        const sharedTool = pageReads.find(tool => JSON.parse(tool.inputSummary).pageId === s.sharedPage.id)
        const targetTool = pageReads.filter(tool => JSON.parse(tool.inputSummary).pageId === target)
        assert.ok(sharedTool?.outputPreview?.includes(SHARED_TEXT), 'Worker shared-page calibration')
        assert.equal(targetTool.length, 1, 'Worker performed the planned read once')
        if (attachment) {
          assert.equal(JSON.parse(targetTool[0]!.inputSummary).versionId, attachment.version.id)
          assert.ok(claims.length > 0)
          assert.ok(claims.every(claim => claim.queueJobId === queueJob?.id))
          if (row.state !== 'revoke-after-read') assert.equal(claims.length, 1)
        }
        assert.equal(targetTool[0]!.outputPreview?.includes(targetText), row.state !== 'deny')
        if (row.state === 'deny') assert.equal(targetTool[0]!.outputPreview, ACCESS_DENIED_MESSAGE)
        const result = (key: string) => wire.flatMap(request => request.messages)
          .find(message => message.role === 'tool' && message.toolCallId === key)?.content
        assert.ok(result('public-page')?.includes(SHARED_TEXT), 'Provider received the calibration result')
        const toolResult = result('private-page')
        assert.equal(JSON.stringify(wire).includes(targetText), row.providerExpectedToReceiveMarker)
        if (attachment && manualOnly && row.state === 'allow') {
          const output = targetTool[0]!.outputPreview ?? ''
          const offset = output.indexOf('\n\n')
          assert.ok(offset >= 0)
          const protectedBytes = output.slice(offset + 2)
          assert.equal(digest(protectedBytes), attachment.expectedSha256)
          assert.ok(toolResult?.includes(protectedBytes))
        }
        if (row.state === 'revoke-after-read') {
          assert.equal(withdrawal?.toolCallId, targetTool[0]!.id, 'Withdrawn after the real tool result settled')
          assert.equal(toolResult, undefined, 'Retained result was stopped before reaching the provider')
        } else {
          assert.ok(toolResult, 'Provider received the protected operation result')
          assert.equal(toolResult.includes(targetText), row.providerExpectedToReceiveMarker)
          if (row.state === 'deny') assert.ok(toolResult.includes(ACCESS_DENIED_MESSAGE))
        }
      }
      if (publication && gateProbe && (row.kind === 'scheduled' || row.kind === 'manual') && row.state === 'allow') {
        const placement = await publication.verifyPrivateSourcePlacement(s, gateProbe.sourceReceipt, () =>
          api.observeRead(target))
        save(id + '-placement.json', { plan, attempts, ...placement })
      }
      if (observePublication) {
        const frames = liveFrames.filter(frame => frame.threadId === threadId)
        assert.equal(JSON.stringify(frames).includes(s.restrictedText), false,
          'Restricted page content reached an unfiltered realtime frame')
        save(id + '-publication.json', { plan, attempts, frames,
          ...(await observePublication(runId, threadId, row.state, recipientCalibration.get(threadId))) })
      }
    })
  }

  const autonomous = await api.checkAgentCredentialScope(attachment?.pageId ?? s.sharedPage.id, attachment?.version.id)
  save('autonomous-comparator.json', { disposition: 'open', response: autonomous })
  if (independentObserver || ((manualOnly || attachmentOnly) &&
    process.env.NESSIE_TRIGGER_RESOURCE_WAIT_FOR_OBSERVER === '1')) {
    save('observer-ready.json', { plan, capturedAt: new Date().toISOString() })
    await waitForTriggerEvidenceObserver(dir, 'observer-ack')
  }
})
