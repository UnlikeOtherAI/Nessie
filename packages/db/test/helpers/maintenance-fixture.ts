import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'
import { createAuthControlAdmitter, createTeamScopeAdmitter, disconnectControlPools, disconnectPrismaClient,
  getAuthControl, getDispatchControl, getPrismaClient, withAdmittedTeamScope, type AuthControlAdmission,
  type TeamScopeAdmission, reserveModelSubscriptionCredentialMint,
  publishModelSubscriptionCredentialMint } from '../../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; metadata maintenance cannot skip.`)
  return value
}
const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
type Target = { receiptId: string; fence: string; nonce: string; workerBootId: string;
  organizationId: string; teamId: string; sourceVariant: string }
export type MaintenanceProof = Readonly<{ kind: 'sweep'; receiptId: string; fence: string; nonce: string;
  workerBootId: string; workerBootToken: string }>

export const createMaintenanceFixture = async (options: { uoaIdentity?: boolean } = {}) => {
  const runtime = new URL(required('DATABASE_URL')), migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: options.uoaIdentity
    ? { externalOrgId: randomUUID() } : { name: `Maintenance ${randomUUID()}` } })
  const humans = await Promise.all([0, 1].map(() => fixture.user.create({ data: options.uoaIdentity
    ? { uoaSub: randomUUID() }
    : { email: `${randomUUID()}@metadata-maintenance.invalid`, displayName: 'Local fixture' } })))
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: {
    organizationId: org.id, ...(options.uoaIdentity
      ? { externalOrgId: org.externalOrgId, externalTeamId: randomUUID() } : { name }) } })))
  const identity = (proof: number) => ({ human: humans[proof === 1 ? 1 : 0]!, team: teams[proof === 2 ? 1 : 0]! })
  const sessions = await Promise.all([0, 1, 2].map((proof) => {
    const { human, team } = identity(proof)
    return fixture.authSession.create({ data: { id: randomUUID(), userId: human.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
  }))
  for (const proof of [0, 1, 2]) {
    const { human, team } = identity(proof)
    await fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings
      (session_id,scope_generation,principal_id,subject_version,organization_id,team_id,provider_id,evidence_digest,
       expires_at,external_org_id,external_team_id,uoa_subject,uoa_token_version)
      VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,$5,$6,now()+interval '1 hour',$7,$8,$9,$10)`,
    sessions[proof]!.id, human.id, org.id, team.id, options.uoaIdentity ? 'fixture-uoa' : 'local-fixture',
    'b'.repeat(64), org.externalOrgId, team.externalTeamId, human.uoaSub, options.uoaIdentity ? 7 : null)
  }
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.ok(proof === 0 || proof === 1 || proof === 2)
    const { human, team } = identity(proof)
    return { organizationId: org.id, teamId: team.id, principalId: human.id, principalKind: 'user',
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: sessions[proof]!.id, authorityFence: '0',
      externalOrganizationId: org.externalOrgId, externalTeamId: team.externalTeamId, expiresAt: Date.now() + 30_000 }
  } })
  const scoped = async <T>(proof: number, body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(proof), async () => await body())
  const db = getPrismaClient({ connectionLimit: 1 }), broker = getDispatchControl()
  const startup = Symbol('private fixture deployment'), bootProof = Symbol('private fixture boot')
  const audience = required('NESSIE_SCOPE_AUDIENCE'), token = randomBytes(32).toString('hex'), worker = randomUUID()
  let boot: { id: string; generation: number; expiresAt: number } | undefined
  const originalTargets = new Map<object, Target>()
  const availableTargets = new Map<string, Target>()
  type OriginalJob = Target & { id: string; attempt: number; leaseUntil: string }
  const originalJobs = new Map<object, OriginalJob>()
  const controls = createAuthControlAdmitter({ verify: async (proof): Promise<AuthControlAdmission> => {
    if (proof === startup) return { kind: 'deployment_service', issuerId: 'nessie.deployment.service.v1',
      evidenceDigest: digest(audience), expiresAt: Date.now() + 30_000 }
    assert.ok(boot)
    if (proof === bootProof) return { kind: 'worker_boot', issuerId: 'dispatch', authorityRef: boot.id,
      authorityFence: String(boot.generation), principalId: worker, evidenceDigest: digest(token),
      expiresAt: Math.min(boot.expiresAt, Date.now() + 30_000) }
    const job = proof && typeof proof === 'object' ? originalJobs.get(proof) : undefined
    if (job) return { kind: 'job_receipt', issuerId: 'dispatch', authorityRef: job.receiptId,
      authorityFence: job.fence, organizationId: job.organizationId, teamId: job.teamId,
      principalId: humans[0]!.id, subjectVersion: '0', evidenceDigest: digest(job.nonce),
      expiresAt: Math.min(boot.expiresAt, Date.parse(job.leaseUntil), Date.now()+30_000) }
    const target = proof && typeof proof === 'object' ? originalTargets.get(proof) : undefined
    assert.ok(target, 'Only the original reply registered by this fixture can be admitted.')
    return { kind: 'sweep_receipt', issuerId: 'dispatch', authorityRef: target.receiptId, authorityFence: target.fence,
      organizationId: target.organizationId, teamId: target.teamId, principalId: worker, subjectVersion: '0',
      evidenceDigest: digest(target.nonce), expiresAt: Math.min(boot.expiresAt, Date.now() + 30_000) }
  } })
  boot = await broker.registerWorkerBoot(await controls.admit(startup), {
    workerInstanceId: worker, token,
  }) as typeof boot
  assert.ok(boot)
  const claim = async (kind: string, key: string, ttlSeconds = 120) => {
    boot = await broker.heartbeatWorkerBoot(await controls.admit(bootProof), {
      workerBootId: boot!.id, workerBootToken: token,
    }) as typeof boot
    assert.ok(boot)
    const targets = await broker.claimSweepPage(await controls.admit(bootProof), {
      workerBootId: boot.id, workerBootToken: token, kind, ttlSeconds,
    }) as Target[]
    for (const target of targets) availableTargets.set(target.receiptId, target)
    const own = await fixture.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM security.sweep_claim_receipts
      WHERE organization_id=$1::uuid AND kind=$2 AND target_key=$3 AND worker_boot_id=$4::uuid
       AND settled_at IS NULL ORDER BY issued_at DESC LIMIT 1`, org.id, kind, key, boot.id)
    const target = own[0] ? availableTargets.get(own[0].id) : undefined
    assert.ok(target, `Owned ${kind} target must be claimed.`)
    assert.equal(target.organizationId, org.id)
    const proof: MaintenanceProof = Object.freeze({ kind: 'sweep', receiptId: target.receiptId, fence: target.fence,
      nonce: target.nonce, workerBootId: boot.id, workerBootToken: token })
    originalTargets.set(proof, target)
    assert.equal(await broker.admitCurrentSweepClaim(await controls.admit(proof), { ...proof }), true)
    return { proof, cap: () => controls.admit(proof), target,
      settle: async () => broker.settleSweepClaim(await controls.admit(bootProof), { ...proof }) }
  }
  const claimJob = async (id: string, topic = 'run.execute', ttlSeconds = 120) => {
    boot = await broker.heartbeatWorkerBoot(await controls.admit(bootProof), {
      workerBootId: boot!.id, workerBootToken: token,
    }) as typeof boot
    assert.ok(boot)
    const job = await broker.claimNextJob(await controls.admit(bootProof), {
      workerBootId: boot.id, workerBootToken: token, topic, ttlSeconds,
    }) as OriginalJob | null
    assert.ok(job && job.id === id && job.organizationId === org.id,
      `The actual owned job must be claimed: ${JSON.stringify({ keys: job ? Object.keys(job) : [],
        idMatches: job?.id === id, organizationMatches: job?.organizationId === org.id })}`)
    const proof = Object.freeze({ kind: 'job', receiptId: job.receiptId, fence: job.fence,
      nonce: job.nonce, workerBootId: boot.id, workerBootToken: token })
    originalJobs.set(proof, job)
    assert.equal(await broker.admitCurrentClaim(await controls.admit(proof), { ...proof }), true)
    const credential = createAuthControlAdmitter({ verify: async (value): Promise<AuthControlAdmission> => {
      assert.equal(value, proof)
      return { kind: 'credential_bearer', issuerId: 'dispatch', evidenceDigest: digest(job.nonce),
        expiresAt: Math.min(boot!.expiresAt, Date.parse(job.leaseUntil), Date.now()+30_000) }
    } })
    const jobAdmitter = createTeamScopeAdmitter({ verify: async (value) => {
      assert.equal(value, proof)
      const authority = await getAuthControl().resolveJobAuthority(await credential.admit(proof), { ...proof })
      assert.ok(authority && typeof authority === 'object')
      // AUTH projects the original source before confirmation. A new scope
      // needs a fresh admission of that same receipt, as the runtime does.
      const confirmed = await controls.admit(proof)
      assert.equal(await broker.admitCurrentClaim(confirmed, { ...proof }), true)
      const current = authority as TeamScopeAdmission
      return { ...current, expiresAt: Math.min(current.expiresAt, confirmed.expiresAt) }
    } })
    return { proof, job, scope: () => jobAdmitter.admit(proof),
      scoped: async <T>(body: () => Promise<T>) => withAdmittedTeamScope(await jobAdmitter.admit(proof), body),
      settle: async () => broker.settleClaim(await controls.admit(bootProof), { ...proof,
        outcome: 'authority_revoked', delayMs: 0 }) }
  }
  const native = new Client({ connectionString: required('DISPATCH_CONTROL_DATABASE_URL') })
  await native.connect()
  return { fixture, db, broker, org, humans, teams, sessions, scoped, identity, claim, claimJob, native,
    close: async () => {
      // An expired native lease can leave a retryable job. Retire only this
      // fixture's original humans before the next fixture starts discovery.
      // Permanent origins/receipts and the real expired-source refusal stay intact.
      const errors: unknown[] = []
      try {
        await fixture.$executeRawUnsafe(`UPDATE public.auth_sessions
          SET revoked_at=COALESCE(revoked_at,clock_timestamp())
          WHERE id IN ($1::uuid,$2::uuid,$3::uuid) AND user_id IN ($4::uuid,$5::uuid)
           AND selected_organization_id=$6::uuid`,
        sessions[0]!.id, sessions[1]!.id, sessions[2]!.id, humans[0]!.id, humans[1]!.id, org.id)
      } catch (error) { errors.push(error) }
      for (const close of [() => native.end(), disconnectControlPools,
        disconnectPrismaClient, () => fixture.$disconnect()]) {
        try { await close() } catch (error) { errors.push(error) }
      }
      if (errors.length) throw errors[0]
    } }
}

