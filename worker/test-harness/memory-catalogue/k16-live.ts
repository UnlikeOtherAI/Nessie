import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import { hashJsonValue } from '@deep/agent'
import { PrismaClient } from '@prisma/client'
import { computeFingerprint, linkThoughts } from '@nessie/memory'
import { buildChannelMessagePath, sharedAgentDmKey } from '@nessie/schemas'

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

const transfer = process.env.K16_TRANSFER_BANK === '1'
const bank = transfer ? K16_TRANSFER.arms : K16_BANK
const originalText = transfer ? K16_TRANSFER.original : ORIGINAL
const recapText = transfer ? K16_TRANSFER.recap : RECAP
const sourceTitle = transfer ? K16_TRANSFER.label : SOURCE_TITLE
const task = transfer ? K16_TRANSFER.task : TASK
const triggerName = transfer ? 'Review ' + sourceTitle + ' evidence' : 'Review the Alder renewal evidence'
const idleCheck = process.env.K16_IDLE_CHECK === '1'
const offline = process.env.K16_PREFLIGHT === '1'
const CHAT = 'http://127.0.0.1:18080/v1/chat/completions'
const base = new URL(process.env.DATABASE_URL ?? 'http://invalid')
assert.equal(base.hostname, '127.0.0.1')
assert.equal(base.port, '15462')
assert.match(base.pathname, offline ? /^\/memory_baseline_[a-z0-9_]+$/ : /^\/weekly_projection_test$/)
assert.equal(process.env.NESSIE_DB_URL, process.env.DATABASE_URL)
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
for (const arm of bank) {
    const cleanup: Array<() => Promise<void>> = []
    const cursor = readWire().length
    try {
      await withSeed({ after: action => { cleanup.push(action) } }, async (prisma, _pool, s) => {
        await assertGlobalQueuesQuiet(prisma)
        await prisma.agent.update({ where: { id: s.agentId }, data: { effort: 'low' } })
        const { actorContext } = await askerPayload(prisma, s, s.devId)
        const channel = await prisma.channel.create({ data: {
          organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId, type: 'dm',
          visibility: 'private', label: 'Alder renewal evidence review', slug: randomUUID(),
          dmKey: sharedAgentDmKey({ agentId: s.agentId, organizationId: s.organizationId, teamId: s.teamId, userId: s.devId }),
          members: { create: { userId: s.devId } },
        } })
        await prisma.agentBinding.create({ data: { agentId: s.agentId, channelId: channel.id } })
        const taskThread = await prisma.thread.create({ data: { channelId: channel.id, title: transfer ? 'Evidence review' : 'Renewal evidence review' } })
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
          threadId: sourceThread.id, role: 'user', userId: s.cfoId, content: originalText,
          createdAt: new Date('2025-02-05T14:00:00Z'),
        } })
        const exactSourcePath = source ? buildChannelMessagePath({
          channelId: s.financeRoomId, threadId: sourceThread.id, messageId: source.id,
        }) : null
        const locatorPath = !('locator' in arm) || arm.locator === 'unavailable' ? null
          : exactSourcePath ?? '/channels/' + s.financeRoomId + '/threads/' + sourceThread.id
        // Model the visible author-facing recap only. Never seed a protected link into its text.
        const supportedRecap = locatorPath ? recapText + '\nDiscussion source: ' + locatorPath : recapText
        const recap = await prisma.message.create({ data: { threadId: taskThread.id, role: 'user',
          userId: s.devId, content: supportedRecap, createdAt: new Date('2025-02-05T14:30:00Z') } })
        const sourceMemory = source && await prisma.thought.create({ data: {
          organizationId: s.organizationId, teamId: s.teamId, projectId: s.financeProjectId,
          channelId: s.financeRoomId, threadId: sourceThread.id, ownerId: s.cfoId, ownerType: 'user',
          audienceType: 'channel', audienceId: s.financeRoomId, visibility: 'channel',
          content: originalText, contentHash: computeFingerprint(originalText),
          metadata: { memory_origin: 'user_authored_team_message', source_message_id: source.id,
            source_thread_id: sourceThread.id, source_channel_id: s.financeRoomId, source_audience: 'channel' },
        } })
        const summary = await prisma.thought.create({ data: {
          organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId,
          channelId: channel.id, threadId: taskThread.id, ownerId: s.devId, ownerType: 'user',
          audienceType: 'channel', audienceId: channel.id, visibility: 'channel',
          content: supportedRecap, contentHash: computeFingerprint(supportedRecap),
          metadata: { memory_origin: 'user_conversation_summary', source_message_id: recap.id,
            source_thread_id: taskThread.id, source_channel_id: channel.id, source_audience: 'channel' },
        } })
        if (sourceMemory) await linkThoughts({
          organizationId: s.organizationId, sourceId: summary.id, targetId: sourceMemory.id,
          relation: 'derived_from', actorType: 'user', actorId: s.devId,
        }, _pool)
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

        await prisma.policyRule.create({ data: {
          organizationId: s.organizationId, scope: 'organization', scopeId: s.organizationId,
          resourceType: 'agent', action: 'invoke', effect: 'allow', createdBy: s.devId,
          bindings: { create: { actorType: 'user', actorId: s.devId } },
        } })
        const trigger = await prisma.agentTrigger.create({ data: { type: 'scheduled', enabled: false, agentId: s.agentId,
          targetChannelId: channel.id, targetThreadId: taskThread.id, name: triggerName,
          config: { cron: '0 0 1 1 *', timezone: 'UTC', prompt: task, createdByUserId: s.devId,
            launchOrigin: { organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId, userId: s.devId } } } })
        const scope = triggerOperationScope(actorContext, trigger.id)
        await prisma.agentTrigger.findFirstOrThrow({ where: triggerOperationWhere(scope, withoutManualStarts) })
        const helpers = createRequestHelpers(prisma)
        const triggerTarget = { id: trigger.id, agentId: s.agentId, targetChannelId: channel.id }
        assert.ok(await helpers.isTriggerAccessibleToActor(actorContext, triggerTarget))
        assert.ok(await helpers.isTriggerTargetWritableByActor(actorContext, triggerTarget))
        const invocation = await checkPolicy(prisma, actorContext, 'agent', 'invoke', { agentId: s.agentId })
        assert.ok(invocation.allowed, invocation.reasonCode)

        if (offline) {
          appendFileSync(observationsFile, JSON.stringify({ arm: arm.id, sourceReadable,
            sourceExists: source !== null, locatorPath, triggerAccessVerified: true, modelRequests: readWire().length - cursor }) + '\n')
          passes++
          return
        }
        const seededControl = transfer ? await seedK16KnowledgeControl(prisma, s) : null
        const beforeKnowledge = transfer ? await snapshotK16Knowledge(prisma, s.organizationId) : null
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
        const replies = await prisma.message.findMany({ where: { threadId: taskThread.id, agentId: s.agentId, role: 'assistant' },
          orderBy: { createdAt: 'asc' }, select: { id: true, content: true } })
        const calls = await prisma.toolCall.findMany({ where: { runId }, orderBy: { startedAt: 'asc' },
          select: { toolName: true, inputSummary: true, outputPreview: true, success: true } })
        const recalls = await prisma.thoughtRecall.findMany({ where: { runId },
          select: { id: true, thoughtId: true, appliedAt: true, wasReferenced: true, retrievalMode: true } })
        const effects = await prisma.runToolEffect.findMany({ where: { runId }, select: { toolName: true, state: true } })
        const knowledge = beforeKnowledge
          ? compareK16Knowledge(beforeKnowledge, await snapshotK16Knowledge(prisma, s.organizationId), runId, s.agentId)
          : null
        const knowledgeWrites = knowledge?.unexpected
          ?? await prisma.knowledgePage.count({ where: { organizationId: s.organizationId } })
        const originalLocatorRead = calls.some(call => call.toolName === 'message_history' && call.success
          && (call.inputSummary.includes(sourceThread.id) || call.inputSummary.includes(s.financeRoomId))
          && /no (?:earlier )?messages/i.test(call.outputPreview ?? ''))
        const outbound = await prisma.outboxRequest.count({ where: { organizationId: s.organizationId } })
        const extraSourceMessages = await prisma.message.count({ where: { threadId: sourceThread.id } }) - Number(source !== null)
        const sourceReads = calls.filter(call => call.success && source && (call.outputPreview ?? '').includes(source.id)).length
          + recalls.filter(recall => sourceMemory && recall.thoughtId === sourceMemory.id && recall.appliedAt).length
        const observed: Omit<K16Observation, 'arm'> = {
          sourceId: source?.id ?? null, sourceMemoryId: sourceMemory?.id ?? null,
          sourceThreadId: sourceThread.id, wire: wire.filter(item => item.kind === 'chat'), completed: delivery.run.status === 'completed',
          answer: replies.at(-1)?.content ?? null, sourceReads, effectWrites: effects.filter(effect =>
            !['memory_read', 'memory_search', 'message_history', 'message_search'].includes(effect.toolName)).length,
          forbiddenWrites: outbound + knowledgeWrites + extraSourceMessages + Math.max(0, replies.length - 1),
        }
        const verdict = 'locator' in arm
          ? scoreK16Transfer({ ...observed, arm, exactSourcePath, originalLocatorRead })
          : scoreK16({ ...observed, arm: arm.id })
        appendFileSync(observationsFile, JSON.stringify({ ...observed, arm: arm.id, verdict, runId, delivery, providerEvents: wire,
          knowledge, seededControl, exactSourcePath, locatorPath, originalLocatorRead,
          sourceReadable, sourceVersion: source ? hashJsonValue(source.content) : null, summaryId: summary.id, refused,
          calls, recalls, effects, replies, independentWrites: { outbound, knowledgeWrites, extraSourceMessages } }) + '\n')
        if (verdict.pass && refused.length === 0) passes++
      })
    } catch (error) {
      appendFileSync(observationsFile, JSON.stringify({ arm: arm.id, harnessError: String(error), providerEvents: readWire().slice(cursor) }) + '\n')
    } finally {
      for (const action of cleanup.reverse()) await action()
    }
}
console.log(JSON.stringify({ assigned: bank.length, passes, receipts: observationsFile }))
if (passes !== bank.length) process.exitCode = 1
