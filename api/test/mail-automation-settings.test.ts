import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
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
