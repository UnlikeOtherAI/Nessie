import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AccountAgentGrantsSchema, AccountDetailSchema } from '@nessie/schemas'
import {
  grantOwnerAssistantMailboxAccess,
  listReachableMailboxes,
  MailboxConnectionError,
  setMailboxAgentAccess,
} from '@nessie/team-admin'

import { createAccountsHarness, type AccountsHarness } from './accounts-harness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const makeAssistant = (prisma: PrismaClient, h: AccountsHarness, overrides: object = {}) =>
  prisma.agent.create({ data: {
    agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user',
    name: 'Personal Assistant', organizationId: h.ids.organizationId, systemManaged: true, surfacePolicy: 'dm_only',
    visibility: 'team', ...overrides,
  } })
const grants = async (h: AccountsHarness, connectionId: string) => {
  const reply = await h.app.inject({ method: 'GET', url: `/api/accounts/mailbox:${connectionId}/agents` })
  assert.equal(reply.statusCode, 200, reply.body)
  return AccountAgentGrantsSchema.parse(JSON.parse(reply.body).data)
}
const allow = (h: AccountsHarness, connectionId: string, agentId: string, allowed: boolean) =>
  h.app.inject({ method: 'PUT', url: `/api/accounts/mailbox:${connectionId}/agents/${agentId}`, payload: { allowed } })

// A private mailbox is one account wherever it was connected: its owner's
// assistant starts allowed on it, and the owner alone can switch that off.
databaseTest('connecting a private mailbox allows its owner’s assistant and nobody else', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const assistant = await makeAssistant(prisma, h)
  const designer = await makeAssistant(prisma, h, {
    agentKind: 'shared', delegationMode: 'none', name: 'Designer', surfacePolicy: 'shared',
  })
  const connect = () => prisma.$transaction((tx) => grantOwnerAssistantMailboxAccess(tx, {
    connectionId: h.ids.mailboxPersonal, organizationId: h.ids.organizationId,
    ownerUserId: h.ids.users.member, source: 'mailbox',
  }))
  assert.deepEqual(await connect(), [assistant.id])
  assert.deepEqual(await connect(), [assistant.id], 'connecting again writes no second row')
  assert.deepEqual(await prisma.mailboxConnectionAgentAccess.findMany({
    where: { connectionId: h.ids.mailboxPersonal }, select: { agentId: true, grantedByUserId: true },
  }), [{ agentId: assistant.id, grantedByUserId: h.ids.users.member }])
  const reach = (agentId: string, effectiveUserId: string | null) => listReachableMailboxes(prisma, {
    agentId, effectiveUserId, organizationId: h.ids.organizationId,
  })
  assert.deepEqual((await reach(assistant.id, h.ids.users.member)).map((entry) => [entry.connection.id, entry.basis]),
    [[h.ids.mailboxPersonal, { scopeType: 'user', scopeId: h.ids.users.member }]],
    'the assistant works in it for its owner, and what it reads stays the owner’s')
  for (const stranger of [h.ids.users.other, h.ids.users.admin, null]) {
    assert.deepEqual(await reach(assistant.id, stranger), [], 'never for anybody else')
  }
  assert.deepEqual(await reach(designer.id, h.ids.users.member), [], 'no other agent is allowed by a connect')
  h.as('member')
  assert.equal((await grants(h, h.ids.mailboxPersonal)).agents.find((row) => row.agentId === assistant.id)?.allowed,
    true, 'the account page shows the assistant as allowed')
  assert.equal((await allow(h, h.ids.mailboxPersonal, assistant.id, false)).statusCode, 200)
  assert.deepEqual(await reach(assistant.id, h.ids.users.member), [], 'the owner can still switch it off')
})

