import assert from 'node:assert/strict'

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

  await setFb(cleanFeedback)
  await prisma.agentTicketWork.update({
    where: { id: workId }, data: { pullRequestUrl: null, lastPrState: null, lastChecks: Prisma.DbNull },
  })
}
