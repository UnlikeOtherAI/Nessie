import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { createAuthControlAdmitter, getAuthControl, getDispatchControl } from '@nessie/db'
import { createWorkerTeamAuthorityRuntime, freshTeamAuthority, withTeamAuthority, type TeamAdmission, type WorkerTeamClaimProof } from '@nessie/runtime'

import type { rememberCallbackFixture } from './remember-callback-fixture.js'

/** Actual AUTH source capture and dispatch claim; offline seeding contains no fabricated identity/receipt. */
export const rememberJobFixture = async (f: Awaited<ReturnType<typeof rememberCallbackFixture>>, ttlSeconds = 120,
  issuer?: TeamAdmission) => {
  const capture = async () => {
    const trigger = await f.prisma.agentTrigger.create({ data: { organizationId: f.ids.org,
      agentId: f.ids.agent, type: 'interval' } })
    const captured = await getAuthControl().captureSourceAuthority((await freshTeamAuthority()).control,
      { kind: 'agent_trigger', sourceId: trigger.id, sourceGeneration: trigger.sourceAuthorityGeneration.toString() }) as {
        id: string; fence: string; authorizerUserId: string
      }
    assert.ok(captured.id && captured.fence && captured.authorizerUserId === f.ids.user)
    return { trigger, captured }
  }
  const source = issuer ? await withTeamAuthority(issuer, capture) : await f.scope(capture)
  const topic = `learning-callback:${randomUUID()}`
  const queued = await f.fixture.queueJob.create({ data: { organizationId: f.ids.org, teamId: f.ids.team,
    isolationState: 'active', dataKind: 'TEAM_CONTENT_JOB', topic, payload: {},
    authorizerUserId: f.ids.user, sourceAuthorityKind: 'agent_trigger', sourceAuthorityRef: source.captured.id,
    sourceAuthorityFence: source.captured.fence } })
  // Match the production SQL producer's database clock across the two fixture machines.
  await f.offline.query('UPDATE public.queue_jobs SET enqueued_at=clock_timestamp()-interval \'1 second\' WHERE id=$1',
    [queued.id])
  const digest = (value: string) => createHash('sha256').update(value).digest('hex')
  const workerId = randomUUID(), token = randomBytes(32).toString('hex')
  const deployment = await createAuthControlAdmitter({ verify: async () => ({ kind: 'deployment_service',
    issuerId: 'nessie.deployment.service.v1', evidenceDigest: digest(process.env.NESSIE_SCOPE_AUDIENCE!),
    expiresAt: Date.now() + 30_000 }) }).admit(Symbol('private deployment fixture'))
  const broker = getDispatchControl()
  const boot = await broker.registerWorkerBoot(deployment, { workerInstanceId: workerId, token }) as {
    id: string; generation: number; expiresAt: number
  }
  assert.ok(boot.id)
  const bootControl = createAuthControlAdmitter({ verify: async () => ({ kind: 'worker_boot', issuerId: 'dispatch',
    authorityRef: boot.id, authorityFence: String(boot.generation), principalId: workerId,
    evidenceDigest: digest(token), expiresAt: Math.min(Date.now() + 30_000, boot.expiresAt) }) })
  const claim = async (leaseSeconds = ttlSeconds) => {
    const state = (await f.offline.query(`SELECT q.isolation_state,q.data_kind,q.status,
      q.enqueued_at<=clock_timestamp() AS due,
      security.configured_source_metadata(g.source_kind,g.source_ref)->>'active' AS native_active,
      security.source_authority_active(g.id,g.grant_fence,g.organization_id,g.team_id,g.principal_kind,
        g.principal_id,g.subject_version::text) AS source_active FROM public.queue_jobs q
      JOIN security.source_authority_grants g ON g.id=q.source_authority_ref WHERE q.id=$1`, [queued.id])).rows[0]
    assert.equal(state?.source_active, true, `Original configured source must be active: ${JSON.stringify(state)}`)
    assert.equal(state?.isolation_state, 'active')
    assert.equal(state?.data_kind, 'TEAM_CONTENT_JOB')
    assert.equal(state?.due, true)
    const job = await broker.claimNextJob(await bootControl.admit(Symbol('private boot fixture')), {
      workerBootId: boot.id, workerBootToken: token, topic, ttlSeconds: leaseSeconds,
    }) as { id: string; receiptId: string; fence: string; nonce: string } | null
    assert.ok(job && job.id === queued.id, JSON.stringify({ found: Boolean(job),
      sameOriginalJob: job?.id === queued.id, keys: job ? Object.keys(job) : [], state }))
    const proof: WorkerTeamClaimProof = Object.freeze({ kind: 'job', receiptId: job.receiptId, fence: job.fence,
      nonce: job.nonce, workerBootId: boot.id, workerBootToken: token })
    return { proof, authority: await createWorkerTeamAuthorityRuntime(f.liveDeps).authorizeClaim(proof) }
  }
  const original = await claim()
  return { ...original, source, queued, claim }
}