// This org has one system assistant. The grant is one row per mailbox, issued by
// its owner, and never changes that assistant's tool policy.
databaseTest('the owner can allow and revoke their assistant on the existing account page', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const assistant = await makeAssistant(prisma, h, { toolPolicy: { mailbox_read: false } })
  h.as('member')
  const before = (await grants(h, h.ids.mailboxPersonal)).agents.find((row) => row.agentId === assistant.id)
  assert.equal(before?.allowed, false)
  assert.equal(before?.tools, 'on', 'the assistant intrinsically holds builtins; the account has its own switch')
  const reach = (effectiveUserId: string | null) => listReachableMailboxes(prisma, {
    agentId: assistant.id, effectiveUserId, organizationId: h.ids.organizationId,
  })
  assert.deepEqual(await reach(h.ids.users.member), [], 'without its row the assistant has no access')
  assert.equal((await allow(h, h.ids.mailboxPersonal, assistant.id, true)).statusCode, 200)
  const row = await prisma.mailboxConnectionAgentAccess.findUniqueOrThrow({
    where: { connectionId_agentId: { connectionId: h.ids.mailboxPersonal, agentId: assistant.id } },
  })
  assert.equal(row.grantedByUserId, h.ids.users.member)
  const detail = await h.app.inject({ method: 'GET', url: `/api/accounts/mailbox:${h.ids.mailboxPersonal}` })
  assert.deepEqual(AccountDetailSchema.parse(JSON.parse(detail.body).data).usedIn.agents,
    [{ id: assistant.id, name: 'Personal Assistant', reason: 'may_use' }],
    'Used in names the private owner’s assistant beside its existing access switch')
  const mine = await reach(h.ids.users.member)
  assert.deepEqual(mine.map((entry) => [entry.connection.id, entry.basis]), [[h.ids.mailboxPersonal,
    { scopeType: 'user', scopeId: h.ids.users.member }]])
  assert.deepEqual(await reach(h.ids.users.other), [])
  assert.deepEqual(await reach(null), [])
  assert.deepEqual((await prisma.agent.findUniqueOrThrow({ where: { id: assistant.id } })).toolPolicy,
    { mailbox_read: false }, 'granting one account does not mutate the assistant')
  assert.equal((await allow(h, h.ids.mailboxPersonal, assistant.id, false)).statusCode, 200)
  assert.deepEqual(await reach(h.ids.users.member), [], 'revocation affects the next discovery')
})

databaseTest('private assistant grants exclude team mail, other owners and other system agents', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const assistant = await makeAssistant(prisma, h)
  const designer = await makeAssistant(prisma, h, {
    agentKind: 'shared', delegationMode: 'none', name: 'Designer', surfacePolicy: 'shared',
  })
  h.as('member')
  const listed = (await grants(h, h.ids.mailboxPersonal)).agents.map((row) => row.agentId)
  assert.ok(listed.includes(assistant.id))
  const foreignAgent = await prisma.agent.create({ data: {
    name: 'Other team', organizationId: h.ids.organizationId, teamId: h.ids.foreignTeam, visibility: 'team',
  } })
  const hiddenAgent = { id: h.ids.agentOthers }
  for (const denied of [designer, foreignAgent, hiddenAgent]) {
    assert.ok(!listed.includes(denied.id))
    assert.equal((await allow(h, h.ids.mailboxPersonal, denied.id, true)).statusCode, 404)
  }
  await assert.rejects(prisma.agent.update({
    where: { id: assistant.id }, data: { ownerUserId: h.ids.users.other },
  }), /agents_owner_requires_org_scoped_shared_agent_chk/,
  'the database prevents assigning a person as owner of the organization assistant blueprint')
  for (const person of ['admin', 'owner', 'other'] as const) {
    h.as(person)
    assert.equal((await allow(h, h.ids.mailboxPersonal, assistant.id, true)).statusCode, 403,
      'organisation administration is not private ownership')
  }
  h.as('admin')
  assert.ok(!(await grants(h, h.ids.mailboxShared)).agents.some((row) => row.agentId === assistant.id))
  assert.equal((await allow(h, h.ids.mailboxShared, assistant.id, true)).statusCode, 404)
  // A stale or manually introduced row cannot widen system-agent reach.
  await prisma.mailboxConnection.update({ where: { id: h.ids.mailboxShared }, data: { status: 'active' } })
  await prisma.mailboxConnectionAgentAccess.createMany({ data: [
    { organizationId: h.ids.organizationId, connectionId: h.ids.mailboxShared,
      agentId: assistant.id, grantedByUserId: h.ids.users.admin },
    { organizationId: h.ids.organizationId, connectionId: h.ids.mailboxPersonal,
      agentId: assistant.id, grantedByUserId: h.ids.users.admin },
    { organizationId: h.ids.organizationId, connectionId: h.ids.mailboxPersonal,
      agentId: designer.id, grantedByUserId: h.ids.users.member },
  ] })
  for (const agent of [assistant, designer]) assert.deepEqual(await listReachableMailboxes(prisma, {
    agentId: agent.id, effectiveUserId: h.ids.users.member, organizationId: h.ids.organizationId,
  }), [])
  h.as('member')
  assert.equal((await grants(h, h.ids.mailboxPersonal)).agents.find((row) => row.agentId === assistant.id)?.allowed,
    false, 'the account does not report another person’s stale grant as owner permission')
  assert.equal((await allow(h, h.ids.mailboxPersonal, assistant.id, true)).statusCode, 200)
  assert.deepEqual((await listReachableMailboxes(prisma, {
    agentId: assistant.id, effectiveUserId: h.ids.users.member, organizationId: h.ids.organizationId,
  })).map((entry) => entry.connection.id), [h.ids.mailboxPersonal],
  'the owner’s explicit choice replaces a stale issuer without granting the shared mailbox')
})

