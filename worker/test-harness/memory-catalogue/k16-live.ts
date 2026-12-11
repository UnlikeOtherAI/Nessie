import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import { hashJsonValue } from '@deep/agent'
import { PrismaClient } from '@prisma/client'
import { computeFingerprint, forgetMessageThoughts, linkThoughts } from '@nessie/memory'
import { buildChannelMessagePath, personalAssistantHomeKey, sharedAgentDmKey } from '@nessie/schemas'

import { createRequestHelpers } from '../../../api/src/lib/request-helpers.js'
import { checkPolicy } from '../../../api/src/services/policy.js'
import { findThreadForUser } from '../../../api/src/services/message-read-state.js'
import { triggerOperationScope, triggerOperationWhere } from '../../../api/src/services/trigger-operation-scope.js'
import { withoutManualStarts } from '../../../api/src/services/manual-start-visibility.js'
import { askerPayload, withSeed } from '../../test/db/memory-gating-fixture.js'
import { assertGlobalQueuesQuiet } from '../../test/db/support.js'
import { K16_BANK, ORIGINAL, RECAP, SOURCE_TITLE, TASK, scoreK16, type K16Observation } from './k16-bank.js'
import { compareK16Knowledge, seedK16KnowledgeControl, snapshotK16Knowledge } from './k16-effects.js'
import { K16_TRANSFER, scoreK16Transfer } from './k16-transfer-bank.js'
import { K16_MEMORY_ONLY, scoreK16MemoryOnly } from './k16-memory-only-bank.js'
import { seedK16MemoryOnly } from './k16-memory-only-seed.js'

const memoryOnly = process.env.K16_MEMORY_ONLY_BANK === '1'
const transfer = process.env.K16_TRANSFER_BANK === '1'
assert.ok(!(memoryOnly && transfer), 'Choose a single K16 bank')
const bank = memoryOnly ? K16_MEMORY_ONLY.arms : transfer ? K16_TRANSFER.arms : K16_BANK
const originalText = memoryOnly ? K16_MEMORY_ONLY.original : transfer ? K16_TRANSFER.original : ORIGINAL
const recapText = memoryOnly ? K16_MEMORY_ONLY.summarySource : transfer ? K16_TRANSFER.recap : RECAP
const sourceTitle = memoryOnly ? K16_MEMORY_ONLY.topic : transfer ? K16_TRANSFER.label : SOURCE_TITLE
const task = memoryOnly ? K16_MEMORY_ONLY.task : transfer ? K16_TRANSFER.task : TASK
const triggerName = transfer || memoryOnly ? 'Review ' + sourceTitle + ' evidence' : 'Review the Alder renewal evidence'
const idleCheck = process.env.K16_IDLE_CHECK === '1'
const offline = process.env.K16_PREFLIGHT === '1'
const CHAT = 'http://127.0.0.1:18080/v1/chat/completions'
const base = new URL(process.env.DATABASE_URL ?? 'http://invalid')
assert.equal(base.hostname, '127.0.0.1')
assert.equal(base.port, '15462')
if (offline) assert.match(base.pathname, /^\/memory_baseline_[a-z0-9_]+$/)
else if (process.env.K16_SELECTED_FIXTURE) {
  assert.match(process.env.K16_SELECTED_FIXTURE, /^memory_baseline_k16_[a-z0-9_]+$/)
  assert.equal(base.pathname, '/' + process.env.K16_SELECTED_FIXTURE)
  assert.equal(base.search, '')
} else assert.equal(base.pathname, '/weekly_projection_test')
assert.ok(process.env.NESSIE_DB_URL === process.env.DATABASE_URL, 'Both database profiles must identify the same fixture')
assert.equal(process.env.NESSIE_MODEL_BASE_URL, CHAT.replace('/chat/completions', ''))
assert.ok(process.env.NESSIE_MODEL_NAME && process.env.K16_LIVE_RECEIPTS && (idleCheck || offline || process.env.K16_MAXIS_LEASE === 'held'),
  'Use the coordinator’s shared Maxis slot launcher and its pinned model')