export type MaintenanceFixture = Awaited<ReturnType<typeof createMaintenanceFixture>>

/** Test producer uses the real original reservation/publication path, never fixture bypass insertion. */
export const mintMaintenanceCredential = async (db: MaintenanceFixture['db'], subscriptionId: string) => {
  const subscription = await db.modelSubscription.findUniqueOrThrow({ where: { id: subscriptionId } })
  const reserved = await reserveModelSubscriptionCredentialMint(db,
    { subscriptionId, expectedEpoch: subscription.credentialEpoch })
  await db.$transaction(async (tx) => publishModelSubscriptionCredentialMint(tx,
    { reservationId: reserved.reservationId, expiresAt: null }))
  return db.modelSubscriptionCredential.findUniqueOrThrow({ where: { id: reserved.credentialId } })
}

export const preparePrivateMaintenanceHome = async (f: MaintenanceFixture, proof: number) =>
  f.scoped(proof, async () => {
  const { human, team } = f.identity(proof)
  const project = await f.db.project.create({ data: { organizationId: f.org.id, name: 'Private maintenance task' } })
  const agent = await f.db.agent.create({ data: { organizationId: f.org.id, ownerUserId: human.id,
    name: 'Private maintenance assistant', visibility: 'private', surfacePolicy: 'dm_only',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user' } })
  const channel = await f.db.channel.create({ data: { organizationId: f.org.id, teamId: team.id, projectId: project.id,
    label: 'Own maintenance room', slug: randomUUID(), type: 'dm', visibility: 'private',
    dmKey: `pa:${f.org.id}:${human.id}`, systemChannelType: 'personal_assistant' } })
  await f.db.channelMember.create({ data: { channelId: channel.id, userId: human.id } })
  await f.db.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id, principalUserId: human.id } })
  const thread = await f.db.thread.create({ data: { channelId: channel.id, agentId: agent.id } })
  const message = await f.db.message.create({ data: { threadId: thread.id, userId: human.id,
    role: 'user', content: 'Original private maintenance source' } })
  const run = await f.db.run.create({ data: { agentId: agent.id, threadId: thread.id, principalUserId: human.id } })
  return { project, agent, channel, thread, message, run }
})
