import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { DecisionModelClient } from '@nessie/runtime'
import { executeSalesClassification } from '../../src/control/sales-lifecycle/evaluate.js'
import { enqueueDueSalesClassifications, SALES_TOPIC } from '../../src/control/sales-lifecycle/queue.js'
import { withWorkerMetaChannel } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a queued SMS judgment applies under live authority and loses races to corrections and grant revocation', async () => {
  await withWorkerMetaChannel(async ({ prisma, teamId, organizationId, memberId }) => {
    const agent = await prisma.agent.create({ data: { organizationId, teamId, name: 'Lifecycle test',
      agentKind: 'shared', visibility: 'team', ownerUserId: memberId } })
    const endpoint = await prisma.commsEndpoint.create({ data: { teamId, organizationId, provider: 'sms',
      externalAccountId: randomUUID(), address: '+12025550100', label: 'Sales', status: 'active',
      grants: { create: { userId: memberId, role: 'manager', grantedByUserId: memberId } },
      agentAccess: { create: { organizationId, agentId: agent.id, mode: 'draft', grantedByUserId: memberId } } } })
    const address = '+12025550101'
    const stream = await prisma.commsStream.create({ data: { endpointId: endpoint.id, externalStreamId: address,
      customerAddress: address } })
    const conversation = await prisma.commsConversation.create({ data: { organizationId, topic: 'SMS',
      awaitingFirstReply: true, streams: { create: { streamId: stream.id } } } })
    const rel = () => prisma.salesRelationship.findFirstOrThrow({ where: { teamId, endpointId: endpoint.id, address } })
    const message = 'Can you send the quote?'
    const inbound = () => prisma.$executeRaw`INSERT INTO comms_messages
      (id, conversation_id, stream_id, provider_message_id, kind, body, occurred_at,
       sales_inbound_kind, sales_participant, sales_transport_at)
      VALUES (gen_random_uuid(), ${conversation.id}::uuid, ${stream.id}::uuid, ${randomUUID()}, 'inbound',
        ${message}, now(), 'customer', ${address}, now())`
    const jobs: string[] = []
    const next = async () => {
      await enqueueDueSalesClassifications(prisma, teamId)
      const row = await prisma.queueJob.findFirstOrThrow({ where: { topic: SALES_TOPIC,
        payload: { path: ['relationshipId'], equals: (await rel()).id }, id: { notIn: jobs } } })
      jobs.push(row.id)
      return row
    }
    let during: (() => Promise<void>) | undefined
    const seen: unknown[] = []
    const client: DecisionModelClient = { evaluate: async ({ state, questions, usage }) => {
      seen.push(state)
      assert.equal(usage.teamId, teamId)
      assert.equal(usage.userId, memberId)
      assert.equal(usage.agentId, agent.id)
      await during?.()
      return { stage: { type: 'choice', choice: 'prospect', probabilities:
        Object.fromEntries(Object.keys(questions.stage!.criteria).map(key => [key, key === 'prospect' ? 1 : 0])) } }
    } }
    const execute = (job: Awaited<ReturnType<typeof next>>) =>
      executeSalesClassification({ prisma, decisionClient: client }, job.payload, job.id)
    try {
      const old = await next()
      await inbound()
      const admitted = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } })
      assert.equal(admitted.awaitingFirstReply, false)
      await execute(old)
      assert.equal(seen.length, 0)
      const current = await next()
      await execute(current)
      assert.deepEqual(seen, [{ currentStage: 'uncontacted', rulesVersion: 0, customerMessage: message }])
      assert.equal((await rel()).stage, 'prospect')
      await execute(current)
      assert.equal(seen.length, 1)
      const evidenceRows = await prisma.$queryRaw<Array<{count: number}>>`SELECT count(*)::int AS count
        FROM sales_relationship_evidence_endpoints WHERE relationship_id = ${(await rel()).id}::uuid
        AND endpoint_id = ${endpoint.id}::uuid`
      assert.equal(evidenceRows[0]?.count, 1)
      await inbound()
      during = async () => {
        await prisma.$transaction(async tx => {
          await tx.team.update({ where: { id: teamId }, data: { salesRulesVersion: { increment: 1 } } })
          await tx.salesRelationship.updateMany({ where: { teamId }, data: {
            generation: { increment: 1 }, evaluateAfter: new Date() } })
        })
      }
      await execute(await next())
      assert.ok((await rel()).evaluateAfter)
      during = undefined
      await execute(await next())
      assert.deepEqual(seen.at(-1), { currentStage: 'prospect', rulesVersion: 1, customerMessage: message })
      assert.equal((await rel()).evaluatedRulesVersion, 1)
      await inbound()
      const retryJob = await next()
      await executeSalesClassification({ prisma, decisionClient: {
        evaluate: async () => { throw new Error('Temporary test outage') },
      } }, retryJob.payload, retryJob.id)
      assert.ok((await rel()).evaluateAfter!.getTime() > Date.now())
      assert.equal((await rel()).stage, 'prospect')
      // A newer inbound supersedes the delayed retry without waiting for it.
      await inbound()
      during = async () => {
        await prisma.salesRelationship.update({ where: { id: (await rel()).id },
          data: { stage: 'client', generation: { increment: 1 }, evaluateAfter: null } })
      }
      await execute(await next())
      assert.equal((await rel()).stage, 'client')
      const release = await rel()
      await prisma.$executeRaw`INSERT INTO sales_classification_attempts
        (id, team_id, relationship_id, generation, rules_version, queued_at, dispatched_at, completed_at, outcome)
        SELECT gen_random_uuid(), ${teamId}::uuid, ${release.id}::uuid, 1, 0, now(), now(), now(), 'abstained'
        FROM generate_series(1, 12)`
      await inbound()
      const calls = seen.length
      await execute(await next())
      assert.equal(seen.length, calls)
      assert.ok((await rel()).evaluateAfter!.getTime() > Date.now())
      // Remove only this test's injected historical dispatches.
      await prisma.$executeRaw`DELETE FROM sales_classification_attempts
        WHERE relationship_id = ${release.id}::uuid AND outcome = 'abstained' AND model IS NULL`
      await inbound()
      during = async () => {
        await prisma.commsEndpointAgentAccess.deleteMany({ where: { endpointId: endpoint.id } })
        await prisma.salesRelationship.update({ where: { id: release.id }, data: { stageConfirmed: false } })
      }
      await execute(await next())
      assert.equal((await rel()).stage, 'client')
      assert.equal((await rel()).stageConfirmed, false, 'a revoked evaluation cannot publish the previous mark')
      assert.equal((await rel()).evaluateAfter, null)
    } finally {
      await prisma.queueJob.deleteMany({ where: { id: { in: jobs } } })
      await prisma.commsConversation.delete({ where: { id: conversation.id } })
      await prisma.commsEndpoint.delete({ where: { id: endpoint.id } })
      await prisma.agent.delete({ where: { id: agent.id } })
    }
  })
})