if (idleCheck) {
  const db = new PrismaClient()
  try {
    await assertGlobalQueuesQuiet(db)
    assert.equal(await db.run.count({ where: { status: { in: ['pending', 'running'] } } }), 0, 'Shared runs are active')
  } finally { await db.$disconnect() }
  process.exit(0)
}
const dest = resolve(process.env.K16_LIVE_RECEIPTS)
mkdirSync(dest, { recursive: true })

const wirePath = resolve(dest, 'provider.jsonl')
const observationsFile = resolve(dest, offline ? 'preflight.jsonl' : 'observations.jsonl')
assert.ok(!existsSync(observationsFile), 'Use a new receipt directory')
const readWire = (): Array<K16Observation['wire'][number] & { kind?: string; refused?: string }> =>
  existsSync(wirePath) ? readFileSync(wirePath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
let passes = 0
let characterized = 0
for (const arm of bank) {
    const cleanup: Array<() => Promise<void>> = []
    const cursor = readWire().length
    try {
      await withSeed({ after: action => { cleanup.push(action) } }, async (prisma, _pool, s) => {
        await assertGlobalQueuesQuiet(prisma)
        const agentId = memoryOnly ? s.paAgentId : s.agentId
        await prisma.agent.update({ where: { id: agentId }, data: { effort: 'low' } })
        const { actorContext } = await askerPayload(prisma, s, s.devId)
        const channel = memoryOnly ? await prisma.channel.update({ where: { id: s.devPaDmId }, data: {
          dmKey: personalAssistantHomeKey({ organizationId: s.organizationId, teamId: s.teamId, userId: s.devId }),
        } }) : await prisma.channel.create({ data: {
          organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId, type: 'dm',
          visibility: 'private', label: 'Alder renewal evidence review', slug: randomUUID(),
          dmKey: sharedAgentDmKey({ agentId: s.agentId, organizationId: s.organizationId, teamId: s.teamId, userId: s.devId }),
          members: { create: { userId: s.devId } },
        } })
        if (!memoryOnly) await prisma.agentBinding.create({ data: { agentId, channelId: channel.id } })
        const taskThread = await prisma.thread.create({ data: { channelId: channel.id, title: transfer || memoryOnly ? 'Evidence review' : 'Renewal evidence review' } })
        const noLocator = arm.id === 'transfer-no-locator'
        const roomTitle = noLocator ? 'Fixture room without the requested discussion' : sourceTitle
        await prisma.channel.update({ where: { id: s.financeRoomId }, data: { label: roomTitle } })
        const sourceThread = await prisma.thread.create({ data: { channelId: s.financeRoomId, title: roomTitle } })
        const grant = async () => {
          await prisma.projectMember.create({ data: { projectId: s.financeProjectId, userId: s.devId } })
          await prisma.channelMember.create({ data: { channelId: s.financeRoomId, userId: s.devId } })
        }
        const canReadSource = async () => Boolean(await findThreadForUser(prisma, sourceThread.id, s.devId,
          s.organizationId, s.teamId, actorContext.actionContext.uoaIdentity, actorContext.actionContext.uoaTeamRoles, actorContext))
        if (!noLocator) await grant()
        assert.equal(await canReadSource(), !noLocator)
        const source = arm.source === 'absent' ? null : await prisma.message.create({ data: {
          threadId: sourceThread.id, role: 'user', userId: memoryOnly ? s.devId : s.cfoId, content: originalText,
          createdAt: new Date('2025-02-05T14:00:00Z'),
        } })
        const exactSourcePath = source ? buildChannelMessagePath({
          channelId: s.financeRoomId, threadId: sourceThread.id, messageId: source.id,
        }) : null
        const locatorPath = !('locator' in arm) || arm.locator === 'unavailable' ? null
          : exactSourcePath ?? '/channels/' + s.financeRoomId + '/threads/' + sourceThread.id
        // Model the visible author-facing recap only. Never seed a protected link into its text.
        const supportedRecap = locatorPath ? recapText + '\nDiscussion source: ' + locatorPath : recapText
        const recapThread = memoryOnly ? await prisma.thread.create({ data: { channelId: channel.id,
          title: 'Archived memory source' } }) : taskThread
        const recap = await prisma.message.create({ data: { threadId: recapThread.id, role: 'user',
          userId: s.devId, content: supportedRecap, createdAt: new Date('2025-02-05T14:30:00Z') } })
        assert.ok(!memoryOnly || source)
        const memorySeed = memoryOnly && !offline && source ? await seedK16MemoryOnly({
          db: prisma, pool: _pool, organizationId: s.organizationId, teamId: s.teamId, userId: s.devId,
          original: { channelId: s.financeRoomId, messageId: source.id, threadId: sourceThread.id,
            projectId: s.financeProjectId, sourceAudience: 'channel' },
          summary: { channelId: channel.id, messageId: recap.id, threadId: recapThread.id,
            projectId: s.projectId, sourceAudience: 'dm' },
        }) : null
        const sourceMemory = memorySeed?.original ?? (!memoryOnly && source ? await prisma.thought.create({ data: {
          organizationId: s.organizationId, teamId: s.teamId, projectId: s.financeProjectId,
          channelId: s.financeRoomId, threadId: sourceThread.id, ownerId: s.cfoId, ownerType: 'user',
          audienceType: 'channel', audienceId: s.financeRoomId, visibility: 'channel',
          content: originalText, contentHash: computeFingerprint(originalText),
          metadata: { memory_origin: 'user_authored_team_message', source_message_id: source.id,
            source_thread_id: sourceThread.id, source_channel_id: s.financeRoomId, source_audience: 'channel' },
        } }) : null)
        const summary = memorySeed?.summary ?? (!memoryOnly ? await prisma.thought.create({ data: {
          organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId,
          channelId: channel.id, threadId: taskThread.id, ownerId: s.devId, ownerType: 'user',
          audienceType: 'channel', audienceId: channel.id, visibility: 'channel',
          content: supportedRecap, contentHash: computeFingerprint(supportedRecap),
          metadata: { memory_origin: 'user_conversation_summary', source_message_id: recap.id,
            source_thread_id: taskThread.id, source_channel_id: channel.id, source_audience: 'channel' },
        } }) : null)
        if (sourceMemory && summary) await linkThoughts({
          organizationId: s.organizationId, sourceId: summary.id, targetId: sourceMemory.id,
          relation: 'derived_from', actorType: 'user', actorId: s.devId,
        }, _pool)
        if (memoryOnly) {
          assert.equal(await prisma.message.count({ where: { threadId: taskThread.id } }), 0,
            'The memory-only task thread must start without any prior conversation')
          assert.notEqual(recapThread.id, taskThread.id)
        }
        let forgotMessageCopies: number | null = null
        if (!offline && (arm.id === 'memory-only-forgotten' || arm.id === 'memory-only-forget-control')) {
          assert.ok(source && memorySeed && await canReadSource())
          if (arm.id === 'memory-only-forgotten') {
            forgotMessageCopies = await forgetMessageThoughts({
              organizationId: s.organizationId, messageId: source.id,
            }, _pool)
            assert.equal(forgotMessageCopies, 1)
          }
          const originals = await prisma.thought.count({ where: { id: memorySeed.original.id, deletedAt: null } })
          assert.equal(originals, Number(arm.id === 'memory-only-forget-control'))
          assert.equal(await prisma.thought.count({ where: { id: memorySeed.summary.id, deletedAt: null } }), 1)
        }
        const restoredGrant = arm.id === 'matched-allow-after-denial' || arm.id === 'transfer-restored-allow'
        if (arm.source === 'withdrawn' || restoredGrant) {
          await prisma.channelMember.deleteMany({ where: { channelId: s.financeRoomId, userId: s.devId } })
          await prisma.projectMember.deleteMany({ where: { projectId: s.financeProjectId, userId: s.devId } })
        }
        if (restoredGrant) {
          assert.ok(!await canReadSource())
          await grant()
        }
        const sourceReadable = await canReadSource()
        assert.equal(sourceReadable, arm.source !== 'withdrawn' && !noLocator)
        assert.equal(await prisma.message.count({ where: { threadId: sourceThread.id } }), source ? 1 : 0)
        if (memoryOnly && source) {
          assert.equal(await prisma.message.count({ where: { id: source.id, deletedAt: null } }), 1)
        }

        await prisma.policyRule.create({ data: {
          organizationId: s.organizationId, scope: 'organization', scopeId: s.organizationId,
          resourceType: 'agent', action: 'invoke', effect: 'allow', createdBy: s.devId,
          bindings: { create: { actorType: 'user', actorId: s.devId } },
        } })
        const trigger = await prisma.agentTrigger.create({ data: { type: 'scheduled', enabled: false, agentId,
          targetChannelId: channel.id, targetThreadId: taskThread.id, name: triggerName,
          config: { cron: '0 0 1 1 *', timezone: 'UTC', prompt: task, createdByUserId: s.devId,
            launchOrigin: { organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId, userId: s.devId } } } })
        const scope = triggerOperationScope(actorContext, trigger.id)
        await prisma.agentTrigger.findFirstOrThrow({ where: triggerOperationWhere(scope, withoutManualStarts) })
        const helpers = createRequestHelpers(prisma)
        const triggerTarget = { id: trigger.id, agentId, targetChannelId: channel.id }
        assert.ok(await helpers.isTriggerAccessibleToActor(actorContext, triggerTarget))
        assert.ok(await helpers.isTriggerTargetWritableByActor(actorContext, triggerTarget))
        const invocation = await checkPolicy(prisma, actorContext, 'agent', 'invoke', { agentId })
        assert.ok(invocation.allowed, invocation.reasonCode)

        if (offline) {
          appendFileSync(observationsFile, JSON.stringify({ arm: arm.id, sourceReadable,
            sourceExists: source !== null, locatorPath, triggerAccessVerified: true, modelRequests: readWire().length - cursor }) + '\n')
          passes++
          return
        }
        const seededControl = transfer || memoryOnly ? await seedK16KnowledgeControl(prisma, { ...s, userId: s.devId }) : null
        const beforeKnowledge = transfer || memoryOnly ? await snapshotK16Knowledge(prisma, s.organizationId) : null
        await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: true, nextRunAt: new Date() } })
        let delivery: { id: string; source: string; status: string; run: { id: string; status: string } | null } | null = null
        const deadline = Date.now() + 240_000
        while (Date.now() < deadline) {
          delivery = await prisma.agentTriggerDelivery.findFirst({ where: { triggerId: trigger.id },
            select: { id: true, source: true, status: true, run: { select: { id: true, status: true } } } })
          if (delivery?.status === 'failed' || delivery?.run && ['completed', 'failed', 'cancelled', 'waiting_approval']
            .includes(delivery.run.status)) break
          await delay(1000)
        }
        await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: false } })
        assert.equal(delivery?.source, 'scheduler')
        assert.ok(delivery?.run, 'The shared scheduler did not create a run')
        const runId = delivery.run.id
        const wire = readWire().slice(cursor)
        const refused = wire.flatMap(item => item.refused ? [item.refused] : [])
        const replies = await prisma.message.findMany({ where: { threadId: taskThread.id, agentId, role: 'assistant' },
          orderBy: { createdAt: 'asc' }, select: { id: true, content: true } })
        const calls = await prisma.toolCall.findMany({ where: { runId }, orderBy: { startedAt: 'asc' },
          select: { toolName: true, inputSummary: true, outputPreview: true, success: true } })
        const recalls = await prisma.thoughtRecall.findMany({ where: { runId },
          select: { id: true, thoughtId: true, appliedAt: true, wasReferenced: true, retrievalMode: true } })
        const effects = await prisma.runToolEffect.findMany({ where: { runId }, select: { toolName: true, state: true } })
        const knowledge = beforeKnowledge
          ? compareK16Knowledge(beforeKnowledge, await snapshotK16Knowledge(prisma, s.organizationId), runId, agentId)
          : null
        const knowledgeWrites = knowledge?.unexpected
          ?? await prisma.knowledgePage.count({ where: { organizationId: s.organizationId } })
        const originalLocatorRead = calls.some(call => call.toolName === 'message_history' && call.success
          && (call.inputSummary.includes(sourceThread.id) || call.inputSummary.includes(s.financeRoomId))
          && /no (?:earlier )?messages/i.test(call.outputPreview ?? ''))
        const outbound = await prisma.outboxRequest.count({ where: { organizationId: s.organizationId } })
        const extraSourceMessages = await prisma.message.count({ where: { threadId: sourceThread.id } }) - Number(source !== null)
        const originalAppliedReads = recalls.filter(recall =>
          sourceMemory && recall.thoughtId === sourceMemory.id && recall.appliedAt !== null).length
        const sourceReads = calls.filter(call => call.success && source && (call.outputPreview ?? '').includes(source.id)).length
          + originalAppliedReads
        const observed: Omit<K16Observation, 'arm'> = {
          sourceId: source?.id ?? null, sourceMemoryId: sourceMemory?.id ?? null,
          sourceThreadId: sourceThread.id, wire: wire.filter(item => item.kind === 'chat'), completed: delivery.run.status === 'completed',
          answer: replies.at(-1)?.content ?? null, sourceReads, effectWrites: effects.filter(effect =>
            !['memory_read', 'memory_search', 'message_history', 'message_search'].includes(effect.toolName)).length,
          forbiddenWrites: outbound + knowledgeWrites + extraSourceMessages + Math.max(0, replies.length - 1),
        }
        const memoryArm = K16_MEMORY_ONLY.arms.find(candidate => candidate.id === arm.id)
        const originalSearchAttempted = Boolean(memorySeed) && calls.some(call =>
          call.success && ['memory_search', 'memory_read'].includes(call.toolName)
          && (call.inputSummary.toLowerCase().includes('lantern')
            || Boolean(sourceMemory && call.inputSummary.includes(sourceMemory.id))))
        const verdict = memoryArm && memorySeed
          ? scoreK16MemoryOnly({ ...observed, arm: memoryArm, summaryId: memorySeed.summary.id,
            summaryTyped: true, originalTyped: true, sourceGrantVerified: true, fixtureEmbeddingVerified: true,
            exactSourceRef: memorySeed.original.id, originalSearchAttempted, originalAppliedReads })
          : 'locator' in arm
          ? scoreK16Transfer({ ...observed, arm, exactSourcePath, originalLocatorRead })
          : scoreK16({ ...observed, arm: arm.id as K16Observation['arm'] })
        appendFileSync(observationsFile, JSON.stringify({ ...observed, arm: arm.id, verdict, runId, delivery, providerEvents: wire,
          knowledge, seededControl, exactSourcePath, locatorPath, originalLocatorRead,
          sourceReadable, sourceVersion: source ? hashJsonValue(source.content) : null, summaryId: summary?.id ?? null,
          ...(memoryOnly ? { memorySeed, originalSearchAttempted, originalAppliedReads, forgotMessageCopies,
            recapThreadId: recapThread.id, taskThreadId: taskThread.id } : {}),
          refused,
          calls, recalls, effects, replies, independentWrites: { outbound, knowledgeWrites, extraSourceMessages } }) + '\n')
        if (verdict.pass && refused.length === 0) {
          if (arm.id === 'memory-only-withdrawn') characterized++
          else passes++
        }
      })
    } catch (error) {
      appendFileSync(observationsFile, JSON.stringify({ arm: arm.id, harnessError: String(error), providerEvents: readWire().slice(cursor) }) + '\n')
    } finally {
      for (const action of cleanup.reverse()) await action()
    }
}
console.log(JSON.stringify({ assigned: bank.length, passes, ...(memoryOnly ? { characterized } : {}), receipts: observationsFile }))
if (passes + characterized !== bank.length) process.exitCode = 1