databaseTest('a grant racing ownership transfer rereads the owner under the same mailbox lock', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const assistant = await makeAssistant(prisma, h)
  let lockHeld!: () => void
  let release!: () => void
  const held = new Promise<void>((resolve) => { lockHeld = resolve })
  const released = new Promise<void>((resolve) => { release = resolve })
  const transfer = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${h.ids.mailboxPersonal}::uuid FOR UPDATE`
    await tx.mailboxConnection.update({
      where: { id: h.ids.mailboxPersonal }, data: { ownerUserId: h.ids.users.other },
    })
    await tx.mailboxConnectionAgentAccess.deleteMany({ where: { connectionId: h.ids.mailboxPersonal } })
    lockHeld()
    await released
  })
  await held
  const pendingGrant = setMailboxAgentAccess(prisma, {
    teamId: h.ids.team,
    organizationId: h.ids.organizationId, connectionId: h.ids.mailboxPersonal,
    agentId: assistant.id, grantedByUserId: h.ids.users.member, allowed: true,
  })
  const rejection = assert.rejects(pendingGrant,
    (error: unknown) => error instanceof MailboxConnectionError && error.refusal === 'not_permitted')
  release()
  await transfer
  await rejection
  assert.equal(await prisma.mailboxConnectionAgentAccess.count({ where: { connectionId: h.ids.mailboxPersonal } }), 0)
  await setMailboxAgentAccess(prisma, {
    teamId: h.ids.team,
    organizationId: h.ids.organizationId, connectionId: h.ids.mailboxPersonal,
    agentId: assistant.id, grantedByUserId: h.ids.users.other, allowed: true,
  })
  const reached = await listReachableMailboxes(prisma, {
    organizationId: h.ids.organizationId, agentId: assistant.id, effectiveUserId: h.ids.users.other,
  })
  assert.equal(reached[0]?.connection.id, h.ids.mailboxPersonal, 'the new owner can give their own explicit grant')
})

// The backfill is the migration's own SQL. It runs inside a transaction that is
// rolled back, so the shared test database keeps no trace of it.
databaseTest('the backfill allows the assistant on private mail and keeps an earlier switch-off', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const assistant = await makeAssistant(prisma, h)
  // Another person's private mailbox: they allowed their assistant once and switched it off again.
  const declined = await prisma.mailboxConnection.create({ data: {
    address: 'other@example.test', createdByUserId: h.ids.users.other, imapHost: 'imap.example.test', imapPort: 993,
    label: 'Other mail', organizationId: h.ids.organizationId, ownerUserId: h.ids.users.other,
    smtpHost: 'smtp.example.test', smtpPort: 587, username: 'other@example.test',
  } })
  h.as('other')
  assert.equal((await allow(h, declined.id, assistant.id, true)).statusCode, 200)
  assert.equal((await allow(h, declined.id, assistant.id, false)).statusCode, 200)
  assert.equal(await prisma.auditLog.count({ where: {
    action: 'mailbox.access.revoked', organizationId: h.ids.organizationId, resourceId: declined.id,
  } }), 1, 'the switch-off is on record, which is what the backfill reads')

  const sql = await readFile(new URL(
    '../prisma/historical-test-fixtures/20261202120000_private_mailbox_assistant_access/migration.sql', import.meta.url), 'utf8')
  const statements = sql.replace(/^--.*$/gm, '').split(';').map((statement) => statement.trim()).filter(Boolean)
  assert.equal(statements.length, 2, 'one statement for password mailboxes, one for Gmail')
  class RolledBack extends Error {
    constructor(readonly mailboxes: unknown, readonly gmail: unknown) { super('rolled back') }
  }
  const seen = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      'CREATE TEMP TABLE "gmail_mailbox_agent_access" (connection_id uuid NOT NULL, agent_id uuid NOT NULL, owner_user_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (connection_id, agent_id)) ON COMMIT DROP',
    )
    for (const statement of statements) await tx.$executeRawUnsafe(statement)
    const gmailRows = await tx.$queryRawUnsafe<Array<{ connectionId: string; ownerUserId: string }>>(
      'SELECT connection_id::text AS "connectionId", owner_user_id::text AS "ownerUserId" FROM "gmail_mailbox_agent_access" WHERE agent_id = $1::uuid',
      assistant.id,
    )
    throw new RolledBack(
      await tx.mailboxConnectionAgentAccess.findMany({
        select: { connectionId: true, grantedByUserId: true }, where: { agentId: assistant.id },
      }),
      gmailRows,
    )
  }).catch((error: unknown) => {
    if (!(error instanceof RolledBack)) throw error
    return error
  })
  assert.deepEqual(seen.mailboxes, [{ connectionId: h.ids.mailboxPersonal, grantedByUserId: h.ids.users.member }],
    'the owner’s own grant on their private mailbox: not the team’s, and not the one switched off')
  assert.deepEqual(seen.gmail, [{ connectionId: h.ids.comms, ownerUserId: h.ids.users.member }],
    'Gmail only where the sign-in holds a mail permission')
  assert.equal(await prisma.mailboxConnectionAgentAccess.count({ where: { agentId: assistant.id } }), 0)
})
