import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { DEV_SECTION_SCOPE, prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { readContextView } from '../../src/run/execute/context-state-store.js'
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
  // Search reaches the first projection. Fail its final source recheck after
  // retaining block evidence but before the loop can write a crash snapshot.
  let unavailable = false
  const prisma = h.prisma.$extends({ query: { run: { async findUnique({ args, query }) {
    if (kind !== 'search' && args.where.id === source.runId && args.select?.contextView && (await run()).status === 'running') {
      unavailable = true
    }
    return query(args)
  } }, runContextEvidence: { async create({ args, query }) {
    const row = await query(args)
    if (kind === 'search' && args.data.runId === reply.runId) unavailable = true
    return row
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
  assert.equal(deferred.contextViewRevision, 0)
  assert.ok(deferred.setupRetryAt)
  assert.deepEqual(deferred.setupRetryAt, deferred.startedAt)
  assert.equal(deferred.continuationOfRunId, source.runId)
  assert.equal(h.requests.length, 0)

  // Admit the handed-back run, then lose authority again before claiming it.
  // A successful return here would acknowledge the only job that can resume the reply.
  let checks = 0
  const intermittent: HumanAuthorityAdmission['prepare'] = async (scope, options) => {
    if (++checks === 2) return { decision: { status: 'unavailable' } }
    return real.prepare(scope, options)
  }
  const retryAdmission: HumanAuthorityAdmission = Object.assign((scope: Parameters<typeof real>[0]) => real(scope),
    { prepare: intermittent, consume: real.consume })
  await assert.rejects(h.executeRunJob({ ...h.pipeline.deps, humanAuthorityAdmission: retryAdmission },
    structuredClone(reply.payload), { attempt: 2, maxAttempts: 3 }),
  error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  assert.equal(checks, 2)
  const unclaimed = await run()
  assert.equal(unclaimed.status, 'running')
  assert.equal(unclaimed.executorToken, null)
  assert.deepEqual(unclaimed.startedAt, deferred.startedAt)
  assert.deepEqual(unclaimed.setupRetryAt, deferred.startedAt)
  assert.equal(h.requests.length, 0)

  if (kind === 'dev') {
    const { resolveDisclosureViewer, withRunSourceAccess } = await import('../../src/run/execute/disclosure-viewer.js')
    let expired = false
    const consume: HumanAuthorityAdmission['consume'] = async (...args) =>
      expired ? { status: 'expired' } : real.consume(...args)
    const reader = await prepareActorHumanAuthority(Object.assign((scope: Parameters<typeof real>[0]) => real(scope),
      { prepare: real.prepare, consume }), reply.payload.actorContext)
    assert.ok(reader.actorContext)
    const viewer = await resolveDisclosureViewer(h.prisma, { actorContext: reader.actorContext },
      room.organizationId, room.teamId)
    assert.equal(viewer.kind, 'user')
    expired = true
    await assert.rejects(withRunSourceAccess(h.prisma, viewer, [{ scopeType: DEV_SECTION_SCOPE, scopeId: room.teamId }]),
      error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  }
  await h.executeRunJob(h.pipeline.deps, reply.payload, { attempt: 3, maxAttempts: 3 })
  const completed = await run()
  assert.equal(completed.status, 'completed')
  assert.equal(completed.setupRetryAt, null)
  assert.equal(completed.continuationOfRunId, source.runId)
  assert.equal(h.requests.length, 1)
  assert.match(h.requests[0]!, /Opening the quarter/)
  if (kind === 'dev') assert.ok(await h.prisma.runBasisScope.findFirst({ where: {
    runId: reply.runId, scopeType: DEV_SECTION_SCOPE, scopeId: room.teamId,
  } }))
  if (kind === 'search') {
    const view = await readContextView(h.prisma, reply.runId)
    assert.ok(view?.investigations)
    assert.ok(view.investigations.inherited.includes(source.messageId))
    assert.ok(view.investigations.receipts.some(r => r.questionId === source.messageId))
  }
  await h.deliver(reply.runId)
}
