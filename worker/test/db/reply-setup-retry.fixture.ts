import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { DEV_SECTION_SCOPE, type HumanAuthorityAdmission } from '@nessie/runtime'
import { HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { checkpointSearchEvidence } from '../checkpoint-search-evidence.fixture.js'
import type { OneOnOneHarness, OneOnOneRoom } from './one-on-one-run-fixture.js'

export const verifySetupRetry = async (
  h: OneOnOneHarness, room: OneOnOneRoom, source: Awaited<ReturnType<OneOnOneHarness['startRun']>>,
  kind: 'plain' | 'dev' | 'search',
) => {
  if (kind === 'search') await checkpointSearchEvidence(h.prisma, {
    actor: source.payload.actorContext, userId: room.people[0]!, questionId: source.messageId,
    runId: source.runId, threadId: room.threadId, channelId: room.channelId,
  })
  if (kind === 'dev') await h.prisma.runBasisScope.createMany({ skipDuplicates: true, data: [{
    organizationId: room.organizationId, runId: source.runId, scopeType: DEV_SECTION_SCOPE, scopeId: room.teamId,
  }] })
  const reply = await h.startRun(room, 'Please finish the comparison.')
  const run = () => h.prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })
  // Fail the real reader refresh only when setup reads the predecessor after executor pickup.
  let unavailable = false
  const prisma = h.prisma.$extends({ query: { run: { async findUnique({ args, query }) {
    if (args.where.id === source.runId && args.select?.contextView && (await run()).status === 'running') {
      unavailable = true
    }
    return query(args)
  } } } }) as unknown as PrismaClient
  const real = localFixtureAdmission(h.prisma)
  const prepare: HumanAuthorityAdmission['prepare'] = async (scope, options) => unavailable
    ? { decision: { status: 'unavailable' } } : real.prepare(scope, options)
  const admission: HumanAuthorityAdmission = Object.assign((scope: Parameters<typeof real>[0]) => real(scope),
    { prepare, consume: real.consume })
  h.script('The comparison is complete.')
  await assert.rejects(h.executeRunJob({ ...h.pipeline.deps, prisma, humanAuthorityAdmission: admission },
    structuredClone(reply.payload), { attempt: 1, maxAttempts: 3 }),
  error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  const deferred = await run()
  assert.equal(deferred.status, 'running')
  assert.equal(deferred.executorToken, null)
  assert.ok(deferred.setupRetryAt)
  assert.deepEqual(deferred.setupRetryAt, deferred.startedAt)
  assert.equal(deferred.continuationOfRunId, source.runId)
  assert.equal(h.requests.length, 0)

  await h.executeRunJob(h.pipeline.deps, reply.payload, { attempt: 2, maxAttempts: 3 })
  const completed = await run()
  assert.equal(completed.status, 'completed')
  assert.equal(completed.setupRetryAt, null)
  assert.equal(completed.continuationOfRunId, source.runId)
  assert.equal(h.requests.length, 1)
  assert.match(h.requests[0]!, /Opening the quarter/)
  if (kind === 'dev') assert.ok(await h.prisma.runBasisScope.findFirst({ where: {
    runId: reply.runId, scopeType: DEV_SECTION_SCOPE, scopeId: room.teamId,
  } }))
  await h.deliver(reply.runId)
}
