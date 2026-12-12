import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { recordRunAdmission } from '@nessie/db'
import { seedExplicitStartDelivery } from '../../db/test/explicit-start-fixture.js'

import type { LedgerAttribution } from '../src/ledger.js'
import { createLedgerIdentityService } from '../src/ledger-identity.js'
import { loadRunBillingOrigin } from '../src/run-billing-origin.js'
import { createNativeScopeRegistrarFromEnv } from '../src/uoa-native-budget-scopes.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('run billing origin survives replay and binds each child to its admitted root', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const uoaOrgId = `billing-org-${suffix}`
  const uoaTeamId = `billing-team-${suffix}`
  const owner = `billing-owner-${suffix}`
  const org = await prisma.organization.create({ data: { name: `Billing origin ${suffix}`, externalOrgId: uoaOrgId } })
  const person = await prisma.user.create({ data: {
    displayName: 'Billing owner', email: `${suffix}@example.test`, uoaSub: owner,
  } })
  const jobIds: string[] = []
  try {
    const project = await prisma.project.create({ data: { name: 'Billing', organizationId: org.id } })
    const team = await prisma.team.create({ data: {
      name: 'Billing', projectId: project.id, externalOrgId: uoaOrgId, externalTeamId: uoaTeamId,
    } })
    const channel = await prisma.channel.create({ data: {
      label: 'Billing', slug: `billing-${suffix}`,
      organizationId: org.id, projectId: project.id, teamId: team.id,
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: {
      name: 'Billing', organizationId: org.id, projectId: project.id, teamId: team.id,
    } })
    const start = (kind: string, subjectId: string) => seedExplicitStartDelivery(prisma, {
      agentId: agent.id, userId: person.id, organizationId: org.id, teamId: team.id,
      kind, subjectId, uoaSubject: owner,
    })
    const createdAt = new Date('2026-10-04T18:00:00.123Z')
    const root = await prisma.run.create({ data: {
      agentId: agent.id, threadId: thread.id, status: 'completed', createdAt,
      ...await start('fixture_start', thread.id),
    } })
    const enqueue = async (runId: string, subject = owner, agentOrigin = false, runThreadId = thread.id) => {
      const payload = {
        runId, agentId: agent.id, threadId: runThreadId,
        actorContext: { tenant: { organizationId: org.id, teamId: team.id },
          actor: { actorType: 'agent', actorId: agent.id },
          actionContext: agentOrigin ? { billingOrigin: { userId: randomUUID(), uoaIdentity: {
            subject, organizationId: uoaOrgId, teamId: uoaTeamId, tokenVersion: 7,
          } } } : { uoaIdentity: {
            subject, organizationId: uoaOrgId, teamId: uoaTeamId, tokenVersion: 7,
          } } },
      }
      const job = await prisma.$transaction(async tx => {
        await recordRunAdmission(tx, runId, true)
        return tx.queueJob.create({ data: { topic: 'run.execute', status: 'done', payload } })
      })
      jobIds.push(job.id)
    }
    await enqueue(root.id)
    const childAt = new Date('2026-10-04T18:01:00.456Z')
    const child = await prisma.run.create({ data: {
      agentId: agent.id, threadId: thread.id, status: 'completed',
      createdAt: childAt, delegationRootRunId: root.id,
    } })
    await enqueue(child.id)
    const attribution: LedgerAttribution = {
      organizationId: org.id, teamId: team.id, projectId: project.id,
      runId: child.id, actorId: agent.id, uoaIdentity: {
        subject: owner, organizationId: uoaOrgId, teamId: uoaTeamId, tokenVersion: 7,
      },
    }
    const claims = await loadRunBillingOrigin(prisma, attribution, owner)
    assert.deepEqual(claims, {
      run_started_at: childAt.toISOString(), run_owner_sub: owner,
      budget_run_id: root.id, budget_run_started_at: createdAt.toISOString(),
      budget_run_owner_sub: owner,
    })
    // A checkpoint continuation, a continuation of that continuation, and
    // a restarted run must not acquire a fresh commercial root budget.
    let parentId = root.id
    for (const field of ['continuationOfRunId', 'continuationOfRunId', 'restartOfRunId'] as const) {
      const resumed = await prisma.run.create({ data: {
        agentId: agent.id, threadId: thread.id, status: 'completed',
        [field]: parentId, createdAt: childAt,
        ...(field === 'restartOfRunId' ? await start('run_restart', parentId) : {}),
      } })
      await enqueue(resumed.id)
      assert.deepEqual(await loadRunBillingOrigin(prisma,
        { ...attribution, runId: resumed.id }, owner), {
        run_started_at: childAt.toISOString(), run_owner_sub: owner,
        budget_run_id: root.id, budget_run_started_at: createdAt.toISOString(),
        budget_run_owner_sub: owner,
      })
      parentId = resumed.id
    }
    const otherOwner = `billing-other-owner-${suffix}`
    const separatePhysical = await prisma.run.create({ data: {
      agentId: agent.id, threadId: thread.id, status: 'completed',
      createdAt: childAt, delegationRootRunId: root.id,
    } })
    await enqueue(separatePhysical.id, otherOwner)
    assert.deepEqual(await loadRunBillingOrigin(prisma, {
      ...attribution, runId: separatePhysical.id,
      uoaIdentity: { ...attribution.uoaIdentity!, subject: otherOwner },
    }, otherOwner), {
      run_started_at: childAt.toISOString(), run_owner_sub: otherOwner,
      budget_run_id: root.id, budget_run_started_at: createdAt.toISOString(),
      budget_run_owner_sub: owner,
    })
    const standingAgent = await prisma.run.create({ data: {
      agentId: agent.id, threadId: thread.id, status: 'completed', createdAt: childAt,
    } })
    await enqueue(standingAgent.id, owner, true)
    assert.deepEqual(await loadRunBillingOrigin(prisma, { ...attribution, runId: standingAgent.id }, owner), {
      run_started_at: childAt.toISOString(), run_owner_sub: owner,
      budget_run_id: standingAgent.id, budget_run_started_at: childAt.toISOString(), budget_run_owner_sub: owner,
    }, 'an independently captured payer creates a genuine immutable financial origin')
    const room = await prisma.channel.create({ data: {
      label: 'Project-free billing', systemChannelType: 'client_channel',
      organizationId: org.id, teamId: team.id, projectId: null, slug: `free-${suffix}`,
    } })
    const freeThread = await prisma.thread.create({ data: { channelId: room.id } })
    const freeRoot = await prisma.run.create({ data: {
      agentId: agent.id, threadId: freeThread.id, status: 'completed', createdAt,
      ...await start('fixture_start', freeThread.id),
    } })
    await enqueue(freeRoot.id, owner, true, freeThread.id)
    const freeAttribution = { ...attribution, runId: freeRoot.id, projectId: null }
    const freeClaims = { run_started_at: createdAt.toISOString(), run_owner_sub: owner,
      budget_run_id: freeRoot.id, budget_run_started_at: createdAt.toISOString(), budget_run_owner_sub: owner }
    assert.equal((await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: freeRoot.id } })).projectId, null)
    assert.deepEqual(await loadRunBillingOrigin(prisma, freeAttribution, owner), freeClaims)
    let freeParentId = freeRoot.id
    for (const field of ['continuationOfRunId', 'continuationOfRunId', 'restartOfRunId'] as const) {
      const resumed = await prisma.run.create({ data: {
        agentId: agent.id, threadId: freeThread.id, status: 'completed', [field]: freeParentId, createdAt: childAt,
        ...(field === 'restartOfRunId' ? await start('run_restart', freeParentId) : {}),
      } })
      await enqueue(resumed.id, owner, true, freeThread.id)
      assert.deepEqual(await loadRunBillingOrigin(prisma, { ...freeAttribution, runId: resumed.id }, owner), {
        ...freeClaims, run_started_at: childAt.toISOString(),
      }, 'each project-free continuation retains the original root, birth and owner')
      freeParentId = resumed.id
    }
    const siblingProject = await prisma.project.create({ data: { name: 'Sibling', organizationId: org.id } })
    const siblingTeam = await prisma.team.create({ data: { name: 'Sibling', projectId: siblingProject.id,
      externalOrgId: uoaOrgId, externalTeamId: `sibling-${suffix}` } })
    for (const invalid of [
      { ...freeAttribution, organizationId: randomUUID() },
      { ...freeAttribution, teamId: siblingTeam.id },
      { ...freeAttribution, projectId: project.id },
      { ...freeAttribution, uoaIdentity: { ...attribution.uoaIdentity!, teamId: siblingTeam.externalTeamId! } },
      { ...attribution, projectId: null },
    ]) await assert.rejects(loadRunBillingOrigin(prisma, invalid, owner), /captured billing origin/)
    await assert.rejects(loadRunBillingOrigin(prisma, freeAttribution, 'other-owner'), /captured billing origin/)
    assert.deepEqual(await loadRunBillingOrigin(prisma,
      { ...freeAttribution, projectId: undefined }, owner), freeClaims)
    const historical = await prisma.run.create({ data: {
      agentId: agent.id, threadId: thread.id, status: 'completed',
      ...await start('fixture_start', thread.id),
    } })
    await recordRunAdmission(prisma, historical.id, true)
    const historicalContinuation = await prisma.run.create({ data: {
      agentId: agent.id, threadId: thread.id, status: 'completed',
      continuationOfRunId: historical.id, createdAt: childAt,
    } })
    await enqueue(historicalContinuation.id)
    assert.deepEqual(await loadRunBillingOrigin(prisma,
      { ...attribution, runId: historicalContinuation.id }, owner), {
      run_started_at: childAt.toISOString(), run_owner_sub: owner,
      budget_run_id: historical.id,
    })
    await enqueue(child.id, 'another-owner')
    assert.deepEqual(await loadRunBillingOrigin(prisma, attribution, owner), claims)
    await assert.rejects(loadRunBillingOrigin(prisma, attribution, 'another-owner'), /captured billing origin/)
    await assert.rejects(loadRunBillingOrigin(prisma, { ...attribution, teamId: randomUUID() }, owner),
      /captured billing origin/)
    await assert.rejects(prisma.$executeRaw(Prisma.sql`
      UPDATE run_billing_origins SET owner_subject = 'another-owner' WHERE run_id = ${child.id}::uuid
    `), /cannot be changed/)
    await assert.rejects(prisma.runBillingOrigin.delete({ where: { runId: freeRoot.id } }), /cannot be deleted/)
    await prisma.queueJob.deleteMany({ where: { id: { in: jobIds } } })
    assert.deepEqual(await loadRunBillingOrigin(prisma, attribution, owner), claims)
    const rolledBackRunId = randomUUID()
    await assert.rejects(prisma.$transaction(async (tx) => {
      await tx.run.create({ data: {
        id: rolledBackRunId, agentId: agent.id, threadId: thread.id, status: 'completed',
      } })
      await recordRunAdmission(tx, rolledBackRunId, false)
      await tx.queueJob.create({ data: { topic: 'run.execute', status: 'done', payload: {
        runId: rolledBackRunId, agentId: agent.id, threadId: thread.id,
        actorContext: { tenant: { organizationId: org.id, teamId: team.id },
          actionContext: { uoaIdentity: {
            subject: owner, organizationId: uoaOrgId, teamId: uoaTeamId, tokenVersion: 7,
          } } },
      } } })
      throw new Error('Admission rolled back')
    }), /Admission rolled back/)
    assert.equal(await prisma.runBillingOrigin.count({ where: { runId: rolledBackRunId } }), 0)
  } finally {
    await prisma.queueJob.deleteMany({ where: { id: { in: jobIds } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: person.id } })
    await prisma.$disconnect()
  }
})

