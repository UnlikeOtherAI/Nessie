import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { createFinanceHumanAuthority, admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { prepareFinanceNativeAccess } from '../src/services/finance-native-access.js'

export const fenceDbAvailable = Boolean(process.env.DATABASE_URL
  && new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'))
export const invoiceCreate = { resourceType: 'finance_invoice', action: 'create' } as const
export const fenceGate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
export const waitForFenceEntry = (entry: ReturnType<typeof fenceGate>, pending: Promise<unknown>) =>
  Promise.race([entry.promise, pending.then(() => assert.fail('Operation settled before its intended barrier'))])
export const backendPid = async (tx: Prisma.TransactionClient) =>
  (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid

/** Prove a second real connection waits on this transaction, rather than infer overlap from a timer. */
export const waitForFenceBlocker = async (db: PrismaClient, holder: number) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity
      WHERE ${holder}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`
    if (Number(rows[0]?.count) > 0) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected a second PostgreSQL connection blocked by the native authority fence')
}

type Options = { isolationLevel?: Prisma.TransactionIsolationLevel; maxWait?: number; timeout?: number }
/** Test-only transaction transport. afterRead runs after the real kernel callback's final consume. */
export const fenceTransactionBoundary = (db: PrismaClient, hooks: {
  beforeWork?: (tx: Prisma.TransactionClient) => Promise<void>
  afterRead?: (tx: Prisma.TransactionClient) => Promise<void>
  afterCommit?: () => Promise<void>
}): PrismaClient => new Proxy(db, { get(target, key) {
  if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>,
    options: Options) => {
    const result = await target.$transaction(async tx => {
      await hooks.beforeWork?.(tx)
      const value = await work(tx)
      await hooks.afterRead?.(tx)
      return value
    }, options)
    await hooks.afterCommit?.()
    return result
  }
  const value = Reflect.get(target, key)
  return typeof value === 'function' ? value.bind(target) : value
} })

export const createFinanceNativeFenceFixture = async (asAgent = true) => {
  assert.ok(fenceDbAvailable, 'Use an exclusive migrated clients_finance database with the fence candidate')
  const db = new PrismaClient(), suffix = randomUUID()
  try {
    const user = await db.user.create({ data: { uoaSub: 'native-fence-' + suffix, superAdmin: true } })
    const org = await db.organization.create({ data: { externalOrgId: 'native-fence-' + suffix } })
    const project = await db.project.create({ data: { organizationId: org.id, name: 'Before fence' } })
    const team = await db.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
      externalTeamId: 'native-fence-team-' + suffix } })
    const channel = await db.channel.create({ data: { organizationId: org.id, teamId: team.id,
      projectId: project.id, label: 'Fence probe', slug: 'native-fence-' + suffix, visibility: 'public' } })
    const thread = await db.thread.create({ data: { channelId: channel.id } })
    const agent = await db.agent.create({ data: { organizationId: org.id, teamId: team.id, name: 'Fence probe',
      visibility: 'team', toolPolicy: { native_fence_probe: true } } })
    const source = AuthorizedActionContextSchema.parse({ actor: { actorType: asAgent ? 'agent' : 'user',
      actorId: asAgent ? agent.id : user.id }, tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: suffix, effectiveUserId: user.id, agentId: agent.id,
      threadId: thread.id, channelId: channel.id,
      toolId: 'native_fence_probe', uoaIdentity: { subject: user.uoaSub!, organizationId: org.externalOrgId!,
        teamId: team.externalTeamId!, tokenVersion: 1 } } })
    const human = await createFinanceHumanAuthority(db, source, [team.externalTeamId!])
    const actor = await human.admit()
    const run = await db.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running',
      authorityCapturePending: false,
      authorizationOrigin: captureActorAuthorityReference(actor) as Prisma.InputJsonValue } })
    const grant = (actorType: 'user' | 'agent', actorId: string) => createPolicyRule(db, {
      organizationId: org.id, scope: 'team', scopeId: team.id, ...invoiceCreate, effect: 'allow', createdBy: user.id,
      bindings: [{ actorType, actorId }] })
    const sponsorGrant = await grant('user', user.id), agentGrant = await grant('agent', agent.id)
    const runtime = { runId: run.id }
    const access = await prepareFinanceNativeAccess(db, actor, invoiceCreate, runtime)
    const close = async () => {
      try {
        await human.close()
        await db.organization.delete({ where: { id: org.id } })
        await db.user.delete({ where: { id: user.id } })
      } finally { await db.$disconnect() }
    }
    return { db, user, org, project, team, channel, thread, agent, run, actor, human, runtime,
      access, sponsorGrant, agentGrant, close }
  } catch (error) {
    await db.$disconnect()
    throw error
  }
}

/** Machine-only serialization probe, not a financial writer or a replacement for agent output admission. */
export const holdFinanceNativeFenceProbe = async (f: Pick<Awaited<ReturnType<typeof createFinanceNativeFenceFixture>>,
  'db' | 'project' | 'access'>) => {
  const entered = fenceGate(), resume = fenceGate(); let pid = 0
  const done = f.db.$transaction(async tx => {
    await f.access.lockForCommit(tx)
    await f.access.consume(tx)
    await tx.project.update({ where: { id: f.project.id }, data: { name: 'Accepted under fence' } })
    await f.access.consume(tx)
    pid = await backendPid(tx)
    entered.release(); await resume.promise
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  await Promise.race([entered.promise, done.then(() => assert.fail('Probe missed its barrier'))])
  return { done, pid, release: resume.release }
}

/** An unbound install has its own local memberships; it never creates UOA-owned mirrors. */
export const createFinanceNativeLocalFenceFixture = async () => {
  assert.ok(fenceDbAvailable, 'Use an exclusive migrated clients_finance database with the fence candidate')
  const db = new PrismaClient()
  try {
    const user = await db.user.create({ data: { superAdmin: true } })
    const org = await db.organization.create({ data: {} })
    const project = await db.project.create({ data: { organizationId: org.id, name: 'Before fence' } })
    const team = await db.team.create({ data: { projectId: project.id } })
    const member = await db.organizationMember.create({ data: {
      organizationId: org.id, userId: user.id, role: 'member' } })
    const teamMember = await db.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
    const actor = await admitLocalFinanceHuman(db, source)
    await createPolicyRule(db, { organizationId: org.id, scope: 'team', scopeId: team.id, ...invoiceCreate,
      effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }] })
    const access = await prepareFinanceNativeAccess(db, actor, invoiceCreate)
    const close = async () => {
      try {
        await db.organization.delete({ where: { id: org.id } })
        await db.user.delete({ where: { id: user.id } })
      } finally { await db.$disconnect() }
    }
    return { db, user, org, project, team, member, teamMember, actor, access, close }
  } catch (error) {
    await db.$disconnect()
    throw error
  }
}
