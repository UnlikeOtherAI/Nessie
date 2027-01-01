import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import type { TicketWriter } from '../../src/run/dev-ticket-writer.js'

type Transfer = NonNullable<TicketWriter['intent']['transfer']>

// An old Computer passed the PR to a second Computer. Its first session ended
// before the rule changed, then another session there finished the same PR.
export async function withTransferChain(db: PrismaClient, writer: TicketWriter, link: DevThreadLink,
  first: Transfer, runId: string, createdAt: Date, setSuccessor: (proof: Transfer) => Promise<unknown>,
  inspect: () => Promise<{ archiveOnly?: boolean; statusOnly: boolean } | undefined>, settle: () => Promise<unknown>) {
  const { organizationId, projectId, taskId, teamId, agentId, workId } = writer
  const id = randomUUID()
  const threadId = randomUUID()
  const scope = { id, organizationId, teamId, projectId, taskId, agentId, requestKey: randomUUID() }
  const transfer = { ...first, from: id, head: 'b'.repeat(40) }
  await db.devThreadLink.create({ data: { ...scope, environmentId: link.environmentId,
    remoteProjectId: link.remoteProjectId, threadId, runId, requestDigest: 'intermediate', role: 'implementer',
    state: 'closed', credentialDigest: link.credentialDigest, title: 'Previous writer', fencedAt: createdAt,
    lastCheckedAt: new Date(+createdAt - 1) } })
  try {
    await db.devTicketWriter.create({ data: { ...scope, workId, machineId: writer.machineId,
      sessionId: threadId, source: 't3', assignmentRevision: writer.assignmentRevision,
      generation: writer.generation, branch: writer.branch, lastRunId: randomUUID(), worktree: '/wt/earlier',
      prNumber: first.number, prHead: transfer.head, prAttemptAt: createdAt,
      intent: { ...writer.intent, transfer: first } as Prisma.InputJsonValue,
      createdAt, withdrawnAt: createdAt, releasedAt: createdAt } })
    await setSuccessor(transfer)
    assert.equal(await inspect(), undefined, 'no intermediate archive receipt')
    await db.devTicketWriter.update({ where: { id }, data: { shutdown: { threadId, archived: true } } })
    await setSuccessor({ ...transfer, head: 'c'.repeat(40) })
    assert.equal(await inspect(), undefined, 'wrong intermediate head')
    await setSuccessor({ ...transfer, marker: id })
    assert.equal(await inspect(), undefined, 'replacement changed the original marker')
    await setSuccessor(transfer)
    await db.devThreadLink.update({ where: { id }, data: { credentialDigest: 'changed' } })
    assert.equal(await inspect(), undefined, 'destination credential changed')
    await assert.rejects(settle(), /No authority over this archived session/)
    await db.devThreadLink.update({ where: { id }, data: { credentialDigest: link.credentialDigest } })
    const visible = await inspect()
    assert.ok(visible?.archiveOnly && visible.statusOnly)
    return await settle()
  } finally {
    await db.devTicketWriter.deleteMany({ where: { id } })
    await db.devThreadLink.deleteMany({ where: { id } })
    await setSuccessor(first)
  }
}
