import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { devThreadAdmission } from '@nessie/executor-manage'
import { readWriter, type TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { createMockHost, MockThread } from './dev-ticket-migration-host.js'

export async function checkDeferredImportScan(source: MockThread, peer: ReturnType<typeof createMockHost>,
  inspect: () => Promise<{ status: string; incomplete: boolean; notice: string; candidates: unknown[] }>) {
  const queued = source.queued
  try {
    for (const pending of [false, true]) {
      source.queued = pending
      const before = peer.calls.length
      const result = await inspect()
      assert.equal(peer.calls.length, before)
      assert.equal(result.status, 'unavailable')
      assert.equal(result.incomplete, true)
      assert.deepEqual(result.candidates, [])
      assert.equal('unavailableSources' in result, false)
      assert.equal('deferred' in result && result.deferred, pending ? 'source_busy' : 'source_open')
      assert.match(result.notice, /No other Computer was checked/)
      assert.doesNotMatch(result.notice, /Verify Computer pairing/)
    }
  } finally { source.queued = queued }
}

export async function checkImportPeerRecoveryRecording(
  ctx: BuiltinToolRuntimeContext,
  original: TicketWriter,
  environmentId: string,
  inspect: () => Promise<{ status: string; incomplete: boolean; unavailableSources?: unknown[] }>,
  host: ReturnType<typeof createMockHost>,
  source: MockThread,
) {
  const db = ctx.prisma
  const sibling = await db.devEnvironment.findUniqueOrThrow({
    where: { id: environmentId },
    select: { machineId: true, teamId: true, organizationId: true, instanceId: true },
  })
  const machineId = sibling.machineId!
  const before = await db.executor.findUniqueOrThrow({
    where: { id: machineId },
    select: {
      activeConnectionEpoch: true, status: true, t3ConnectHost: true,
      lastSeenAt: true, t3ConnectObservedAt: true,
    },
  })
  const endedAt = new Date()
  const staleAt = new Date(endedAt.getTime() - 10 * 60_000)

  // Unreleased writer does not record importScanUnavailable.
  await db.executor.update({
    where: { id: machineId },
    data: { ownerPausedAt: endedAt, t3ConnectHost: null },
  })
  try {
    const unreleasedPaused = await inspect()
    assert.equal(unreleasedPaused.status, 'unavailable')
    assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)
  } finally {
    await db.executor.update({
      where: { id: machineId },
      data: { ownerPausedAt: null, t3ConnectHost: before.t3ConnectHost },
    })
  }

  // Released PR writer records recoverable peer outages (real owner pause, offline rescan,
  // and turned-off with t3ConnectHost: null), clears on non-recoverable/clean scan.
  await db.devTicketWriter.update({
    where: { id: original.id },
    data: { withdrawnAt: endedAt, releasedAt: endedAt, prNumber: 42 },
  })
  try {
    // 1. Real owner pause clears t3ConnectHost; must still prove registration and record paused: true.
    await db.executor.update({
      where: { id: machineId },
      data: { ownerPausedAt: endedAt, t3ConnectHost: null, activeConnectionEpoch: 12n },
    })
    const paused = await inspect()
    assert.equal(paused.status, 'unavailable')
    assert.equal(paused.incomplete, true)
    const recorded = (await readWriter(db, original.id))?.intent.importScanUnavailable
    assert.ok(recorded?.at)
    assert.deepEqual(recorded?.peers, [
      { environmentId, machineId, status: 'online', epoch: '12', paused: true },
    ])

    // 2. Existing marker survives an offline rescan (stale heartbeat + null host), while default
    // devThreadAdmission callers still fail closed with 'no_access'.
    await db.executor.update({
      where: { id: machineId },
      data: { ownerPausedAt: null, status: 'offline', lastSeenAt: staleAt, t3ConnectHost: null },
    })
    const defaultAdmission = await db.$transaction(tx =>
      devThreadAdmission(tx, undefined, sibling, original.taskId, null))
    assert.equal(defaultAdmission, 'no_access')
    assert.equal((await inspect()).status, 'unavailable')
    const offline = (await readWriter(db, original.id))?.intent.importScanUnavailable
    assert.deepEqual(offline?.peers, [
      { environmentId, machineId, status: 'offline', epoch: '12', paused: false },
    ])

    // 3. Turned-off ('paused') with null t3ConnectHost records status: 'paused'.
    await db.executor.update({
      where: { id: machineId },
      data: { status: 'paused', t3ConnectHost: null },
    })
    assert.equal((await inspect()).status, 'unavailable')
    const turnedOff = (await readWriter(db, original.id))?.intent.importScanUnavailable
    assert.deepEqual(turnedOff?.peers, [
      { environmentId, machineId, status: 'paused', epoch: '12', paused: false },
    ])

    // 4. Non-recoverable access_unavailable clears the recorded peer marker.
    await db.executor.update({ where: { id: machineId }, data: { removedAt: endedAt } })
    try {
      const inaccessible = await inspect()
      assert.equal(inaccessible.status, 'unavailable')
      assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)
    } finally {
      await db.executor.update({ where: { id: machineId }, data: { removedAt: null } })
    }

    // 5. Re-record while offline, then confirm a clean online scan clears the marker.
    await db.executor.update({
      where: { id: machineId },
      data: { status: 'offline', lastSeenAt: staleAt, t3ConnectHost: null },
    })
    assert.equal((await inspect()).status, 'unavailable')
    assert.ok((await readWriter(db, original.id))?.intent.importScanUnavailable)

    const freshNow = new Date()
    await db.executor.update({
      where: { id: machineId },
      data: {
        status: 'online', t3ConnectHost: before.t3ConnectHost,
        lastSeenAt: freshNow, t3ConnectObservedAt: freshNow,
      },
    })
    const clean = await inspect()
    assert.equal(clean.status, 'none')
    assert.equal(clean.incomplete, false)
    assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)

    // 6. A linked same-ticket replacement writer on the peer branch with live shared-worktree
    // subagents must scan cleanly as 'none' (reproduces IE-30 on Minis) while forks, movedTo
    // targets, and different-generation writers still fail closed.
    const origLink = await db.devThreadLink.findUniqueOrThrow({ where: { id: original.id } })
    const replacementId = randomUUID()
    const replacementRequestKey = randomUUID()
    const replacementThreadId = 'mcp:launch:replacement-' + replacementId.slice(0, 8)
    const sub1Id = 'thread:delegated-task:sub1-' + replacementId.slice(0, 8)
    const sub2Id = 'thread:delegated-task:sub2-' + replacementId.slice(0, 8)
    const forkId = 'thread:fork:' + replacementId.slice(0, 8)
    const peerEnv = await db.devEnvironment.findUniqueOrThrow({
      where: { id: environmentId }, select: { remoteEnvironmentId: true },
    })
    const replacement: MockThread = {
      ...source, threadId: replacementThreadId, projectId: 'proj-b', worktreePath: '/wt/replacement',
      status: 'waiting', activeRunId: null, latestRunId: 'rep-run-1', archived: false, settled: false,
      items: [{ runId: 'rep-run-1', type: 'assistant_message', text: 'working' }],
    }
    const sub1: MockThread = {
      ...replacement, threadId: sub1Id, status: 'running', activeRunId: 'sub1-run', latestRunId: 'sub1-run',
      parentThreadId: replacementThreadId, relationshipToParent: 'subagent',
    }
    const sub2: MockThread = {
      ...replacement, threadId: sub2Id, status: 'running', activeRunId: 'sub2-run', latestRunId: 'sub2-run',
      parentThreadId: sub1Id, relationshipToParent: 'subagent',
    }
    host.threads.set(replacementThreadId, replacement)
    host.threads.set(sub1Id, sub1)
    host.threads.set(sub2Id, sub2)
    await db.devThreadLink.create({
      data: {
        id: replacementId, organizationId: original.organizationId, teamId: original.teamId,
        projectId: original.projectId, taskId: original.taskId, agentId: original.agentId,
        requestKey: replacementRequestKey, environmentId, remoteProjectId: 'proj-b', requestDigest: 'rep',
        threadId: replacementThreadId, runId: ctx.run.id, role: 'implementer', state: 'working',
        title: 'Replacement', credentialDigest: origLink.credentialDigest,
      },
    })
    await db.devTicketWriter.create({
      data: {
        id: replacementId, organizationId: original.organizationId, teamId: original.teamId,
        projectId: original.projectId, taskId: original.taskId, agentId: original.agentId,
        workId: original.workId, machineId, requestKey: replacementRequestKey,
        assignmentRevision: original.assignmentRevision, generation: original.generation,
        source: 't3', sessionId: replacementThreadId, branch: original.branch,
        worktree: replacement.worktreePath, lastRunId: replacement.latestRunId,
        intent: original.intent as Prisma.InputJsonValue,
      },
    })
    try {
      const siblingWithSubs = await inspect()
      assert.equal(siblingWithSubs.status, 'none')
      assert.equal(siblingWithSubs.incomplete, false)

      // A busy subagent under an idle replacement root still fails closed with t3_invalid_response.
      replacement.status = 'completed'
      try {
        const busyUnderIdle = await inspect()
        assert.equal(busyUnderIdle.status, 'unavailable')
        assert.equal(busyUnderIdle.incomplete, true)
        assert.deepEqual(busyUnderIdle.unavailableSources, [
          { environmentId, machineId, reason: 't3_invalid_response' },
        ])
      } finally {
        replacement.status = 'waiting'
      }

      // A fork sharing the replacement's worktree still triggers t3_invalid_response.
      host.threads.set(forkId, {
        ...replacement, threadId: forkId, parentThreadId: replacementThreadId, relationshipToParent: 'fork',
      })
      try {
        const forked = await inspect()
        assert.equal(forked.status, 'unavailable')
        assert.equal(forked.incomplete, true)
        assert.deepEqual(forked.unavailableSources, [
          { environmentId, machineId, reason: 't3_invalid_response' },
        ])
      } finally {
        host.threads.delete(forkId)
      }

      // If source.movedTo targets the sibling, never skip it.
      source.movedTo = { environmentId: peerEnv.remoteEnvironmentId!, threadId: replacementThreadId }
      try {
        const movedCollision = await inspect()
        assert.equal(movedCollision.status, 'unavailable')
        assert.equal(movedCollision.incomplete, true)
        assert.deepEqual(movedCollision.unavailableSources, [
          { environmentId, machineId, reason: 'candidate_unverified' },
        ])
      } finally {
        source.movedTo = undefined
      }

      // A released sibling reopened in T3 must NOT be skipped (blocks duplicate launch).
      await db.devTicketWriter.update({
        where: { id: replacementId }, data: { releasedAt: endedAt },
      })
      try {
        const reopenedSibling = await inspect()
        assert.equal(reopenedSibling.status, 'unavailable')
        assert.equal(reopenedSibling.incomplete, true)
        assert.deepEqual(reopenedSibling.unavailableSources, [
          { environmentId, machineId, reason: 'candidate_unverified' },
        ])
      } finally {
        await db.devTicketWriter.update({ where: { id: replacementId }, data: { releasedAt: null } })
      }

      // A sibling on a different generation is NOT skipped (fails closed as candidate_unverified).
      await db.devTicketWriter.update({
        where: { id: replacementId }, data: { generation: original.generation + 1 },
      })
      const wrongGen = await inspect()
      assert.equal(wrongGen.status, 'unavailable')
      assert.equal(wrongGen.incomplete, true)
      assert.deepEqual(wrongGen.unavailableSources, [
        { environmentId, machineId, reason: 'candidate_unverified' },
      ])
    } finally {
      host.threads.delete(replacementThreadId)
      host.threads.delete(sub1Id)
      host.threads.delete(sub2Id)
      await db.devTicketWriter.deleteMany({ where: { id: replacementId } })
      await db.devThreadLink.deleteMany({ where: { id: replacementId } })
    }
  } finally {
    await db.executor.update({
      where: { id: machineId },
      data: {
        activeConnectionEpoch: before.activeConnectionEpoch,
        status: before.status,
        ownerPausedAt: null,
        removedAt: null,
        t3ConnectHost: before.t3ConnectHost,
        lastSeenAt: before.lastSeenAt,
        t3ConnectObservedAt: before.t3ConnectObservedAt,
      },
    })
    await db.devTicketWriter.update({
      where: { id: original.id },
      data: {
        withdrawnAt: null, releasedAt: null, prNumber: null,
        intent: original.intent as unknown as Prisma.InputJsonValue,
      },
    })
  }
}
