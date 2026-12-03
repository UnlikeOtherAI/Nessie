import { createHash, randomUUID, sign } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { exchangeExecutorSessionViews, pollAuthorizedExecutorCommand, recordAuthorizedExecutorCommandReceipt, reportExecutorHeartbeat } from '@nessie/executor-manage'
import { canonicalExecutorJson, canonicalExecutorPayload, type ExecutorCodingSessionSummary, type ExecutorLocalMcpReport } from '@nessie/schemas'
import { pairKey } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import { LANE_SECRET } from './executor-lane-fixture.js'

export const signedTicketComputer = async (prisma: PrismaClient, executorId: string) => {
  const key = await pairKey(prisma, executorId)
  const executor = await prisma.executor.findUniqueOrThrow({
    where: { id: executorId }, select: { activeConnectionEpoch: true },
  })
  const identity = { connectionEpoch: executor.activeConnectionEpoch.toString(), executorId }
  const signature = (kind: string, payload: unknown) =>
    sign(null, Buffer.from(canonicalExecutorPayload(`nessie.executor.daemon.${kind}.v1`, payload)), key).toString('base64url')
  return {
    poll: () => {
      const data = { ...identity, observedAt: new Date().toISOString() }
      return pollAuthorizedExecutorCommand(prisma, LANE_SECRET, { ...data, signature: signature('poll', data) })
    },
    receipt: (commandId: string, state: 'accepted' | 'started' | 'result_acknowledged', result?: Record<string, unknown>) => {
      const receipt = { commandId, occurredAt: new Date().toISOString(), state,
        ...(result ? { resultDigest: `sha256:${createHash('sha256').update(canonicalExecutorJson(result)).digest('hex')}` } : {}) }
      const data = { ...identity, receipt }
      return recordAuthorizedExecutorCommandReceipt(prisma, LANE_SECRET, { ...data, result, signature: signature('receipt', data) })
    },
    inventory: (sessions: ExecutorCodingSessionSummary[], pageAt?: Date, now = new Date(), scanStartedAt?: Date) => {
      const data = { ...identity, observedAt: now.toISOString(), frames: [], sessions,
        ...(pageAt ? { inventory: { id: randomUUID(), observedAt: pageAt.toISOString(), complete: false,
          ...(scanStartedAt ? { scanStartedAt: scanStartedAt.toISOString(), verifiedScanComplete: true } : {}),
        } } : {}) }
      return exchangeExecutorSessionViews(prisma, LANE_SECRET, { ...data, signature: signature('session_view', data) }, now)
    },
    report: (localMcp: ExecutorLocalMcpReport, now = new Date()) => {
      const data = { ...identity, localMcp, observedAt: now.toISOString() }
      return reportExecutorHeartbeat(prisma, { ...data, signature: signature('heartbeat', data) }, now, LANE_SECRET)
    },
  }
}
