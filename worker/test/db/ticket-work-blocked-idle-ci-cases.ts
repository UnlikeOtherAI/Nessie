import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { ensureTicketWorkCheckBack, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE } from '@nessie/team-admin'

const cleanFeedback = { status: 'confirmed', snapshot: { state: 'open', incomplete: ['checks'], checks: {} } }

export async function runBlockedIdleNotifiedCiCases(
  prisma: PrismaClient,
  args: {
    workId: string
    writerId: string
    runId: string
    now: Date
    armLong: () => Promise<void>
    assertTightened: (label: string) => Promise<void>
    clearPending: (prisma: PrismaClient, workId: string) => Promise<unknown>
    pendingOf: (prisma: PrismaClient, workId: string) => Promise<Array<{ note: string }>>
  },
) {
  const { workId, writerId, runId, now, armLong, assertTightened, clearPending, pendingOf } = args
  const snap = { head: 'abc123', state: 'open', incomplete: ['checks'], checks: { c1: { id: 'r1', state: 'failed' } } }
  const notifiedFailed = { status: 'confirmed', snapshot: snap, notified: snap }
  const oneFail = { passed: 0, failed: 1, pending: 0 }
  const setFb = (fb: unknown) => prisma.$executeRaw`UPDATE dev_ticket_writers
    SET feedback_state = ${JSON.stringify(fb)}::jsonb WHERE id = ${writerId}::uuid`

  await setFb(notifiedFailed)
  await prisma.agentTicketWork.update({
    where: { id: workId },
    data: { pullRequestUrl: 'https://github.com/acme/app/pull/55', lastPrState: 'OPEN', lastChecks: oneFail },
  })
  await clearPending(prisma, workId)
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId, now }), true)
  assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)

  // Every unnotified, NULL-notified, rerun, stale-head, outbox, or mismatched failure must tighten.
  for (const [label, fb, lc] of [
    ['outbox pending', { ...notifiedFailed, outbox: { key: 'k1' } }, oneFail],
    ['new head', { ...notifiedFailed, snapshot: { ...snap, head: 'def456' } }, oneFail],
    ['new check id', {
      ...notifiedFailed, snapshot: { ...snap, checks: { c1: { id: 'r2', state: 'failed' } } },
    }, oneFail],
    ['extra work.lastChecks failure', notifiedFailed, { passed: 0, failed: 2, pending: 0 }],
    ['notified absent (lastChecks null)', { status: 'confirmed', snapshot: snap }, null],
    ['notified.checks missing key (lastChecks null)', {
      status: 'confirmed', snapshot: snap, notified: { ...snap, checks: {} },
    }, null],
    ['notified.checks non-object (lastChecks null)', {
      status: 'confirmed', snapshot: snap, notified: { ...snap, checks: 'bad' },
    }, null],
    ['rerun failed check (same id)', {
      status: 'confirmed', snapshot: snap,
      notified: { ...snap, checks: { c1: { id: 'r1', state: 'failed', rerun: true } } },
    }, oneFail],
  ] as const) {
    await armLong()
    await setFb(fb)
    await prisma.agentTicketWork.update({ where: { id: workId }, data: { lastChecks: lc ?? Prisma.DbNull } })
    await assertTightened(label)
    await setFb(notifiedFailed)
    await prisma.agentTicketWork.update({ where: { id: workId }, data: { lastChecks: oneFail } })
  }

  // Cleanly archived/released matching PR writer with already-notified failed CI on exact pr_head backs off to 12h.
  const relAt = new Date(now.getTime() - 30_000)
  const archivedShutdown = { archived: true, threadId: 't3-blocked' }
  const setReleased = async (patch?: {
    prHead?: string | null
    shutdown?: Record<string, unknown> | null
    fb?: unknown
    pullUrl?: string
    lastChecks?: unknown
  }) => {
    const prHead = patch && 'prHead' in patch ? patch.prHead : 'abc123'
    const shutdown = patch && 'shutdown' in patch ? patch.shutdown : archivedShutdown
    const fb = patch && 'fb' in patch ? patch.fb : notifiedFailed
    await prisma.$executeRaw`UPDATE dev_ticket_writers
      SET withdrawn_at = ${relAt}, released_at = ${relAt}, pr_head = ${prHead},
          shutdown = ${shutdown ? JSON.stringify(shutdown) : null}::jsonb,
          feedback_state = ${fb ? JSON.stringify(fb) : null}::jsonb
      WHERE id = ${writerId}::uuid`
    await prisma.devThreadLink.update({ where: { id: writerId }, data: { state: 'closed' } })
    await prisma.agentTicketWork.update({
      where: { id: workId },
      data: {
        pullRequestUrl: patch?.pullUrl ?? 'https://github.com/acme/app/pull/55',
        lastPrState: 'OPEN',
        lastChecks: (patch && 'lastChecks' in patch ? patch.lastChecks : oneFail) as Prisma.InputJsonValue,
      },
    })
  }
  await setReleased()
  await clearPending(prisma, workId)
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId, runId, now }), true)
  assert.equal((await pendingOf(prisma, workId))[0]!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)

  for (const [label, patch] of [
    ['released null pr_head', { prHead: null }],
    ['released mismatched pr_head', { prHead: 'otherhead' }],
    ['released outbox pending', { fb: { ...notifiedFailed, outbox: { key: 'k1' } } }],
    ['released rerun check', {
      fb: { ...notifiedFailed, notified: { ...snap, checks: { c1: { id: 'r1', state: 'failed', rerun: true } } } },
    }],
    ['released extra lastChecks failure', { lastChecks: { passed: 0, failed: 2, pending: 0 } }],
    ['released mismatched PR url', { pullUrl: 'https://github.com/acme/app/pull/99' }],
    ['released merged snapshot', { fb: { ...notifiedFailed, snapshot: { ...snap, state: 'merged' } } }],
    ['released incomplete actions', { fb: { ...notifiedFailed, snapshot: { ...snap, incomplete: ['actions'] } } }],
    ['released missing shutdown', { shutdown: { archived: true, missing: true } }],
  ] as const) {
    await armLong()
    await setReleased(patch)
    await assertTightened(label)
    await setReleased()
  }

  // A newer released writer on the same PR with unverified feedback overrides an older notified released writer.
  const [meta] = await prisma.$queryRaw<Array<{
    taskId: string; agentId: string; projectId: string; teamId: string; organizationId: string
  }>>`SELECT task_id AS "taskId", agent_id AS "agentId", project_id AS "projectId",
        team_id AS "teamId", organization_id AS "organizationId"
      FROM dev_ticket_writers WHERE id = ${writerId}::uuid`
  const newerId = randomUUID()
  const newerReq = randomUUID()
  await armLong()
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent, canonical_repository,
      branch, worktree, pr_number, pr_head, session_id, last_run_id,
      withdrawn_at, released_at, shutdown, feedback_state, created_at
    ) VALUES (
      ${newerId}::uuid, ${meta!.taskId}::uuid, ${workId}::uuid, ${meta!.agentId}::uuid,
      ${meta!.projectId}::uuid, ${meta!.teamId}::uuid, ${meta!.organizationId}::uuid,
      1, 1, 't3', ${newerReq}::uuid, '{}'::jsonb, 'acme/app',
      'feat/blocked', '/tmp/wt', 55, 'abc123', 't3-newer', 'run-2',
      ${relAt}, ${relAt}, ${JSON.stringify(archivedShutdown)}::jsonb,
      ${JSON.stringify({ status: 'unverified', snapshot: snap })}::jsonb, ${new Date(now.getTime() - 10_000)}
    )`
  try {
    await assertTightened('newer unverified released writer overrides older notified writer')
  } finally {
    await prisma.$executeRaw`DELETE FROM dev_ticket_writers WHERE id = ${newerId}::uuid`
  }

  await prisma.$executeRaw`UPDATE dev_ticket_writers
    SET withdrawn_at = NULL, released_at = NULL, pr_head = NULL, shutdown = NULL,
        feedback_state = ${JSON.stringify(cleanFeedback)}::jsonb
    WHERE id = ${writerId}::uuid`
  await prisma.devThreadLink.update({ where: { id: writerId }, data: { state: 'idle' } })
  await prisma.agentTicketWork.update({
    where: { id: workId }, data: { pullRequestUrl: null, lastPrState: null, lastChecks: Prisma.DbNull },
  })
}
