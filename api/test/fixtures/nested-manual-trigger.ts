import assert from 'node:assert/strict'
import { assertRunAdmission } from '@nessie/db'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { HumanAuthorityDeferredError } from '../../../worker/src/run/human-authority.js'
import { assertContributingRunAuthority } from '../../../worker/src/run/execute/nested-manual-authority.js'

export const admitManualTriggerChild = async (prisma: PrismaClient, parentRunId: string, scope: {
  organizationId: string; teamId: string; threadId: string; invoker: string; triggerId: string
}, humanAuthorityAdmission: HumanAuthorityAdmission) => {
  const agent = await prisma.agent.create({ data: {
    name: 'Delegated worker', organizationId: scope.organizationId, teamId: scope.teamId,
  } })
  const child = await prisma.run.create({ data: {
    threadId: scope.threadId, agentId: agent.id, launchParentRunId: parentRunId,
  } })
  await assertRunAdmission(prisma, { runId: child.id, agentId: agent.id, threadId: scope.threadId })
  const [lineage] = await prisma.$queryRaw<Array<{ subject: string; root: string }>>`
    SELECT nested_lineage->>'responsibleSubject' AS subject, nested_lineage->>'rootTriggerId' AS root
    FROM independent_run_admission_receipts WHERE run_id = ${child.id}::uuid`
  assert.deepEqual(lineage, { subject: scope.invoker, root: scope.triggerId })
  const recheck = () => assertContributingRunAuthority({ prisma, humanAuthorityAdmission }, child.id)
  await recheck()
  return async () => {
    await assert.rejects(recheck, (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied')
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: child.id } })).startedAt, null)
  }
}
