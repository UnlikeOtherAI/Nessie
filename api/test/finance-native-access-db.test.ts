import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { prepareFinanceNativeAccess, withFinanceNativeRead, type FinanceNativeRequirement } from
  '../src/services/finance-native-access.js'

const dbAvailable = Boolean(process.env.DATABASE_URL
  && new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'))
const dbTest = dbAvailable ? test : test.skip
const fixture = async (agentActor = false, legacyOrigin = false) => {
  assert.ok(dbAvailable, 'Use an exclusive migrated clients_finance database')
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { uoaSub: 'native-finance-human-' + suffix, superAdmin: true } })
  const org = await prisma.organization.create({ data: { externalOrgId: 'native-finance-org-' + suffix } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Native authority' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: 'native-finance-team-' + suffix } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id,
    projectId: project.id, label: 'Native authority', slug: 'native-' + suffix, visibility: 'public' } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id,
    name: 'Native authority fixture', visibility: 'team', toolPolicy: { native_finance_fixture: true } } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: agentActor ? 'agent' : 'user',
    actorId: agentActor ? agent.id : user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id, projectId: project.id },
    actionContext: { requestId: suffix, effectiveUserId: user.id,
      ...(agentActor ? { agentId: agent.id, threadId: thread.id, channelId: channel.id,
        toolId: 'native_finance_fixture' } : {}),
      uoaIdentity: { subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!,
        tokenVersion: 1 } } })
  const human = await createFinanceHumanAuthority(prisma, source, [team.externalTeamId!])
  const actor = await human.admit()
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running',
    authorityCapturePending: false,
    ...(!legacyOrigin ? {
      authorizationOrigin: captureActorAuthorityReference(actor) as Prisma.InputJsonValue,
    } : {}) } })
  const grant = (requirement: FinanceNativeRequirement, actorType = 'user', actorId = user.id,
    scope = 'team' as 'team' | 'organization' | 'project', scopeId = team.id,
    effect = 'allow' as 'allow' | 'deny', conditions?: Record<string, unknown>) => createPolicyRule(prisma, {
      organizationId: org.id, scope, scopeId, ...requirement, effect, conditions, createdBy: user.id,
      bindings: [{ actorType, actorId }] })
  const close = async () => {
    await human.close()
    await prisma.run.delete({ where: { id: run.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
  const runtimeActor = { ...actor, actionContext: { ...actor.actionContext, agentId: agent.id,
    threadId: thread.id, channelId: channel.id, toolId: 'native_finance_fixture' } }
  return { prisma, user, org, project, team, channel, thread, agent, source, human, actor,
    run, grant, close, runtimeActor, runtime: { runId: run.id } }
}
const invoiceCreate = { resourceType: 'finance_invoice', action: 'create' } as const
const invoiceView = { resourceType: 'finance_invoice', action: 'view' } as const
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
const withdraw = async (f: Awaited<ReturnType<typeof fixture>>) => f.prisma.uoaAssuranceCredential.update({
  where: { id: f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })

dbTest('native create needs only its exact grant, no view/books/Xero; transactions reuse current original', async t => {
  const f = await fixture(); t.after(f.close)
  await f.grant(invoiceCreate)
  const access = await prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate)
  assert.equal(access.teamId, f.team.id); assert.equal(access.sponsorUserId, f.user.id)
  const calls = f.human.state.signedRequests
  await f.prisma.$transaction(async tx => {
    const current = await access.consume(tx)
    assert.deepEqual(current.actor.roles, ['member'], 'canonical UOA role replaces copied owner')
    await access.consume(tx)
  })
  await access.recheckDelivery(f.prisma)
  assert.equal(f.human.state.signedRequests, calls, 'consumption performs no HTTP')
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceView), { reason: 'policy_denied' })
  for (const requirement of [{ resourceType: 'finance_invoice', action: 'assign' },
    { resourceType: 'finance_credit', action: 'create' }, { resourceType: 'finance_settlement', action: 'create' },
    { resourceType: 'finance_forecast', action: 'create' }] as const)
    await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, requirement), { reason: 'policy_denied' })
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
})

dbTest('owner/admin policy semantics remain equal without widening pilot, team or operation', async t => {
  const f = await fixture(); t.after(f.close)
  await f.grant(invoiceCreate, 'role', 'owner')
  for (const role of ['owner', 'admin']) {
    f.human.state.role = role
    await prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate)
  }
  f.human.state.role = 'member'
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate), { reason: 'policy_denied' })
  f.human.state.role = 'owner'
  await f.prisma.user.update({ where: { id: f.user.id }, data: { superAdmin: false } })
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate), { reason: 'pilot_denied' })
})

dbTest('ambient project and Xero books do not grant native issue; deny and approval remain canonical', async t => {
  const f = await fixture(); t.after(f.close)
  await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    resourceType: 'finance_books', action: 'admin', effect: 'allow', createdBy: f.user.id,
    bindings: [{ actorType: 'user', actorId: f.user.id }] })
  await f.grant(invoiceCreate, 'user', f.user.id, 'project', f.project.id)
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate), { reason: 'policy_denied' })
  await f.grant(invoiceCreate, 'user', f.user.id, 'team', f.team.id, 'allow', { requiresApproval: true })
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate), { reason: 'approval_required' })
  await f.grant(invoiceCreate, 'user', f.user.id, 'organization', f.org.id, 'deny')
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate), { reason: 'policy_denied' })
})

