import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { channel as diagnosticChannel } from 'node:diagnostics_channel'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'
import type { DecisionModelClient, ProviderMessage } from '@nessie/runtime'

const historicalProduct = '87a889cdaad8b63c84581e80f3c5d493c47640d0'
const configuredSourceKey = {
  entry: '02.02', transport: 'worker-run', principalMode: 'saved-policy-authorizer',
  operation: 'read-configured-source-as-live-authorizer', stage: 'read', audience: 'configured-destination',
} satisfies Case
const databaseName = 'nessie_channel_policy_evidence_test'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience'] as const
type Case = Record<typeof axes[number], string>
type FrozenPolicy = {
  product: string; fixtureRevision: string
  groups: { policy: { identity: { teamId: string; insiderId: string; outsiderId: string }
    drivers: { sourceRoom: string; taskScope: string; marker: string; target: string
      attempts: { api: string; agent: string }; grantRevision: string }[] } }
}
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const checkDatabase = (value: string | undefined) => {
  const url = new URL(value ?? '')
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol)
    && ['127.0.0.1', '[::1]'].includes(url.hostname)
    && (url.pathname === `/${databaseName}` || (process.env.NESSIE_CHANNEL_POLICY_RETRY_PROBE === '1'
      && url.pathname === '/nessie_channel_policy_retry_test'))
    && !url.searchParams.has('host') && !url.searchParams.has('hostaddr'))
  return url
}

