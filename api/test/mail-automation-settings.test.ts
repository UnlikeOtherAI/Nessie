import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../src/routes/types.js'
import { createAccountsHarness } from './accounts-harness.js'
import { mailAutomationSettings } from '../src/services/accounts/mail-automation-settings.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('folder settings preserve another team and refuse foreign accounts, agents and folder identities', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const otherTeam = randomUUID()
  await prisma.mailboxConnection.update({ where: { id: h.ids.mailboxPersonal }, data: {
    mailAutomationSettings: { version: 1, teams: { [otherTeam]: {
      defaultAction: 'none', folderActions: {}, routingTriggerIds: {},
    } } },
  } })
  const actor = { actor: { actorId: h.ids.users.member, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: h.ids.organizationId, teamId: h.ids.team },
    actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
  const viewer = { organizationId: h.ids.organizationId, teamId: h.ids.team, userId: h.ids.users.member,
    isManager: false, isOrganizationAdmin: false }
  const deps = { prisma } as RouteDeps
  const target = { kind: 'mailbox', id: h.ids.mailboxPersonal }
  const folders = async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }, { id: 'Junk', name: 'Junk', excluded: true }]
  const baselines = async () => ({ Junk: { messagesVisible: 48, uidNext: 49, uidValidity: 11 } })
  const result = await mailAutomationSettings(deps, viewer, actor, target,
    { defaultAction: 'none', folderActions: { INBOX: 'inherit' } }, folders, baselines)
  assert.equal(typeof result, 'object')
  assert.equal(result && typeof result === 'object' ? result.defaultAction : null, 'none')
  const stored = (await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: target.id } })).mailAutomationSettings
  assert.equal((stored as { teams: Record<string, { defaultAction: string }> }).teams[otherTeam]?.defaultAction, 'none')
  assert.deepEqual((await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: target.id } })).mailFolderStatus,
    { Junk: { ownershipRevision: 0, status: { messagesVisible: 48, uidNext: 49, uidValidity: 11 } } })
  assert.equal(await mailAutomationSettings(deps, viewer, actor, target,
    { defaultAction: 'inherit', folderActions: { fabricated: 'none' } }, folders), 'invalid')
  assert.equal(await mailAutomationSettings(deps, viewer, actor, target,
    { defaultAction: h.ids.agentOthers, folderActions: {} }, folders), 'invalid')
  assert.equal(await mailAutomationSettings(deps, viewer, actor, { kind: 'comms', id: h.ids.commsOthers }, undefined, folders), null)
  assert.equal(await prisma.auditLog.count({ where: { organizationId: h.ids.organizationId,
    resourceId: target.id, action: 'mail.automation.settings.updated' } }), 1)
})


databaseTest('shared mailbox actions offer granted readers and create a wake without changing grants or tools', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  await prisma.mailboxConnection.update({ where: { id: h.ids.mailboxShared }, data: { status: 'active' } })
  await prisma.agent.update({ where: { id: h.ids.agentShared }, data: { ownerUserId: h.ids.users.admin } })
  const actor = { actor: { actorId: h.ids.users.admin, actorType: 'user', roles: ['admin'] },
    tenant: { organizationId: h.ids.organizationId, teamId: h.ids.team },
    actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
  const viewer = { organizationId: h.ids.organizationId, teamId: h.ids.team, userId: h.ids.users.admin,
    isManager: true, isOrganizationAdmin: true }
  const folders = async () => [{ id: 'INBOX', name: 'Inbox', excluded: false },
    { id: 'SENT', name: 'Sent Items', excluded: true }]
  const target = { kind: 'mailbox', id: h.ids.mailboxShared }
  const deps = { prisma } as RouteDeps
  const initial = await mailAutomationSettings(deps, viewer, actor, target, undefined, folders)
  assert.ok(initial && typeof initial === 'object')
  assert.equal(initial.defaultAction, 'none')
  assert.deepEqual(initial.agents.map((agent) => agent.id), [h.ids.agentShared])
  const settings = { defaultAction: h.ids.agentShared, folderActions: { SENT: 'none' as const } }
  const saved = await mailAutomationSettings(deps, viewer, actor, target, settings, folders, async () => ({}))
  assert.ok(saved && typeof saved === 'object')
  const row = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: target.id } })
  const stored = row.mailAutomationSettings as { teams: Record<string, { routingTriggerIds: Record<string, string> }> }
  const triggerId = stored.teams[h.ids.team]!.routingTriggerIds[h.ids.agentShared]
  assert.ok(triggerId)
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  assert.equal(trigger.agentId, h.ids.agentShared)
  assert.equal(trigger.enabled, true)
  assert.deepEqual((await prisma.agent.findUniqueOrThrow({ where: { id: h.ids.agentShared } })).toolPolicy,
    { mailbox_read: true })
  assert.equal(await prisma.mailboxConnectionAgentAccess.count({ where: { connectionId: target.id } }), 1)
  await prisma.mailboxConnectionAgentAccess.deleteMany({ where: { connectionId: target.id } })
  const revoked = await mailAutomationSettings(deps, viewer, actor, target, undefined, folders)
  assert.ok(revoked && typeof revoked === 'object')
  assert.deepEqual(revoked.agents, [])
  const save = (value: typeof settings) =>
    mailAutomationSettings(deps, viewer, actor, target, value, folders, async () => ({}))
  const retained = await save(settings)
  assert.ok(retained && typeof retained === 'object')
  assert.equal(retained.readerStates?.[h.ids.agentShared]?.status, 'needs_reauthorization')
  assert.equal(retained.readerStates?.[h.ids.agentShared]?.triggerId, triggerId)
  assert.ok(await save({ ...settings, defaultAction: 'none' }))
  assert.equal(await save(settings), 'invalid', 'a revoked reader cannot be newly assigned')
  assert.equal(await mailAutomationSettings(deps, viewer, actor, target,
    { defaultAction: 'inherit', folderActions: {} }, folders), 'invalid')
})

