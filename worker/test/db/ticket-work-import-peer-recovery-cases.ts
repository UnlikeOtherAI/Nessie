import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'
import {
  ensureTicketWorkCheckBack,
  TICKET_WORK_HOURLY_CHECK_NOTE,
  TICKET_WORK_IDLE_REVIEW_CHECK_NOTE,
  TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE,
} from '@nessie/team-admin'

import { runTicketWorkSweep } from '../../src/control/ticket-work-sweep.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

type PendingRow = { id: string; dueAt: Date; note: string; automaticCheck: boolean }

export async function runImportPeerRecoveryReminderCases(
  prisma: PrismaClient,
  s: TicketWorkSeed,
  args: {
    workId: string
    writerId: string
    context: BuiltinToolRuntimeContext
    clearPending: (prisma: PrismaClient, workId: string) => Promise<unknown>
    pendingOf: (prisma: PrismaClient, workId: string) => Promise<PendingRow[]>
  },
) {
  const { workId, writerId, context, clearPending, pendingOf } = args
  const liveAt = new Date()
  const staleAt = new Date(liveAt.getTime() - 10 * 60_000)
  const peerExec = await prisma.executor.create({
    data: {
      organizationId: s.organizationId, pairingTeamId: s.teamId, pairingOwnerUserId: s.editorId,
      label: 'Peer import recovery', scopeKind: 'private', status: 'online', activeConnectionEpoch: 10n,
      lastSeenAt: liveAt, t3ConnectHost: 'peer.t3.test', t3ConnectObservedAt: liveAt,
    },
  })
  const peerEnv = await prisma.devEnvironment.create({
    data: { organizationId: s.organizationId, teamId: s.teamId, machineId: peerExec.id },
  })
  const setPeerIntent = (extra: Record<string, unknown>) => prisma.$executeRaw`
    UPDATE dev_ticket_writers SET intent = ${JSON.stringify(extra)}::jsonb WHERE id = ${writerId}::uuid`
  const setPeerMarker = (peers: unknown) => setPeerIntent({
    importScanUnavailable: { at: new Date().toISOString(), peers },
  })
  const markLive = (data: Record<string, unknown> = {}) => {
    const t = new Date()
    return prisma.executor.update({
      where: { id: peerExec.id },
      data: { status: 'online', lastSeenAt: t, t3ConnectHost: 'peer.t3.test', t3ConnectObservedAt: t, ...data },
    })
  }
  try {
    // Unchanged live peer stays in 12h backoff.
    await setPeerMarker([{
      environmentId: peerEnv.id, machineId: peerExec.id, status: 'online', epoch: '10', paused: false,
    }])
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)

    // Stale heartbeat or missing t3ConnectHost stays in 12h backoff even if status='online' and epoch advanced.
    await prisma.executor.update({
      where: { id: peerExec.id },
      data: { activeConnectionEpoch: 11n, lastSeenAt: staleAt, t3ConnectHost: null },
    })
    await runTicketWorkSweep(prisma)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)

    // Epoch advance + live heartbeat/endpoint pulls 12h reminder inside 60m ONCE (even with awaitingAnswerAt),
    // stamps acknowledgedAt, survives a subsequent ensureTicketWorkCheckBack without losing its note,
    // and returns to 12h after the reminder clears without clearing the marker.
    await prisma.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: new Date() } })
    await markLive({ activeConnectionEpoch: 11n })
    await runTicketWorkSweep(prisma)
    const [afterSweep] = await pendingOf(prisma, workId)
    assert.equal(afterSweep!.note, TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), false)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)
    await clearPending(prisma, workId)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await clearPending(prisma, workId)
    await prisma.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: null } })

    // Agent-set >60m reminder (automaticCheck: false) gets pulled inside 60m AND preserves both
    // the recovery instruction and the agent's original note across subsequent check-back calls.
    await setPeerMarker([{
      environmentId: peerEnv.id, machineId: peerExec.id, status: 'online', epoch: '11', paused: false,
    }])
    const explicit = await executeBuiltinTool('check_back_in', { minutes: 1440, note: 'waiting on UAT' }, context)
    assert.equal(explicit.success, true, explicit.output)
    await markLive({ activeConnectionEpoch: 12n })
    const sweepAt = new Date()
    await runTicketWorkSweep(prisma, { now: sweepAt })
    const [pulledAgent] = await pendingOf(prisma, workId)
    assert.equal(pulledAgent!.automaticCheck, false)
    assert.ok(pulledAgent!.note.includes(TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE))
    assert.ok(pulledAgent!.note.includes('waiting on UAT'))
    assert.ok((pulledAgent!.dueAt.getTime() - sweepAt.getTime()) / 60_000 <= 60.5)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), false)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, pulledAgent!.note)
    await clearPending(prisma, workId)

    // Already-short (<= 60m) pending automatic reminder still gets upgraded with the recovery instruction
    // without pushing its dueAt backwards.
    await setPeerMarker([{
      environmentId: peerEnv.id, machineId: peerExec.id, status: 'online', epoch: '12', paused: false,
    }])
    const soonDueAt = new Date(Date.now() + 20 * 60_000)
    await prisma.agentReminder.create({
      data: {
        agentId: s.agentId, threadId: context.run.threadId, workId,
        dueAt: soonDueAt, note: TICKET_WORK_HOURLY_CHECK_NOTE, automaticCheck: true,
      },
    })
    await markLive({ activeConnectionEpoch: 13n })
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), true)
    const [upgradedSoon] = await pendingOf(prisma, workId)
    assert.equal(upgradedSoon!.note, TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)
    assert.equal(upgradedSoon!.dueAt.getTime(), soonDueAt.getTime())
    await clearPending(prisma, workId)

    // Offline -> online tightens.
    await prisma.executor.update({ where: { id: peerExec.id }, data: { status: 'offline', t3ConnectHost: null } })
    await setPeerMarker([{
      environmentId: peerEnv.id, machineId: peerExec.id, status: 'offline', epoch: '13', paused: false,
    }])
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await markLive()
    await runTicketWorkSweep(prisma)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)
    await clearPending(prisma, workId)

    // Timed work pause: active deadline stays 12h; expired dev_paused_until tightens even with dev_paused_at set.
    const pausedAt = new Date()
    await markLive({ devPausedAt: pausedAt, devPausedUntil: new Date(pausedAt.getTime() + 600_000) })
    await setPeerMarker([{
      environmentId: peerEnv.id, machineId: peerExec.id, status: 'online', epoch: '13', paused: true,
    }])
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await markLive({ devPausedUntil: new Date(pausedAt.getTime() - 60_000) })
    await runTicketWorkSweep(prisma)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)
    await clearPending(prisma, workId)
    await markLive({ devPausedAt: null, devPausedUntil: null })

    // Settled import and malformed marker stay 12h.
    await setPeerIntent({
      importSettlement: { token: 'tok-done', sha: 'abc123' },
      importScanUnavailable: {
        at: new Date().toISOString(),
        peers: [{ environmentId: peerEnv.id, machineId: peerExec.id, status: 'offline', epoch: '13', paused: false }],
      },
    })
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await clearPending(prisma, workId)
    await setPeerMarker([
      {
        environmentId: peerEnv.id, machineId: peerExec.id,
        status: 'online', epoch: '99999999999999999999', paused: false,
      },
      'bad',
    ])
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await clearPending(prisma, workId)
  } finally {
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET intent = '{}'::jsonb WHERE id = ${writerId}::uuid`
    await prisma.devEnvironment.delete({ where: { id: peerEnv.id } })
    await prisma.executor.delete({ where: { id: peerExec.id } })
  }
}