databaseTest('a specialist in another project keeps its root proof, never across a team or organisation', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const uoaOrgId = `specialist-org-${suffix}`
  const uoaTeamId = `specialist-team-${suffix}`
  const owner = `specialist-owner-${suffix}`
  const jobIds: string[] = []
  const createdAt = new Date('2026-12-08T21:09:00.123Z')
  const childAt = new Date('2026-12-08T21:10:00.456Z')
  const org = await prisma.organization.create({ data: { name: `Specialist ${suffix}` } })
  const home = { organizationId: org.id, externalOrgId: uoaOrgId, externalTeamId: uoaTeamId, id: '' }
  // One run in a project of its own, admitted the way every queued run is.
  const admit = async (scope: typeof home, at: Date, lineage: { delegationRootRunId?: string } = {}) => {
    const project = await prisma.project.create({
      data: { name: 'Work', organizationId: scope.organizationId },
    })
    const channel = await prisma.channel.create({ data: {
      label: 'Work', slug: `work-${randomUUID()}`,
      organizationId: scope.organizationId, projectId: project.id, teamId: scope.id,
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: {
      name: `Work ${randomUUID()}`, organizationId: scope.organizationId,
      projectId: project.id, teamId: scope.id,
    } })
    const run = await prisma.run.create({ data: {
      ...lineage,
      agentId: agent.id, threadId: thread.id, status: 'completed', createdAt: at,
    } })
    const job = await prisma.$transaction(async tx => {
      await recordRunAdmission(tx, run.id, false)
      return tx.queueJob.create({ data: { topic: 'run.execute', status: 'done', payload: {
        runId: run.id, agentId: agent.id, threadId: thread.id,
        actorContext: { tenant: { organizationId: scope.organizationId, teamId: scope.id },
          actor: { actorType: 'agent', actorId: agent.id },
          actionContext: { uoaIdentity: { subject: owner, organizationId: scope.externalOrgId,
            teamId: scope.externalTeamId, tokenVersion: 7 } } },
      } } })
    })
    jobIds.push(job.id)
    return { runId: run.id, projectId: project.id }
  }
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const registered: string[] = []
  const registrar = createNativeScopeRegistrarFromEnv({
    UOA_BILLING_APP_KEY_NESSIE: `uoa_app_${'a'.repeat(32)}`,
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify(
      { ...keys.privateKey.export({ format: 'jwk' }), kid: 'specialist-test' }),
    UOA_BASE_URL: 'https://billing.example',
    NESSIE_API_PUBLIC_URL: 'https://api.nessie.works',
  }, {
    resolveHost: async () => ['1.1.1.1'],
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { scope_id: string; created_at: string }
      registered.push(body.scope_id)
      return new Response(JSON.stringify({ status: 'registered', scope_type: 'run',
        scope_id: body.scope_id, created_at: body.created_at }), { status: 201 })
    },
  })
  assert.ok(registrar)
  try {
    const homeProject = await prisma.project.create({ data: { name: 'Team home', organizationId: org.id } })
    home.id = (await prisma.team.create({ data: {
      name: 'Specialist', projectId: homeProject.id, externalOrgId: uoaOrgId, externalTeamId: uoaTeamId,
    } })).id
    const root = await admit(home, createdAt)
    const child = await admit(home, childAt, { delegationRootRunId: root.runId })
    assert.notEqual(child.projectId, root.projectId)
    const identity = { subject: owner, organizationId: uoaOrgId, teamId: uoaTeamId, tokenVersion: 7 }
    const attribution = (run: { runId: string; projectId: string }): LedgerAttribution => ({
      organizationId: org.id, teamId: home.id, projectId: run.projectId,
      runId: run.runId, actorId: 'specialist',
      uoaIdentity: identity,
    })
    const claims = await loadRunBillingOrigin(prisma, attribution(child), owner)
    assert.deepEqual(claims, {
      run_started_at: childAt.toISOString(), run_owner_sub: owner,
      budget_run_id: root.runId, budget_run_started_at: createdAt.toISOString(),
      budget_run_owner_sub: owner,
    })
    await registrar(attribution(child), identity, claims)
    assert.deepEqual(registered, [child.runId, root.runId])

    // A root outside any one tenant boundary proves nothing.
    const rootOrigin = await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: root.runId } })
    for (const mismatch of [
      { organizationId: randomUUID() }, { teamId: randomUUID() },
      { uoaOrgId: `other-${uoaOrgId}` }, { uoaTeamId: `other-${uoaTeamId}` },
    ]) {
      const foreignRootId = randomUUID()
      await prisma.runBillingOrigin.create({ data: {
        ...rootOrigin, ...mismatch, runId: foreignRootId, budgetRunId: foreignRootId,
      } })
      const stray = await admit(home, childAt, { delegationRootRunId: foreignRootId })
      const unproven = await loadRunBillingOrigin(prisma, attribution(stray), owner)
      assert.deepEqual(unproven, {
        run_started_at: childAt.toISOString(), run_owner_sub: owner, budget_run_id: foreignRootId,
      })
      await assert.rejects(registrar(attribution(stray), identity, unproven),
        /original root billing ownership proof/)
    }
  } finally {
    await prisma.queueJob.deleteMany({ where: { id: { in: jobIds } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  }
})

test('uncaptured historical/system work has no invented run birth or owner', async () => {
  let reads = 0
  const prisma = { $queryRaw: async () => { reads += 1; return [] } } as never
  assert.deepEqual(await loadRunBillingOrigin(prisma,
    { organizationId: 'org', actorId: 'system', runId: randomUUID() }, 'owner'), {})
  assert.equal(reads, 1)
  assert.deepEqual(await loadRunBillingOrigin(prisma,
    { organizationId: 'org', actorId: 'system' }, 'owner'), {})
  assert.equal(reads, 1)
})

test('the shared paid-call signer signs physical and root proof using its published key', async () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const admittedAt = new Date('2026-10-04T18:00:00.123Z')
  const rootAt = new Date('2026-10-04T17:59:00.456Z')
  const runId = randomUUID()
  const rootId = randomUUID()
  let registrationFails = true
  const registrations: Array<Record<string, string>> = []
  const service = createLedgerIdentityService({
    prisma: {
      $queryRaw: async () => [{ run_id: runId, organization_id: 'local-org',
        team_id: 'local-team', project_id: 'local-project',
        uoa_org_id: 'org', uoa_team_id: 'team', owner_subject: 'owner',
        admitted_at: admittedAt, budget_run_id: rootId,
        root_owner_subject: 'owner', root_admitted_at: rootAt }],
      productAccountLink: { findUnique: async () => ({
        status: 'linked', uoaSub: 'owner', uoaTokenVersion: 7,
      }) },
      team: { findFirst: async () => ({ externalOrgId: 'org', externalTeamId: 'team' }) },
    } as never,
    settings: { sourceDomain: 'api.nessie.works',
      authBaseUrl: 'https://authentication.unlikeotherai.com',
      configUrl: 'https://api.nessie.works/api/auth/sso/config', clientSecret: 'test-secret',
      kid: 'origin-test', ledgerAudience: 'https://ledger.unlikeotherai.com',
      privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() },
    now: () => 2_000_000_000_000,
    fetchImpl: (async () => new Response(JSON.stringify({
      access_token: `header.${Buffer.from(JSON.stringify({ tv: 7, exp: 2_000_000_300 }))
        .toString('base64url')}.signature`, expires_in: 300,
    }))) as typeof fetch,
    registerNativeRunScopes: async (_attribution, _identity, origin) => {
      registrations.push(origin)
      if (registrationFails) throw new Error('Native scope registration unavailable')
    },
  })
  const attributedRun = { organizationId: 'local-org',
    teamId: 'local-team', projectId: 'local-project', runId, userId: 'local-user',
    agentId: 'local-agent', actorId: 'local-user',
    uoaIdentity: { organizationId: 'org', teamId: 'team', subject: 'owner', tokenVersion: 7 },
  }
  await assert.rejects(service.requestHeaders(attributedRun,
    { requireUoaIdentity: true }), /Native scope registration unavailable/)
  registrationFails = false
  const headers = await service.requestHeaders(attributedRun, { requireUoaIdentity: true })
  assert.equal(registrations.length, 2)
  const [header, payload, signature] = headers['X-Nessie-Context']!.split('.')
  assert.ok(header && payload && signature)
  assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), keys.publicKey,
    Buffer.from(signature, 'base64url')), true)
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, string>
  assert.equal(claims.run_id, runId)
  assert.equal(claims.run_started_at, admittedAt.toISOString())
  assert.equal(claims.run_owner_sub, 'owner')
  assert.equal(claims.budget_run_id, rootId)
  assert.equal(claims.budget_run_started_at, rootAt.toISOString())
  assert.equal(claims.budget_run_owner_sub, 'owner')
})

