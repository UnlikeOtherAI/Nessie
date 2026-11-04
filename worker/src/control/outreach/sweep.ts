import { Prisma, type PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { startScheduledOutreachBatch } from '@nessie/team-admin'

import {
  OutreachStandingUnknown,
  outreachApproverIsMember,
  prepareOutreachAuthority,
  type PrepareOutreachAuthority,
} from './authority.js'
import { reviveDueOutreachBatches, reviveStalledOutreachBatches, settleHeldOutreachBatches } from './revive.js'

/**
 * The outreach sweep (docs/standards/outreach.md → "Lifecycle" and
 * "Delivery"): start each scheduled batch whose time has come, then the
 * revivals. A start is `startScheduledOutreachBatch`'s conditional move with
 * its first job in the same transaction, so N replicas start a batch once.
 */

export type OutreachSweepDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  prepareAuthority?: PrepareOutreachAuthority
}

const SCHEDULED_PER_PASS = 20

export const startDueOutreachBatches = async (deps: OutreachSweepDeps): Promise<number> => {
  const { prisma } = deps
  const due = await prisma.$queryRaw<Array<{ id: string; organizationId: string; teamId: string }>>(Prisma.sql`
    SELECT id, organization_id AS "organizationId", team_id AS "teamId" FROM outreach_batches
     WHERE status = 'approved' AND scheduled_for <= now()
     ORDER BY scheduled_for LIMIT ${SCHEDULED_PER_PASS}
  `)
  let started = 0
  for (const row of due) {
    // One batch that cannot be started must not stand in front of the rest on every pass.
    try {
      const batch = await prisma.outreachBatch.findUnique({ where: { id: row.id },
        select: { currentAuthority: true } })
      const epoch = batch?.currentAuthority ?? null
      const answer = await startScheduledOutreachBatch(prisma, row, row.id, async (userId) =>
        epoch !== null && epoch.userId === userId
          && outreachApproverIsMember(prisma, epoch, deps.prepareAuthority ?? prepareOutreachAuthority,
            deps.humanAuthorityAdmission))
      if (answer === 'started') started += 1
    } catch (error) {
      // No answer about the approver is not a "no": the batch waits for the next pass.
      if (!(error instanceof OutreachStandingUnknown)) {
        console.error(`[worker.outreach] scheduled batch ${row.id} was not started`, error)
      }
    }
  }
  return started
}

export const sweepOutreachBatches = async (deps: OutreachSweepDeps): Promise<void> => {
  await startDueOutreachBatches(deps)
  await reviveDueOutreachBatches(deps.prisma)
  await reviveStalledOutreachBatches(deps.prisma)
  await settleHeldOutreachBatches(deps.prisma)
}
