import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { assertRunAdmission, captureRunAuthorityOrigin } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { buildMailboxActorContext } from '../src/control/mailbox-actor-context.js'
import { createNestedRunAuthority } from '../src/run/execute/nested-manual-authority.js'
import { localFixtureAdmission } from './local-human-authority.js'

export const admitSponsoredChild = async (prisma: PrismaClient, parent: { id: string; threadId: string }, scope: {
  organizationId: string; teamId: string; subject: string; root: string
}) => {
  const agent = await prisma.agent.create({ data: {
    name: `Delegated reader ${randomUUID()}`, organizationId: scope.organizationId, teamId: scope.teamId,
  } })
  const project = await prisma.project.create({ data: {
    name: 'Delegated assignment', organizationId: scope.organizationId, teamId: scope.teamId,
  } })
  const channel = await prisma.channel.create({ data: {
    label: 'Delegated assignment', slug: randomUUID(), organizationId: scope.organizationId,
    projectId: project.id, teamId: scope.teamId,
  } })
  await prisma.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id } })
  const { id: threadId } = await prisma.thread.create({ data: { channelId: channel.id } })
  const actor = buildMailboxActorContext({
    actorId: agent.id, actorType: 'agent', targetAgentId: agent.id,
    channelId: channel.id, organizationId: scope.organizationId, projectId: project.id, teamId: scope.teamId, threadId,
  })
  const child = await prisma.run.create({ data: { agentId: agent.id, threadId, launchParentRunId: parent.id } })
  const retry = await prisma.run.create({ data: { agentId: agent.id, threadId, continuationOfRunId: child.id } })
  const deps = { prisma, humanAuthorityAdmission: localFixtureAdmission(prisma) }
  let occurrence: string | undefined
  for (const run of [child, retry]) {
    await captureRunAuthorityOrigin(prisma, run.id, actor)
    await assertRunAdmission(prisma, { runId: run.id, agentId: agent.id, threadId })
    const [proof] = await prisma.$queryRaw<Array<{ subject: string; occurrence: string; root: string }>>`
      SELECT nested_lineage->>'responsibleSubject' AS subject, nested_lineage->>'deliveryId' AS occurrence,
        nested_lineage->>'rootDeliveryId' AS root FROM independent_run_admission_receipts WHERE run_id = ${run.id}::uuid`
    assert.ok(proof?.occurrence)
    assert.notEqual(proof.occurrence, scope.root)
    assert.deepEqual(proof, { subject: scope.subject, root: scope.root, occurrence: occurrence ?? proof.occurrence })
    occurrence = proof.occurrence
  }
  const current = async () => {
    for (const run of [child, retry]) {
      assert.deepEqual(await createNestedRunAuthority(deps, actor, run.id)(), { status: 'machine' })
    }
  }
  const denied = async (reason: RegExp) => {
    for (const run of [child, retry]) {
      await assert.rejects(createNestedRunAuthority(deps, actor, run.id)(), reason)
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).startedAt, null)
    }
  }
  return { current, denied, child, retry, actor }
}

export const checkSponsoredChild = async (...args: Parameters<typeof admitSponsoredChild>) => {
  const checks = await admitSponsoredChild(...args)
  await checks.current()
  return checks.denied
}