test('paid run scope registration carries signed immutable physical and root births', async () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privateJwk = { ...keys.privateKey.export({ format: 'jwk' }), kid: 'billing-test' }
  const runId = randomUUID()
  const rootId = randomUUID()
  const seen: Array<{ body: Record<string, unknown>; claims: Record<string, unknown> }> = []
  const registrar = createNativeScopeRegistrarFromEnv({
    UOA_BILLING_APP_KEY_NESSIE: `uoa_app_${'a'.repeat(32)}`,
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify(privateJwk),
    UOA_BASE_URL: 'https://billing.example',
    NESSIE_API_PUBLIC_URL: 'https://api.nessie.works',
  }, {
    resolveHost: async () => ['1.1.1.1'],
    fetchImpl: async (_url, init) => {
      const headers = new Headers(init.headers)
      const actor = headers.get('x-uoa-actor')!
      const [header, payload, signature] = actor.split('.')
      assert.ok(header && payload && signature)
      assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`),
        keys.publicKey, Buffer.from(signature, 'base64url')), true)
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      seen.push({ body, claims })
      return new Response(JSON.stringify({ status: 'registered', scope_type: 'run',
        scope_id: body.scope_id, created_at: body.created_at }), { status: 201 })
    },
  })
  assert.ok(registrar)
  const attribution = { organizationId: 'local-org', runId, actorId: 'local-user' }
  const identity = { organizationId: 'uoa-org', teamId: 'uoa-team',
    subject: 'uoa-owner', tokenVersion: 7 }
  const origin = { run_started_at: '2026-10-04T18:00:00.123Z',
    run_owner_sub: 'uoa-owner', budget_run_id: rootId,
    budget_run_started_at: '2026-10-04T17:59:00.456Z',
    budget_run_owner_sub: 'uoa-owner' }
  await registrar(attribution, identity, origin)
  await registrar(attribution, identity, origin)
  assert.equal(seen.length, 2)
  assert.deepEqual(seen.map(({ body }) => body.scope_id), [runId, rootId])
  for (const { body, claims } of seen) {
    assert.equal(claims.aud, 'https://billing.example/billing/v1/credit-budgets/scopes')
    assert.equal(claims.sub, 'uoa-owner')
    assert.deepEqual(claims.native_scope, body)
    assert.equal(body.team_id, 'uoa-team')
  }
  await registrar({ ...attribution, runId: randomUUID() }, identity, {
    ...origin, budget_run_owner_sub: 'different-owner',
  })
  assert.equal(seen.length, 3)
  assert.equal(seen[2]?.body.owner_sub, identity.subject)
})