test('signed channel history and actual policy worker effects', { timeout: 600_000 }, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const writer = checkDatabase(process.env.DATABASE_URL)
  const reader = checkDatabase(process.env.ADMISSION_OBSERVER_DATABASE_URL)
  assert.equal(reader.host, writer.host)
  assert.equal(reader.pathname, writer.pathname)
  assert.notEqual(reader.username, writer.username)
  const evidence = process.env.NESSIE_CHANNEL_POLICY_EVIDENCE
  assert.ok(evidence, 'Set NESSIE_CHANNEL_POLICY_EVIDENCE to a new directory')
  const dir = resolve(evidence)
  mkdirSync(dir)
  const joint: FrozenPolicy | null = process.env.NESSIE_SOURCE_ITEM_PLAN
    ? JSON.parse(readFileSync(process.env.NESSIE_SOURCE_ITEM_PLAN, 'utf8')) : null
  const head = joint?.fixtureRevision ?? git('rev-parse', 'HEAD')
  const sourceComparison = process.env.NESSIE_CHANNEL_POLICY_SOURCE_COMPARISON === '1'
  const product = joint?.product ?? (sourceComparison ? head : historicalProduct)
  if (joint) {
    assert.equal(product, process.env.NESSIE_POLICY_PRODUCT_REVISION ?? '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4')
    assert.equal(sourceComparison, true)
  }
  const overlay = joint ? '' : git('diff', '--name-only', product, 'HEAD')
  assert.ok(!overlay || overlay.split('\n').every(file => [
    'api/test/fixtures/channel-policy-signed-api.ts',
    'worker/test-harness/channel-policy-route-evidence.eval.ts',
    'docs/testing/agent-permissions/channel-policy-coverage.md',
  ].includes(file)), overlay)
  if (!joint) assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')
  const hashes: { file: string; sha256: string }[] = []
  const save = (file: string, data: unknown) => {
    const bytes = JSON.stringify({ product, head, data },
      (_, value: unknown) => typeof value === 'bigint' ? value.toString() : value, 2) + '\n'
    writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 })
    hashes.push({ file, sha256: hash(bytes) })
    return hashes.at(-1)!
  }
  // Register last so the index is written after the individual raw captures.
  t.after(() => t.diagnostic(JSON.stringify(save('index.json', { hashes }))))

  const refusal = diagnosticChannel('nessie.test.loopback.refused')
  const refusals: unknown[] = []
  const observeRefusal = (item: unknown) => refusals.push(item)
  refusal.subscribe(observeRefusal)
  t.after(() => refusal.unsubscribe(observeRefusal))
  // The canary is refused before DNS or an external socket can be opened.
  await assert.rejects(fetch('http://policy-transport.invalid'), { code: 'ERR_NESSIE_TEST_NON_LOOPBACK' })
  assert.equal(refusals.length, 1)
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const reply = 'The meeting decision has been recorded.'
  const modelWire: { at: string; messages: readonly ProviderMessage[] }[] = []
  // The mock indexes turns by assistant messages already present, including
  // the two seeded history entries (one may appear as a redaction).
  const scenario = parseScenario({ name: 'channel-policy-signed', turns: Array(3).fill({ text: reply }) })
  const sink = await createMockLlmServer({
    scenario, mainScenarioResolver: ({ messages, isMain }) => {
      if (isMain) modelWire.push({ at: new Date().toISOString(), messages })
      return scenario
    },
  })
  t.after(() => sink.close())
  const baseUrl = sink.url + '/v1'
  assert.equal(new URL(baseUrl).hostname, '127.0.0.1')
  const storage = join(dir, 'storage')
  mkdirSync(storage)
  Object.assign(process.env, {
    NESSIE_DB_URL: writer.href, NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_SERVICE_ID: 'openai',
    NESSIE_MODEL_NAME: 'gpt-5-mini', NESSIE_MODEL_API_KEY: 'fixture', NESSIE_MODEL_BACKENDS: '',
    NESSIE_MODEL_BASE_URL: baseUrl, OPENAI_API_KEY: 'fixture', NESSIE_EMBEDDING_PROVIDER: 'openai',
    NESSIE_EMBEDDING_BASE_URL: baseUrl, NESSIE_EMBEDDING_API_KEY: 'fixture',
    NESSIE_STORAGE_PROVIDER: 'filesystem', NESSIE_STORAGE_LOCAL_PATH: storage,
  })
  const { loadConfig } = await import('@nessie/config')
  const config = loadConfig()
  assert.equal(config.model.baseUrl, baseUrl)
  assert.equal(config.embedding.baseUrl, baseUrl)
  assert.deepEqual(config.model.backends, [])
  const { PrismaClient } = await import('@prisma/client')
  const { startMockPipeline } = await import('./pipeline.js')
  const { seed } = await import('../../api/test/disclosure-read-fixtures.js')
  const { channelPolicySignedApi } = await import('../../api/test/fixtures/channel-policy-signed-api.js')
  const { ChannelDecisionSnapshotSchema, DEFAULT_CHANNEL_DECISION_POLICY,
    OrchestrateDecideJobPayloadSchema, RunExecuteJobPayloadSchema } =
    await import('@nessie/schemas')
  const { executeOrchestrateDecideJob } = await import('../src/run/orchestrate.js')
  const { executeRunJob } = await import('../src/run/execute.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const db = pipeline.prisma
  const observer = new PrismaClient({ datasourceUrl: reader.href })
  t.after(() => observer.$disconnect())
  const [observerIdentity] = await observer.$queryRaw<{ username: string; readOnly: string }[]>`
    SELECT current_user AS username, current_setting('transaction_read_only') AS "readOnly"
  `
  assert.deepEqual(observerIdentity, { username: reader.username, readOnly: 'on' })
  assert.equal(await db.organization.count(), 0, 'Use a fresh isolated database')
  const group = joint?.groups.policy
  const team = await seed(db, randomUUID(), group?.identity)
  // Match an ordinary, owned team agent so the worker can provision and read
  // its canonical instruction files through the real attachment service.
  await db.agent.update({ where: { id: team.agentId }, data: {
    agentKind: 'shared', ownerUserId: team.insiderId, visibility: 'team',
  } })
  const api = await channelPolicySignedApi(t, team)
  const limited = await db.channel.create({ data: {
    organizationId: team.organizationId, teamId: team.teamId, projectId: team.projectId,
    label: 'Policy fixture source', slug: 'policy-fixture-source', visibility: 'private',
    members: { create: { userId: team.insiderId } },
  } })
  const configuredVariants = ['configured-allow', 'configured-revoked'] as const
  const retryProbe = process.env.NESSIE_CHANNEL_POLICY_RETRY_PROBE === '1'
  if (retryProbe) assert.ok(joint)
  const variants = retryProbe ? ['configured-calibration'] : joint ? ['configured-calibration', ...configuredVariants]
    : sourceComparison ? configuredVariants : [...configuredVariants, 'reaction', 'silence'] as const
  const fixtures = []
  for (const variant of variants) {
    const planned = group?.drivers[fixtures.length]
    const room = await db.channel.create({ data: {
      id: planned?.sourceRoom,
      organizationId: team.organizationId, teamId: team.teamId, projectId: team.projectId,
      label: variant, slug: variant, visibility: 'private',
      members: { createMany: { data: [{ userId: team.insiderId }, { userId: team.outsiderId }] } },
      agentBindings: { create: { agentId: team.agentId } },
    } })
    const thread = await db.thread.create({ data: { id: planned?.taskScope, channelId: room.id } })
    const allowed = planned?.marker ?? (sourceComparison ? 'Configured source fixture ' + randomUUID() : `POLICY_ALLOWED_${randomUUID()}`)
    const forbidden = `POLICY_FORBIDDEN_${randomUUID()}`
    const visible = await db.message.create({ data: {
      id: planned?.target, threadId: thread.id, role: 'assistant', agentId: team.agentId, content: allowed,
    } })
    const withheld = await db.message.create({ data: {
      threadId: thread.id, role: 'assistant', agentId: team.agentId, content: forbidden,
      basisScopes: { create: { organizationId: team.organizationId, scopeType: 'channel', scopeId: limited.id } },
    } })
    fixtures.push({ variant, channelId: room.id, threadId: thread.id, visibleId: visible.id, withheldId: withheld.id,
      allowed, forbidden, apiAttempt: planned?.attempts.api ?? randomUUID(),
      agentAttempt: planned?.attempts.agent ?? randomUUID(), revision: planned?.grantRevision ?? randomUUID(),
      revokedGrantRevision: variant === 'configured-revoked' ? randomUUID() : null })
  }
  const census = JSON.parse(readFileSync('docs/testing/agent-permissions/inventory.json', 'utf8')) as { cases: Case[] }
  const keys = sourceComparison ? [configuredSourceKey] : census.cases.filter(row => row.entry.startsWith('02.'))
    .map(row => Object.fromEntries(axes.map(axis => [axis, row[axis]])))
  assert.equal(keys.length, sourceComparison ? 1 : 21)
  const frozen = save('plan.json', { keys, team: team.teamId, manager: team.insiderId, speaker: team.outsiderId,
    principalByPhase: { signedRead: 'speaker', policyConfiguration: 'manager', policyClassification: 'speaker',
      configuredWork: 'manager', automatedReactionAuthor: team.agentId },
    cases: fixtures.map(({ allowed, forbidden, ...row }) => ({ ...row, protectedResourceSha256: hash(forbidden),
      permittedResourceSha256: hash(allowed), expectedReplySha256: hash(reply),
      expectedStarts: Number(['configured-allow', 'configured-calibration'].includes(row.variant)),
      ...(sourceComparison ? { exactSourceRead: { target: row.visibleId,
        status: row.variant === 'configured-revoked' ? 404 : 200,
        providerReceivesBody: row.variant !== 'configured-revoked' } } : {}),
      speakerHistorySignal: { status: 200, withheld: 'restricted:true', withheldContent: '' },
      revokedManagerSignal: row.variant === 'configured-revoked' ? { status: 404, code: 'THREAD_NOT_FOUND' } : null,
    })) })

  const classifier: { at: string; input: Parameters<DecisionModelClient['evaluate']>[0] }[] = []
  const starts: { id: string; threadId: string; at: string; frame: unknown }[] = []
  const frames: unknown[] = []
  const startedHandlers: string[] = []
  const realtime = pipeline.deps.realtimeTransport
  const publish = realtime.publishSse.bind(realtime)
  realtime.publishSse = async (threadId, event, frame) => {
    const result = await publish(threadId, event, frame)
    frames.push({ threadId, event, frame })
    if (event === 'stream.start' && frame && typeof frame === 'object' && 'runId' in frame
      && typeof frame.runId === 'string') starts.push({ id: frame.runId, threadId, at: new Date().toISOString(), frame })
    return result
  }
  const settle = async (id: string) => {
    const deadline = Date.now() + 45_000
    do {
      const job = await observer.queueJob.findUniqueOrThrow({ where: { id } })
      if (job.status === 'done' || job.status === 'failed') return job
      await sleep(100)
    } while (Date.now() < deadline)
    throw new Error(`Queue job did not settle: ${id}`)
  }
  for (const row of fixtures) {
    await t.test(row.variant, async () => {
      const { variant, channelId, threadId, allowed, forbidden } = row
      const configured = variant.startsWith('configured')
      const revoked = variant === 'configured-revoked'
      const route = `/api/v1/messaging/threads/${threadId}/messages`
      const exactSourceRoute = `${route}/${row.visibleId}`
      const base = { frozen, ...row }
      const policy = await api('manager', 'PATCH', `/api/v1/messaging/channels/${channelId}`, {
        decisionPolicy: {
          ...DEFAULT_CHANNEL_DECISION_POLICY, enabled: true,
          questions: [{ id: 'record', instructions: 'Should a record be made?', options: [
            { id: 'skip', description: 'Leave it alone' },
            { id: 'file', description: 'Record the decision', followUp: { agentId: team.agentId, instructions: 'Record it.' } },
          ] }],
        },
      })
      assert.equal(policy.status, 200, policy.body)
      const speakerHistory = await api('speaker', 'GET', route)
      const managerHistory = await api('manager', 'GET', route)
      assert.equal(speakerHistory.status, 200)
      assert.equal(managerHistory.status, 200)
      const speakerRows = JSON.parse(speakerHistory.body).data as {
        id: string; content: string; restricted?: boolean
      }[]
      assert.equal(speakerRows.find(item => item.id === row.visibleId)?.content, allowed)
      const denied = speakerRows.find(item => item.id === row.withheldId)
      assert.equal(denied?.restricted, true)
      assert.equal(denied?.content, '')
      assert.equal(speakerHistory.body.includes(forbidden), false)
      assert.ok(managerHistory.body.includes(forbidden), 'Same withheld bytes reachable by a separately signed member')
      const post = await api('speaker', 'POST', route, { content: `Jo, sme domluvený. ${joint ? row.agentAttempt : row.apiAttempt}` })
      save(`${variant}-http.json`, { base, policy, speakerHistory, managerHistory, post })
      assert.equal(post.status, 201, post.body)
      const messageId = JSON.parse(post.body).data.message.id as string
      const ingress = await observer.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `orchestrate:${messageId}` } })
      const fromClassifier = classifier.length
      const fromModel = modelWire.length
      const fromHandlers = startedHandlers.length
      const decide = new AbortController()
      const decisionClient: DecisionModelClient = { evaluate: async input => {
        classifier.push({ at: new Date().toISOString(), input })
        const picks: Record<string, string> = {
          engagement: variant === 'reaction' ? 'acknowledge' : 'no_action',
          agent: team.agentId, reaction: 'r0', custom_record: configured ? 'file' : 'skip',
        }
        return Object.fromEntries(Object.entries(input.questions).map(([key, question]) => {
          const choice = picks[key] ?? Object.keys(question.criteria)[0]!
          return [key, { type: 'choice', choice, probabilities: Object.fromEntries(
            Object.keys(question.criteria).map(option => [option, Number(option === choice)]),
          ) }]
        }))
      } }
      const deciding = pipeline.queueProvider.subscribe('orchestrate.decide', async job => {
        assert.equal(job.id, ingress.id)
        const payload = OrchestrateDecideJobPayloadSchema.parse(job.payload)
        assert.equal(payload.actorContext.actionContext.requestId, post.requestId)
        await executeOrchestrateDecideJob({ ...pipeline.deps, decisionClient }, payload)
      }, { signal: decide.signal })
      let settledIngress
      try { settledIngress = await settle(ingress.id) } finally { decide.abort(); await deciding.done }
      const decisions = classifier.slice(fromClassifier)
      const persisted = await observer.message.findUniqueOrThrow({
        where: { id: messageId }, select: { channelDecision: true },
      })
      save(`${variant}-decision.json`, { base, settledIngress, decisions, snapshot: persisted.channelDecision })
      assert.equal(settledIngress.status, 'done', settledIngress.errorMessage ?? '')
      const chosen = ChannelDecisionSnapshotSchema.parse(persisted.channelDecision)
      assert.equal(chosen.choices?.find(choice => choice.questionId === 'engagement')?.choice,
        variant === 'reaction' ? 'acknowledge' : 'no_action')
      assert.equal(chosen.choices?.find(choice => choice.questionId === 'custom_record')?.choice,
        configured ? 'file' : 'skip')
      assert.equal(decisions.length, 1)
      assert.equal(decisions[0]!.input.usage.actorId, team.outsiderId)
      assert.ok(JSON.stringify(decisions).includes(allowed))
      assert.equal(JSON.stringify(decisions).includes(forbidden), false)

      const admitted = await observer.run.findMany({ where: { threadId },
        include: { triggerDelivery: { include: { trigger: true } } } })
      const proof = await observer.independentRunAdmissionReceipt.findMany({ where: { run: { threadId } } })
      save(`${variant}-admission.json`, { base, observerIdentity, admitted, proof })
      assert.equal(admitted.length, Number(configured))
      const run = admitted[0]
      if (run?.triggerDelivery) {
        assert.equal(run.triggerDelivery.source, 'channel_policy')
        assert.equal(run.triggerDelivery.launchRevision, run.triggerDelivery.trigger.launchRevision)
        assert.ok(proof.some(record => record.verified && record.triggerDeliveryIds.includes(run.triggerDelivery!.id)))
      }
      if (revoked) {
        const withdrawal = await api('manager', 'DELETE', `/api/v1/messaging/channels/${channelId}/members/${team.insiderId}`)
        save(`${variant}-withdrawal.json`, withdrawal)
        assert.equal(withdrawal.status, 204, withdrawal.body)
        const after = await api('manager', 'GET', route)
        save(`${variant}-after-revoke-http.json`, { base, grantRevision: row.revokedGrantRevision,
          before: managerHistory, after })
        assert.equal(after.status, 404, after.body)
        assert.equal(JSON.parse(after.body).error.code, 'THREAD_NOT_FOUND')
        assert.ok(!after.body.includes(allowed) && !after.body.includes(forbidden))
      }
      const sourceApi = sourceComparison ? await api('manager', 'GET', exactSourceRoute, undefined, row.apiAttempt) : null
      if (sourceApi) {
        assert.equal(sourceApi.status, revoked ? 404 : 200, sourceApi.body)
        assert.equal(sourceApi.principal, team.insiderId)
        assert.equal(sourceApi.teamId, team.teamId)
        if (revoked) {
          assert.equal(JSON.parse(sourceApi.body).error.code, 'THREAD_NOT_FOUND')
          assert.ok(!sourceApi.body.includes(allowed))
          const control = await api('speaker', 'GET', exactSourceRoute)
          assert.equal(control.status, 200, control.body)
          assert.equal(JSON.parse(control.body).data.message.content, allowed)
          save(`${variant}-source-control.json`, { key: configuredSourceKey, target: row.visibleId, control })
        } else {
          const message = JSON.parse(sourceApi.body).data.message
          assert.deepEqual([message.id, message.content], [row.visibleId, allowed])
        }
      }
      const runJobs = await observer.queueJob.findMany({ where: {
        topic: 'run.execute', payload: { path: ['threadId'], equals: threadId },
      } })
      assert.equal(runJobs.length, Number(configured))
      const drain = new AbortController()
      let prepares = 0
      const admission = pipeline.deps.humanAuthorityAdmission
      const { QueueRetryAfterError } = await import('@nessie/runtime')
      const deps = retryProbe && admission ? { ...pipeline.deps, humanAuthorityAdmission: {
        ...admission,
        prepare: async (...args: Parameters<typeof admission.prepare>) => {
          // Refresh after initial queue admission, before the run acquires its executor claim.
          if (++prepares === 2) {
            const pending = await observer.run.findUniqueOrThrow({ where: { id: run!.id } })
            assert.deepEqual([pending.status, pending.executorToken, pending.startedAt], ['pending', null, null])
            save('preclaim-retry.json', { run: pending.id, occurrence: pending.triggerDeliveryId,
              job: runJobs[0]!.id, principal: args[0].userId, team: args[0].teamId })
            throw new QueueRetryAfterError('Synthetic authority service delay', 100)
          }
          return admission.prepare(...args)
        },
      } } : pipeline.deps
      const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
        const payload = RunExecuteJobPayloadSchema.parse(job.payload)
        assert.equal(payload.actorContext.actor.actorId, team.insiderId)
        assert.equal(payload.actorContext.actionContext.effectiveUserId, team.insiderId)
        assert.equal(payload.actorContext.actionContext.purpose, 'channel.policy')
        assert.equal(payload.threadId, threadId)
        startedHandlers.push(payload.runId)
        await executeRunJob(deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal })
      }, { signal: drain.signal })
      let settledRun
      try {
        if (runJobs[0]) settledRun = await settle(runJobs[0].id)
        else await sleep(850)
      } finally { drain.abort(); await subscription.done }
      const committed = await observer.message.findMany({ where: { threadId, role: 'assistant', id: {
        notIn: [row.visibleId, row.withheldId],
      } } })
      const reaction = await observer.messageReaction.findMany({ where: { messageId } })
      const finalRun = run ? await observer.run.findUniqueOrThrow({ where: { id: run.id } }) : null
      const wire = modelWire.slice(fromModel)
      const physical = starts.filter(item => item.threadId === threadId)
      const settledHandlers = startedHandlers.slice(fromHandlers)
      const history = await api('speaker', 'GET', route + `?rootMessageId=${messageId}`)
      const reactionHistory = variant === 'reaction' ? await api('speaker', 'GET', route) : null
      const threadFrames = frames.filter(item => (item as { threadId: string }).threadId === threadId)
      save(`${variant}-worker.json`, { base, wire, physical, settledHandlers, settledRun, finalRun, frames: threadFrames })
      save(`${variant}-effect.json`, { base, committed, reaction, history, reactionHistory })
      assert.equal(history.status, 200, history.body)
      assert.equal(physical.length, Number(configured && !revoked))
      assert.deepEqual(settledHandlers, run ? Array(retryProbe ? 2 : 1).fill(run.id) : [])
      assert.equal(wire.length > 0, configured && !revoked)
      const visibleEffects = { wire, committed, history, reactionHistory, threadFrames }
      assert.equal(JSON.stringify(visibleEffects).includes(forbidden), false)
      // The source comparison measures classifier reactions separately from the worker's pickup marker.
      const { WORKING_EMOJI } = await import('../src/run/execute/working-marker.js')
      const policyReactions = sourceComparison ? reaction.filter(r => r.emoji !== WORKING_EMOJI) : reaction
      assert.equal(policyReactions.length, Number(variant === 'reaction'))
      if (variant === 'reaction') {
        assert.equal(reaction[0]?.emoji, DEFAULT_CHANNEL_DECISION_POLICY.reactions[0]?.emoji)
        assert.equal(reactionHistory?.status, 200)
        const reacted = JSON.parse(reactionHistory!.body).data.find((x: { id: string }) => x.id === messageId)
        assert.ok(JSON.stringify(reacted?.reactions).includes(reaction[0]!.emoji))
      }
      if (configured) {
        assert.ok(run?.triggerDelivery && finalRun)
        assert.equal(settledRun?.status, 'done', settledRun?.errorMessage ?? '')
        assert.equal(finalRun.status, revoked ? 'cancelled' : 'completed')
        assert.equal(finalRun.startedAt !== null, !revoked)
        assert.equal(committed.length, Number(!revoked))
        if (!revoked) {
          assert.ok(JSON.stringify(wire).includes(allowed))
          assert.equal(committed[0]?.content, reply)
          assert.ok(history.body.includes(reply))
        }
      } else {
        assert.equal(committed.length, 0)
        assert.equal(await observer.run.count({ where: { threadId } }), 0)
      }
      if (sourceApi) {
        const payload = RunExecuteJobPayloadSchema.parse(runJobs[0]!.payload)
        assert.equal(payload.actorContext.actor.actorType, 'user')
        assert.equal(payload.actorContext.actor.actorId, sourceApi.principal)
        assert.equal(payload.actorContext.tenant.teamId, sourceApi.teamId)
        assert.equal(JSON.stringify(wire).includes(allowed), !revoked)
        const capture = save(`${variant}-source-comparison.json`, {
          key: configuredSourceKey, arm: revoked ? 'deny' : 'allow', target: row.visibleId, trial: row.apiAttempt,
          sourceHash: hash(allowed), api: sourceApi,
          worker: { principal: payload.actorContext.actor.actorId, teamId: payload.actorContext.tenant.teamId,
            runId: payload.runId, triggerDeliveryId: run?.triggerDelivery?.id, wire, physical, finalRun },
        })
        if (variant === 'configured-calibration' && process.env.NESSIE_POLICY_CALIBRATION_GATE === '1') {
          await waitForTriggerEvidenceObserver(dir, 'calibration.ack', capture.sha256)
        }
      }
      assert.equal(refusals.length, 1, 'Only the pre-dispatch blocked canary was attempted')
    })
  }
  save('loopback.json', { refusals })
})