for (const asAgent of [false, true]) dbTest('runtime agent ' + asAgent
  + ' retains identity and needs original sponsor plus exact agent/tool grants', async t => {
  const f = await fixture(asAgent); t.after(f.close)
  await f.grant(invoiceCreate)
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.runtimeActor, invoiceCreate, f.runtime),
    { reason: 'policy_denied' })
  await f.grant(invoiceCreate, 'agent', f.agent.id)
  const access = await prepareFinanceNativeAccess(f.prisma, f.runtimeActor, invoiceCreate, f.runtime)
  const actor = await access.consume(f.prisma)
  assert.equal(actor.actor.actorType, asAgent ? 'agent' : 'user')
  assert.equal(actor.actor.actorId, asAgent ? f.agent.id : f.user.id)
  if (asAgent) assert.deepEqual(actor.actor.roles, [])
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.runtimeActor, invoiceView, f.runtime),
    { reason: 'policy_denied' })
  let reads = 0
  // An unrepresented source refuses before reader admission, even when view is also denied.
  await assert.rejects(withFinanceNativeRead(f.prisma, f.runtimeActor, 'finance_invoice', async () => {
    reads++; return 'protected metadata'
  }, f.runtime), { reason: 'disclosure_unrepresentable' })
  await f.grant(invoiceView)
  await f.grant(invoiceView, 'agent', f.agent.id)
  await assert.rejects(withFinanceNativeRead(f.prisma, f.runtimeActor, 'finance_invoice', async () => {
    reads++; return 'protected metadata'
  }, f.runtime), { reason: 'disclosure_unrepresentable' })
  assert.equal(reads, 0)
  await assert.rejects(access.recheckDelivery(f.prisma), { reason: 'disclosure_unrepresentable' })
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { toolPolicy: {} } })
  await assert.rejects(access.consume(f.prisma), { reason: 'tool_grant_denied' })
})

dbTest('agent grant cannot replace sponsor; forged, cancelled or missing runs grant nothing', async t => {
  const f = await fixture(true); t.after(f.close)
  await f.grant(invoiceCreate, 'agent', f.agent.id)
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate, f.runtime), { reason: 'policy_denied' })
  await f.grant(invoiceCreate)
  const access = await prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate, f.runtime)
  for (const runtime of [undefined, { runId: randomUUID() }])
    await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate, runtime),
      { reason: 'delegation_denied' })
  await f.prisma.run.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } })
  await assert.rejects(access.consume(f.prisma), { reason: 'delegation_denied' })
  const serialized = JSON.parse(JSON.stringify(f.actor))
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, serialized, invoiceCreate, f.runtime),
    { reason: 'authority_denied' })
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, { ...f.actor,
    tenant: { ...f.actor.tenant, teamId: randomUUID() } }, invoiceCreate, f.runtime), { reason: 'authority_denied' })
})

for (const failure of ['expiry', 'withdrawal'] as const) for (const outcome of ['success', 'error'] as const)
  dbTest('held human ' + outcome + ' read refuses after ' + failure + ' and new attempt recovers',
    { timeout: 20000 }, async t => {
    const f = await fixture(); t.after(f.close)
    await f.grant(invoiceView)
    const entered = gate(), resume = gate()
    const pending = withFinanceNativeRead(f.prisma, f.actor, 'finance_invoice', async () => {
      entered.release(); await resume.promise
      if (outcome === 'error') throw new Error('private-document-diagnostic')
      return { amount: '123.45' }
    })
    const refused = assert.rejects(pending, { reason: failure === 'expiry' ? 'authority_unavailable' : 'authority_denied' })
    await entered.promise
    const requests = f.human.state.signedRequests
    if (failure === 'expiry') f.human.state.now = Date.now() + 120000
    else await withdraw(f)
    resume.release(); await refused
    assert.equal(f.human.state.signedRequests, requests, 'old output cannot borrow a new receipt')
    if (failure === 'expiry') {
      f.human.state.now = null
      const recovered = await withFinanceNativeRead(f.prisma, f.actor, 'finance_invoice', async () => 'new-attempt')
      assert.equal(recovered, 'new-attempt')
    } else {
      const later = await createFinanceHumanAuthority(f.prisma, f.source, [f.team.externalTeamId!])
      try {
        await withFinanceNativeRead(f.prisma, await later.admit(), 'finance_invoice', async () => 'later-login')
        await assert.rejects(withFinanceNativeRead(f.prisma, f.actor, 'finance_invoice', async () => 'old'),
          { reason: 'authority_denied' })
      } finally { await later.close() }
    }
  })

