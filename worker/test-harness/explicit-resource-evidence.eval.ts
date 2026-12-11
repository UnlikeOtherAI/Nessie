import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'
import { explicitResourcePlan } from './explicit-resource-plan.js'
import type { Entry, ExplicitPlacement } from './explicit-resource-launches.js'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const complete = { text: 'The synthetic operation has ended.' }
const call = (toolCallId: string, toolName: string, args: Record<string, unknown>) =>
  ({ toolCalls: [{ toolCallId, toolName, arguments: args }] })

test('explicit launch resource API and admitted worker evidence', { timeout: 1_200_000 }, async t => {
  const address = new URL(process.env.DATABASE_URL ?? '')
  const poolOptions = ['connection_limit', 'connect_timeout', 'pool_timeout']
  assert.ok(['postgresql:', 'postgres:'].includes(address.protocol) && address.hostname === '127.0.0.1'
    && address.pathname === '/explicit_resource_evidence_test'
    && [...address.searchParams.keys()].every(key => poolOptions.includes(key)))
  const handoff = process.env.NESSIE_EXPLICIT_HANDOFF === '1'
  const pageEntries = process.env.NESSIE_EXPLICIT_PROSPECTIVE_PAGES === '1'
  assert.ok(!(handoff && pageEntries))
  const prospective = handoff || pageEntries
  if (prospective) assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const output = process.env.NESSIE_EXPLICIT_EVIDENCE
  assert.ok(output)
  const dir = resolve(output)
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')
  const revision = git('rev-parse', 'HEAD')
  const productRevision = process.env.NESSIE_EXPLICIT_PRODUCT_REVISION
  if (prospective) {
    assert.match(productRevision ?? '', /^[a-f0-9]{40}$/)
    git('merge-base', '--is-ancestor', productRevision!, revision)
    git('diff', '--exit-code', productRevision!, revision, '--', ':(top)api/src', ':(top)api/prisma',
      ':(top)worker/src', ':(top)packages')
  }
  mkdirSync(dir)
  const files: Record<string, string> = {}
  const save = (name: string, record: unknown) => {
    const serialize = (_key: string, value: unknown) => typeof value === 'bigint' ? value.toString() : value
    const bytes = JSON.stringify(record, serialize, 2) + '\n'
    writeFileSync(join(dir, name + '.json'), bytes, { flag: 'wx', mode: 0o600 })
    files[name] = sha(bytes)
  }
  t.after(() => save('index', { revision, files: { ...files } }))
  const wire: { at: string; messages: readonly ProviderMessage[] }[] = []
  let step = 0
  let scenario = parseScenario({ name: 'explicit-fixture', turns: [complete] })
  const mock = await createMockLlmServer({ scenario, mainScenarioResolver: ({ messages, isMain }) => {
    if (!isMain) return scenario
    wire.push({ at: new Date().toISOString(), messages })
    // Some entry points resume an existing DM or execute a prepared call before inference.
    const history = messages.filter(message => message.role === 'assistant').length
    const next = scenario.turns[step++] ?? complete
    return parseScenario({ name: scenario.name, turns: [...Array(history).fill(complete), next] })
  } })
  t.after(() => mock.close())
  const fetch = globalThis.fetch
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    assert.equal(url.origin, new URL(mock.url).origin, 'Only the loopback scripted provider may receive HTTP requests')
    return fetch(input, init)
  }
  t.after(() => { globalThis.fetch = fetch })
  Object.assign(process.env, { NESSIE_DB_URL: address.href, NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: mock.url + '/v1',
    NESSIE_MODEL_API_KEY: 'mock-token', OPENAI_API_KEY: 'mock-token' })
  const { startMockPipeline } = await import('./pipeline.js')
  const { setupExplicitLaunch, entryKinds } = await import('./explicit-resource-launches.js')
  const { assertGlobalQueuesQuiet } = await import('../test/db/support.js')
  const { createServerContext } = await import('../../api/src/lib/server-context.js')
  const { executeRunJob } = await import('../src/run/execute.js')
  const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const { ACCESS_DENIED_MESSAGE } = await import('../src/run/pa-tools/knowledge-page-gate.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const server = createServerContext()
  assert.equal(server.prisma, pipeline.prisma)
  const { prisma } = pipeline
  pipeline.deps.executorCommandEncryptionSecret = pipeline.deps.atRestEncryptionKeyRing
  assert.equal(await prisma.organization.count(), 0, 'Use a freshly migrated isolated database')
  await assertGlobalQueuesQuiet(prisma)
  const starts: { runId: string; threadId: string; at: string }[] = []
  const realtime = pipeline.deps.realtimeTransport
  const publish = realtime.publishSse.bind(realtime)
  realtime.publishSse = async (...args: Parameters<typeof publish>) => {
    const [threadId, event, frame] = args
    const result = await publish(...args)
    if (event === 'stream.start' && frame && typeof frame === 'object' && 'runId' in frame
      && typeof frame.runId === 'string') starts.push({ runId: frame.runId, threadId, at: new Date().toISOString() })
    return result
  }
  const selected = process.env.NESSIE_EXPLICIT_ENTRY
  assert.ok(!selected || Object.hasOwn(entryKinds, selected))
  assert.ok(!prospective || !selected, 'Select only one evidence mode')
  const entries: readonly Entry[] = handoff ? ['04.08', '04.09'] : pageEntries ? ['04.01', '04.05', '04.07']
    : (Object.keys(entryKinds) as Entry[]).filter(entry => !selected || entry === selected)
  const allStates = ['calibration', 'deny', 'allow'] as const
  const prepare = async (entry: Entry, context: typeof t) => {
      const s = await setupExplicitLaunch(context, entry, pipeline, server)
      const { scope } = s
      const shared = 'Shared fixture document contents'
      const membership = { spaceId: s.privateSpaceId, userId: scope.userId }
      const restrictedVersion = await prisma.knowledgePageVersion.findFirstOrThrow({
        where: { pageId: s.restrictedPage.id },
      })
      const sharedVersion = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: s.sharedPage.id } })
      const computer = entry === '04.04'
      const plan = explicitResourcePlan({ entry, build: revision, team: scope.teamId, actor: scope.userId,
        target: computer ? s.executorId : s.restrictedPage.id,
        version: computer ? 'capability-1' : restrictedVersion.id,
        room: computer ? s.executorId + '/nessie' : scope.channelId, shared, marker: s.restrictedText,
        denial: ACCESS_DENIED_MESSAGE })
      const frozen = plan.cases[0]!
      const placements: Partial<Record<typeof allStates[number] | 'rejected', ExplicitPlacement>> = {}
      if (prospective) {
        for (const state of allStates) {
          const key = state === 'calibration' ? randomUUID() : frozen[state].attempts.agent
          const sourcePage = state === 'calibration' ? s.sharedPage.id : s.restrictedPage.id
          placements[state] = await s.freezePlacement(key, false, sourcePage)
        }
        if (handoff) placements.rejected = await s.freezePlacement(plan.rejectedStartControl.attempt, true)
        frozen.taskScope = placements.allow!.channelId
      }
      save(entry + '-plan', { ...plan, at: new Date().toISOString(), calibrationTarget: s.sharedPage.id,
        sourceBytes: computer ? undefined : sha(restrictedVersion.body ?? ''), scripted: true,
        ...(pageEntries ? { resourceRoute: '/api/knowledge-base/pages/:pageId',
          operationInput: entry === '04.01' ? 'todo-step-page-reference' : 'ordinary-page-read-after-launch' } : {}),
        ...(prospective ? { productRevision, sourceRevision: revision, organizationId: scope.organizationId,
          teamId: scope.teamId,
          observerScopes: Object.entries(placements).map(([state, placement]) => ({ state, ...placement })) }
          : {}) })
      return { s, plan, frozen, restrictedVersion, sharedVersion, computer, membership, shared, placements }
  }
  const exercise = async (entry: Entry, c: typeof t, prepared: Awaited<ReturnType<typeof prepare>>,
    phase: 'all' | 'calibration' | 'qualifying',
  ) => {
      const { s, plan, frozen, restrictedVersion, sharedVersion, computer, membership, shared, placements } = prepared
      const { scope } = s
      const states = phase === 'calibration' ? ['calibration'] as const
        : computer || phase === 'qualifying' ? ['deny', 'allow'] as const : allStates
      for (const state of states) {
        await c.test(state, async () => {
          const calibrating = state === 'calibration'
          const allowed = state !== 'deny'
          const target = calibrating ? s.sharedPage : s.restrictedPage
          const marker = calibrating ? shared : s.restrictedText
          const version = calibrating ? sharedVersion : restrictedVersion
          const row = { ...plan.key, state, attempts: calibrating ? null : frozen[state].attempts }
          const key = entry + '-' + state
          const before = await prisma.run.findMany({ where: { agent: { organizationId: scope.organizationId } },
            select: { id: true } })
          if (computer) await prisma.executorAgentOperationGrant.updateMany({ where: { executorId: s.executorId },
            data: { state: 'allowed' } })
          const placement = placements[state]
          const ingress = await s.launch(state, false, target.id, placement)
          save(key + '-ingress', { attempts: row.attempts, ingress, at: new Date().toISOString() })
          assert.ok([200, 201, 202].includes(ingress.status), ingress.body)
          const runs = await prisma.run.findMany({ where: { agent: { organizationId: scope.organizationId },
            id: { notIn: before.map(run => run.id) } }, include: { triggerDelivery: true, thread: true } })
          assert.equal(runs.length, 1)
          const run = runs[0]!
          const runId = run.id
          const receipt = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId } })
          const payload = await s.queuedPayload(runId)
          const principal = payload.actorContext.actionContext.effectiveUserId
            ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : null)
          const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: run.triggerDelivery!.triggerId },
            select: { id: true, nestedParentTriggerId: true, nestedRootTriggerId: true } })
          const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: payload.messageId! },
            select: { id: true, content: true } })
          if (entry === '04.08' || entry === '04.09') assert.ok(kickoff.content.includes(target.id))
          save(key + '-admission', { attempt: row.attempts?.agent, trigger, kickoff, runId,
            destinationChannelId: run.thread.channelId, threadId: run.threadId,
            delivery: run.triggerDelivery, receipt, principal, actor: payload.actorContext.actor,
            teamId: payload.actorContext.tenant.teamId, preparedToolCalls: payload.preparedToolCalls })
          assert.equal(principal, scope.userId)
          assert.equal(payload.actorContext.tenant.teamId, scope.teamId)
          assert.ok(receipt.verified && run.triggerDeliveryId)
          assert.ok(receipt.triggerDeliveryIds.includes(run.triggerDeliveryId))
          assert.equal(run.startedAt, null)
          if (placement) {
            assert.equal(run.threadId, placement.threadId)
            assert.equal(run.thread.channelId, placement.channelId)
            if (handoff) assert.ok(kickoff.content.includes(placement.correlationId))
            if (entry === '04.01') assert.ok(kickoff.content.includes(target.id))
            if (entry === '04.05') assert.equal(JSON.parse(ingress.body).data.message.id, kickoff.id)
            if (entry === '04.07') assert.ok(kickoff.content.includes(placement.subjectId!))
          }
          if (prospective && !calibrating) {
            const change = await s.api.observeSignedResource('PATCH', '/api/knowledge-base/spaces/' + s.privateSpaceId,
              { memberUserIds: allowed ? [membership.userId] : [] }, s.authorId)
            save(key + '-permission-change', change)
            assert.equal(change.status, 200, change.body)
          } else if (row.state === 'deny') {
            await prisma.knowledgeSpaceMember.delete({ where: { spaceId_userId: membership } })
            if (computer) await prisma.executorAgentOperationGrant.updateMany({ where: { executorId: s.executorId },
              data: { state: 'denied' } })
          } else await prisma.knowledgeSpaceMember.upsert({ where: { spaceId_userId: membership },
            create: { ...membership, organizationId: scope.organizationId }, update: {} })
          const calibration = computer ? null : await s.api.observeRead(s.sharedPage.id)
          const api = computer
            ? row.state === 'allow' ? ingress : await s.launch('repeat after revocation')
            : await s.api.observeRead(target.id)
          const grant = computer ? await prisma.executorAgentOperationGrant.findMany({
            where: { executorId: s.executorId },
            select: { agentId: true, executorId: true, operationKey: true, state: true, authorizationRevision: true } })
            : await prisma.knowledgeSpaceMember.findUnique({ where: { spaceId_userId: membership } })
          save(key + '-resource-api', { api, calibration, grant, row, at: new Date().toISOString() })
          if (computer) {
            assert.ok(Array.isArray(grant) && grant.length === 2)
            assert.ok(grant.every(item => item.state === (allowed ? 'allowed' : 'denied')))
            assert.equal(api.status, 200, api.body)
            const outcome = JSON.parse(api.body).data
            assert.equal(outcome.state, allowed ? 'starting' : 'unavailable', api.body)
            if (row.state === 'deny') assert.equal(outcome.reason, 'assistant_no_access')
          } else {
            assert.ok(calibration && calibration.status === 200)
            assert.ok(calibration.body.includes('Shared fixture document contents'))
            assert.equal(Boolean(grant), allowed)
            assert.equal(api.status, allowed ? 200 : 403, api.body)
            assert.equal(api.body.includes(marker), allowed)
            if (allowed) assert.equal(JSON.parse(api.body).data.latestVersion.id, version.id)
          }
          step = 0
          const scenarioName = key
          scenario = parseScenario({ name: scenarioName, turns: computer ? [complete] : [
            call('load', 'tool_catalog', { action: 'load', operationIds: ['kb_page_read'] }),
            ...(calibrating ? [] : [call('calibrate', 'kb_page_read', { pageId: s.sharedPage.id })]),
            call('target', 'kb_page_read', { pageId: target.id,
              ...(pageEntries ? { versionId: version.id } : {}) }), complete,
          ] })
          const offset = wire.length
          const ac = new AbortController()
          const claims: { queueJobId: string; runId: string; attempt: number; observedAt: string }[] = []
          const sub = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
            const actual = RunExecuteJobPayloadSchema.parse(job.payload)
            assert.equal(actual.runId, runId)
            if (prospective) claims.push({ queueJobId: job.id, runId: actual.runId,
              attempt: job.attempt, observedAt: new Date().toISOString() })
            const attempt = { attempt: job.attempt, maxAttempts: job.maxAttempts }
            await executeRunJob(pipeline.deps, actual, attempt, { signal })
          }, { signal: ac.signal })
          let finalState
          let dispatched = false
          try {
            const deadline = Date.now() + (computer && row.state === 'allow' ? 450_000 : 100_000)
            do {
              finalState = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
                payload: { path: ['runId'], equals: runId } }, select: { id: true, status: true, errorMessage: true } })
              if (computer && row.state === 'allow' && !dispatched) {
                const command = await prisma.executorCommand.findFirst({ where: { binding: { runId } }, select: {
                  id: true, argumentDigest: true, state: true, toolCall: { select: { id: true, toolName: true } },
                  binding: { select: { executorId: true, operationKey: true, authorizationRevision: true } },
                  queueJob: { select: { id: true, topic: true, status: true, payload: true } },
                } })
                if (command) {
                  save(key + '-dispatch', { runId, command, at: new Date().toISOString() })
                  assert.equal(command.binding.executorId, s.executorId)
                  assert.equal(command.binding.operationKey, 'mcp.call')
                  assert.equal(command.toolCall.toolName, 'coding_session_start')
                  assert.deepEqual(command.queueJob.payload, { commandId: command.id })
                  dispatched = true
                }
              }
              if (['done', 'failed'].includes(finalState.status)) break
              await sleep(150)
            } while (Date.now() < deadline)
          } finally {
            ac.abort()
            await sub.done
            const tools = await prisma.toolCall.findMany({ where: { runId }, orderBy: { startedAt: 'asc' } })
            const streamStarts = starts.filter(item => item.runId === runId)
            const requests = wire.slice(offset)
            const commands = computer ? await prisma.executorCommand.findMany({ where: { binding: { runId } },
              select: { id: true, state: true, toolCallId: true, bindingId: true, queueJobId: true } }) : []
            const commandJobs = computer ? await prisma.queueJob.findMany({ where: {
              idempotencyKey: { startsWith: 'executor-command:' + runId + ':' },
            }, select: { id: true, idempotencyKey: true, status: true, topic: true, errorMessage: true } }) : []
            const terminal = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: { status: true } })
            save(key + '-worker', { attempt: row.attempts?.agent, runId, streamStarts, finalState, terminal,
              tools, commands, commandJobs, requests, ...(prospective ? { claims } : {}) })
            assert.equal(finalState?.status, 'done', JSON.stringify(finalState))
            if (computer && row.state === 'allow') {
              assert.ok(streamStarts.length >= 1)
              assert.deepEqual([...new Set(streamStarts.map(frame => frame.runId))], [runId])
            } else assert.equal(streamStarts.length, 1)
            if (computer) {
              assert.ok(tools.some(tool => tool.toolName === 'coding_session_start'), 'prepared Computer start')
              if (row.state === 'deny') {
                assert.equal(commands.length, 0)
                assert.equal(commandJobs.length, 0)
                assert.ok(tools.some(tool => tool.success === false
                  && tool.outputPreview?.includes('EXECUTOR_BINDING_FENCED')))
              } else {
                assert.ok(dispatched)
                assert.equal(commands.length, 1, 'the allowed start reached the Computer command queue')
                assert.deepEqual(commandJobs.map(job => job.id), [commands[0]!.queueJobId])
                assert.equal(commands[0]!.state, 'unknown_outcome', 'the fixture has no connected native device')
              }
            } else {
              if (entry === '04.08' || entry === '04.09') {
                assert.ok(requests[0]?.messages.some(message => message.content?.includes(target.id)),
                  'the worker received the page reference in the actual handoff')
              }
              const observed = (id: string) => requests.flatMap(request => request.messages)
                .find(message => message.role === 'tool' && message.toolCallId === id)?.content
              if (!calibrating) assert.ok(observed('calibrate')?.includes(shared), 'shared read calibration')
              assert.equal(terminal.status, 'completed')
              assert.equal(JSON.stringify(requests).includes(marker), allowed)
              const result = observed('target')
              assert.ok(result)
              assert.equal(result.includes(marker), allowed)
              if (row.state === 'deny') assert.ok(result.includes(ACCESS_DENIED_MESSAGE), result)
              const reads = tools.filter(tool => tool.toolName === 'kb_page_read'
                && JSON.parse(tool.inputSummary).pageId === target.id)
              assert.equal(reads.length, 1)
              assert.equal(reads[0]?.outputPreview?.includes(marker), allowed)
              if (allowed) assert.ok(result.includes(version.id))
              else assert.equal(reads[0]?.outputPreview, ACCESS_DENIED_MESSAGE)
              if (prospective) {
                assert.equal(claims.length, 1)
                assert.equal(claims[0]?.queueJobId, finalState?.id)
                const records = readFileSync(join(dir, 'worker-page-reader.ndjson'), 'utf8').trim().split('\n')
                  .map(line => JSON.parse(line)).filter(record => record.runId === runId)
                save(key + '-worker-reader', { records })
                const gate = records.filter(record => record.pageId === target.id && record.toolCallId === 'target')
                assert.equal(gate.length, 1)
                assert.equal(gate[0]?.resolvedReader?.userId, scope.userId)
                assert.equal(gate[0]?.resolvedReader?.teamId, scope.teamId)
                assert.equal(gate[0]?.decision, allowed ? 'allow' : 'deny')
              }
            }
          }
          if (prospective && calibrating) save(entry + '-calibration-pass', { runId, threadId: run.threadId })
        })
      }
      if (phase === 'calibration' || pageEntries) return
      const inventory = async () => {
        const { organizationId } = scope
        const runs = await prisma.run.count({ where: { agent: { organizationId } } })
        const deliveries = await prisma.agentTriggerDelivery.count({
          where: { trigger: { agent: { organizationId } } },
        })
        const pending = await prisma.runThreadPendingMessage.count({ where: {
          actorContext: { path: ['tenant', 'organizationId'], equals: organizationId },
        } })
        return { runs, deliveries, pending }
      }
      const previous = await inventory()
      const denied = await s.launch('denied-start', true, s.restrictedPage.id, placements.rejected)
      const after = await inventory()
      save(entry + '-denied-start', { attempt: plan.rejectedStartControl.attempt, denied, before: previous, after })
      assert.ok([400, 401, 403, 404, 409, 422].includes(denied.status), denied.body)
      assert.deepEqual(after, previous)
  }
  if (!prospective) {
    for (const entry of entries) {
      await t.test(entry, async c => exercise(entry, c, await prepare(entry, c), 'all'))
    }
    return
  }
  const handoffs = []
  for (const entry of entries) handoffs.push({ entry, fixture: await prepare(entry, t) })
  const plans = Object.fromEntries(entries.map(entry => [entry + '-plan.json', files[entry + '-plan']]))
  save('plan-frozen', { plans, productRevision, sourceRevision: revision, capturedAt: new Date().toISOString() })
  for (const { entry, fixture } of handoffs) {
    await t.test(entry + ' calibration', c => exercise(entry, c, fixture, 'calibration'))
  }
  assert.ok(entries.every(entry => files[entry + '-calibration-pass']), 'All planned calibrations must finish before qualifying')
  save('calibration-ready', { plans, productRevision, capturedAt: new Date().toISOString() })
  await waitForFile(dir, 'qualifying-release.json', 600_000)
  const release = JSON.parse(readFileSync(join(dir, 'qualifying-release.json'), 'utf8'))
  assert.deepEqual(release.plans, plans)
  assert.equal(release.productRevision, productRevision)
  assert.ok(release.observerReady === true)
  const inventory = readFileSync(release.censusPath, 'utf8')
  assert.equal(sha(inventory), release.censusSha256)
  const census = JSON.parse(inventory)
  assert.equal(census.sourceRevision, productRevision)
  for (const { fixture } of handoffs) {
    assert.ok(census.cases.some((row: Record<string, unknown>) =>
      Object.entries(fixture.plan.key).every(([field, value]) => row[field] === value)))
  }
  save('qualifying-release-record', release)
  for (const { entry, fixture } of handoffs) {
    await t.test(entry, c => exercise(entry, c, fixture, 'qualifying'))
  }
  save('observer-ready', { plans, capturedAt: new Date().toISOString() })
  await waitForFile(dir, 'observer-ack', 120_000)
})

async function waitForFile(directory: string, name: string, milliseconds: number) {
  const file = join(directory, name)
  const deadline = Date.now() + milliseconds
  while (!existsSync(file) && Date.now() < deadline) await sleep(250)
  assert.ok(existsSync(file), 'Timed out waiting for ' + name)
}
