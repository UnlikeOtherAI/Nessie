import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { PrismaClient } from '@prisma/client'
import { pinnedFetch } from '@nessie/runtime'
import { LiveVerificationEvalSchema, type LiveVerificationTarget } from '@nessie/schemas'

import { isLiveVerificationCheckStatus, liveVerificationSandboxWhere, readTicketVerification } from './ticket-live-verification-state.js'
import { projectOwningTeamId } from './project-structure.js'
import { lockTicketForWork } from './ticket-work-lock.js'

const challengeHash = (key: string) => createHash('sha256').update(key).digest('hex')

export async function executeSandboxTicketEval(prisma: PrismaClient, input: {
  target: LiveVerificationTarget
  taskId: string
  teamId: string
  projectId: string
  evalId: string
  evalRevision: number
  targetRevision: number
  deployedSha: string
}, transport = pinnedFetch) {
  const key = randomBytes(32).toString('base64url')
  const { target, ...scope } = input
  const challenge = await prisma.liveVerificationChallenge.create({ data: {
    ...scope, keyHash: challengeHash(key), expiresAt: new Date(Date.now() + 30_000), scratchId: randomUUID(),
  } })
  const expired = await prisma.liveVerificationChallenge.findMany({
    where: { expiresAt: { lt: new Date(Date.now() - 60_000) } },
    select: { keyHash: true }, orderBy: { expiresAt: 'asc' }, take: 30,
  })
  if (expired.length) await prisma.liveVerificationChallenge.deleteMany({
    where: { keyHash: { in: expired.map(item => item.keyHash) } },
  })

  try {
    const response = await transport(new URL(target.url + '/api/v1/tasks/live-verification/sandbox-ticket'), {
      method: 'POST', headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8_000),
    })
    await response.body?.cancel()
    const completed = await prisma.liveVerificationChallenge.findUnique({
      where: { keyHash: challenge.keyHash }, select: { finishedAt: true },
    })
    if (response.status === 423 && response.headers.get('x-nessie-sandbox') === 'busy') {
      return null
    }
    if (response.status === 204 && response.headers.get('x-nessie-source-revision') === input.deployedSha
      && completed?.finishedAt) {
      return { outcome: 'passed' as const, detail: `Created and archived scratch ticket ${challenge.scratchId} in the verification sandbox.` }
    }
    return { outcome: 'failed' as const, detail: `Sandbox check returned HTTP ${response.status} without a matching archived-ticket receipt.` }
  } catch {
    return { outcome: 'failed' as const, detail: 'The deployed sandbox endpoint did not return a readable response.' }
  }
}

export async function runSandboxTicketChallenge(prisma: PrismaClient, key: string, revision: string | null) {
  if (!revision || !/^[A-Za-z0-9_-]{43}$/u.test(key)) return false
  const keyHash = challengeHash(key)
  // One HTTP request has eight seconds. Drop every lock before backing off.
  const deadline = Date.now() + 6_000
  for (const pause of [0, 50, 150, 350]) {
    if (pause) await delay(pause)
    const budget = deadline - Date.now()
    if (budget < 1_500) break
    try {
      const result = await attemptChallenge(prisma, keyHash, revision, budget)
      if (result !== 'busy') return result
    } catch (error) {
      if (!error || typeof error !== 'object') throw error
      const { code, meta } = error as { code?: string; meta?: { code?: string } }
      // A pool wait or transaction deadline can expire before the lock timeout.
      // Replaying the same key reads finishedAt first if a commit did get through.
      const lockConflict = code === 'P2010' && (meta?.code === '55P03' || meta?.code === '40P01')
      if (code !== 'P2028' && code !== 'P2034' && !lockConflict) throw error
    }
  }
  return 'busy' as const
}

async function attemptChallenge(prisma: PrismaClient, keyHash: string, revision: string, budget: number) {
  const maxWait = Math.min(500, Math.floor(budget / 4))
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT key_hash FROM live_verification_challenges WHERE key_hash = ${keyHash} FOR NO KEY UPDATE`
    const challenge = await tx.liveVerificationChallenge.findUnique({ where: { keyHash } })
    if (!challenge || challenge.deployedSha !== revision || challenge.expiresAt <= new Date()) return false
    if (challenge.finishedAt) return true
    await tx.$executeRaw`SET LOCAL lock_timeout = '750ms'`
    await lockTicketForWork(tx, challenge.taskId)
    const [locked] = await tx.$queryRaw<{ peer: string | null }[]>`
      SELECT public.lock_ticket_delivery_projects(${challenge.projectId}::uuid) AS peer`
    const ticket = await readTicketVerification(tx, challenge.taskId)
    const sandbox = ticket?.target?.sandbox
    if (!sandbox || ticket.projectId !== challenge.projectId
      || ticket.targetRevision !== challenge.targetRevision
      || ticket.liveVerificationRevision !== challenge.evalRevision
      || ticket.archivedAt || !isLiveVerificationCheckStatus(ticket)) return false
    const declaration = await tx.taskEval.findFirst({ where: { id: challenge.evalId, taskId: challenge.taskId },
      select: { liveVerification: true } })
    if (LiveVerificationEvalSchema.safeParse(declaration?.liveVerification).data?.method !== 'sandbox_ticket') return false
    // A missing or out-of-scope target is refused. Only a validated target can be busy.
    if (locked?.peer === null) {
      if (await projectOwningTeamId(tx, ticket.projectId) !== challenge.teamId) return false
      return 'busy' as const
    }
    if (sandbox.projectId !== locked?.peer) return false
    await tx.$queryRaw`SELECT id FROM boards WHERE id = ${sandbox.boardId}::uuid FOR SHARE`
    const board = await tx.board.findFirst({
      where: liveVerificationSandboxWhere(challenge.teamId, sandbox.projectId, sandbox.boardId),
      select: { id: true, projectId: true, organizationId: true },
    })
    if (!board || board.organizationId !== ticket.organizationId) return false
    await tx.task.create({ data: {
      id: challenge.scratchId, projectId: board.projectId, boardId: board.id,
      organizationId: board.organizationId, title: 'Live verification scratch ticket',
    } })
    const created = await tx.task.findUnique({ where: { id: challenge.scratchId },
      select: { boardId: true, projectId: true } })
    if (created?.boardId !== board.id || created.projectId !== board.projectId) {
      throw new Error('Sandbox scratch ticket was not created on the configured board')
    }
    const now = new Date()
    await tx.task.update({ where: { id: challenge.scratchId }, data: { archivedAt: now } })
    await tx.liveVerificationChallenge.update({ where: { keyHash }, data: { finishedAt: now } })
    return true
  }, { maxWait, timeout: budget - maxWait })
}