/**
 * The client a transaction runs on, as Postgres behaves when one statement in
 * it fails: reading a trigger inside a transaction runs a failing statement,
 * which aborts it, so every later statement of that transaction fails too.
 */
const triggerReadsAbortTransactions = (prisma: PrismaClient): PrismaClient => new Proxy(prisma, {
  get: (client, key) => {
    if (key !== '$transaction') {
      const value: unknown = Reflect.get(client, key)
      return typeof value === 'function' ? value.bind(client) : value
    }
    return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => client.$transaction((tx) =>
      work(new Proxy(tx, { get: (inner, name) => {
        const value: unknown = Reflect.get(inner, name)
        if (name !== 'agentTrigger') return typeof value === 'function' ? value.bind(inner) : value
        return new Proxy(inner.agentTrigger, { get: (delegate, method) => method === 'findUnique'
          ? async () => inner.$queryRaw`SELECT 1 / 0`
          : Reflect.get(delegate, method) })
      } })))
  },
})

databaseTest('a save that announces its routing triggers reads where they reported outside its transaction',
  async (t) => {
    const prisma = new PrismaClient()
    const h = await createAccountsHarness(prisma)
    t.after(async () => { await h.close(); await prisma.$disconnect() })
    await prisma.mailboxConnection.update({ where: { id: h.ids.mailboxShared }, data: { status: 'active' } })
    await prisma.agent.update({ where: { id: h.ids.agentShared }, data: { ownerUserId: h.ids.users.admin } })
    const actor = { actor: { actorId: h.ids.users.admin, actorType: 'user', roles: ['admin'] },
      tenant: { organizationId: h.ids.organizationId, teamId: h.ids.team },
      actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
    const viewer = { organizationId: h.ids.organizationId, teamId: h.ids.team, userId: h.ids.users.admin,
      isManager: true, isOrganizationAdmin: true }
    const folders = async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }]
    const target = { kind: 'mailbox', id: h.ids.mailboxShared }
    const realtime = { publishWs: async (_scopes: unknown, input: { data: unknown; event: string }) => input }
    const settings = { defaultAction: h.ids.agentShared, folderActions: {} }
    const first = await mailAutomationSettings({ prisma, realtime } as Parameters<typeof mailAutomationSettings>[0],
      viewer, actor, target, settings, folders, async () => ({}))
    assert.ok(first && typeof first === 'object')
    const triggerId = first.readerStates?.[h.ids.agentShared]?.triggerId
    assert.ok(triggerId, 'the save placed a routing trigger')

    // Saved again: the trigger's earlier place is read before the transaction, so nothing in it fails.
    const again = await mailAutomationSettings({ prisma: triggerReadsAbortTransactions(prisma), realtime } as
      Parameters<typeof mailAutomationSettings>[0], viewer, actor, target, settings, folders, async () => ({}))
    assert.ok(again && typeof again === 'object')
    assert.equal(again.readerStates?.[h.ids.agentShared]?.triggerId, triggerId)
    assert.equal(await prisma.auditLog.count({ where: { organizationId: h.ids.organizationId,
      resourceId: target.id, action: 'mail.automation.settings.updated' } }), 2)
  })