for (const asAgent of [false, true]) for (const failure of ['expiry', 'withdrawal', 'policy'] as const)
  dbTest('held write for agent ' + asAgent + ' consumes after a real PostgreSQL lock and ' + failure,
    { timeout: 20000 }, async t => {
      const f = await fixture(asAgent); t.after(f.close)
      const grant = await f.grant(invoiceCreate)
      if (asAgent) await f.grant(invoiceCreate, 'agent', f.agent.id)
      const access = await prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate, asAgent ? f.runtime : undefined)
      const entered = gate(), resume = gate()
      let pid = 0
      const key = 'native-authority-' + randomUUID()
      const lock = (tx: Prisma.TransactionClient) => tx.$executeRawUnsafe(
        'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', key)
      const holder = f.prisma.$transaction(async tx => {
        await lock(tx)
        const rows = await tx.$queryRawUnsafe<Array<{ pid: number }>>('SELECT pg_backend_pid() AS pid')
        pid = rows[0]!.pid; entered.release(); await resume.promise
      }, { timeout: 15000 })
      await entered.promise
      const pending = f.prisma.$transaction(async tx => {
        await lock(tx)
        await access.consume(tx)
        await tx.project.update({ where: { id: f.project.id }, data: { name: 'Should not commit' } })
        await access.consume(tx)
      }, { timeout: 15000 })
      const refused = assert.rejects(pending, { reason: failure === 'expiry' ? 'authority_unavailable'
        : failure === 'policy' ? 'policy_denied' : 'authority_denied' })
      let requests = 0
      try {
        const deadline = Date.now() + 5000
        let overlap = false
        while (Date.now() < deadline && !overlap) {
          const rows = await f.prisma.$queryRawUnsafe<Array<{ count: bigint }>>('SELECT count(*) FROM pg_stat_activity '
            + "WHERE $1::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'", pid)
          overlap = Number(rows[0]?.count) > 0
          if (!overlap) await new Promise(resolve => setTimeout(resolve, 10))
        }
        assert.equal(overlap, true, 'prove actual PostgreSQL lock overlap')
        requests = f.human.state.signedRequests
        if (failure === 'expiry') f.human.state.now = Date.now() + 120000
        else if (failure === 'withdrawal') await withdraw(f)
        else await f.prisma.policyRule.delete({ where: { id: grant.id } })
      } finally { resume.release(); await holder }
      await refused
      assert.equal(f.human.state.signedRequests, requests, 'no network refresh under locks')
      assert.equal((await f.prisma.project.findUniqueOrThrow({ where: { id: f.project.id } })).name, 'Native authority')
    })

dbTest('current selected-team removal and authority outage remain distinct; another team never substitutes', async t => {
  const f = await fixture(); t.after(f.close)
  await f.grant(invoiceCreate)
  f.human.state.unavailable = true
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate),
    { reason: 'authority_unavailable', status: 'unavailable' })
  f.human.state.unavailable = false
  await prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate)
  f.human.state.teamIds = []
  await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate),
    { reason: 'authority_denied', status: 'denied' })
})

dbTest('forged actor, sponsor, selected team and custody cannot reuse the carried original', async t => {
  const f = await fixture(true); t.after(f.close)
  await f.grant(invoiceCreate); await f.grant(invoiceCreate, 'agent', f.agent.id)
  for (const actor of [{ ...f.actor, actor: { ...f.actor.actor, actorId: randomUUID() } },
    { ...f.actor, actionContext: { ...f.actor.actionContext, effectiveUserId: randomUUID() } },
    { ...f.actor, tenant: { ...f.actor.tenant, organizationId: randomUUID() } },
    { ...f.actor, tenant: { ...f.actor.tenant, teamId: randomUUID() } },
    { ...f.actor, actionContext: { ...f.actor.actionContext, uoaIdentity: {
      ...f.actor.actionContext.uoaIdentity!, assuranceCredentialId: randomUUID() } } }])
    await assert.rejects(prepareFinanceNativeAccess(f.prisma, actor, invoiceCreate, f.runtime))
  const scoped = await prepareFinanceNativeAccess(f.prisma, { ...f.actor,
    tenant: { ...f.actor.tenant, projectId: randomUUID() } }, invoiceCreate, f.runtime)
  assert.equal(scoped.teamId, f.team.id, 'an ambient project never grants or narrows native authority')
})

for (const invalid of ['legacy-origin', 'paused', 'foreign-agent-team'] as const)
  dbTest('delegation refuses ' + invalid + ' despite current sponsor and exact grants', async t => {
    const f = await fixture(true, invalid === 'legacy-origin'); t.after(f.close)
    await f.grant(invoiceCreate); await f.grant(invoiceCreate, 'agent', f.agent.id)
    if (invalid === 'paused') await f.prisma.run.update({ where: { id: f.run.id },
      data: { pauseRequestedAt: new Date() } })
    if (invalid === 'foreign-agent-team') {
      const project = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Other team' } })
      const team = await f.prisma.team.create({ data: { projectId: project.id,
        externalOrgId: f.org.externalOrgId, externalTeamId: 'other-' + randomUUID() } })
      await f.prisma.agent.update({ where: { id: f.agent.id }, data: { teamId: team.id } })
    }
    await assert.rejects(prepareFinanceNativeAccess(f.prisma, f.actor, invoiceCreate, f.runtime),
      { reason: 'delegation_denied' })
  })
