import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { MailSyncSettingsSchema } from '@nessie/schemas'
import { createAccountsHarness } from './accounts-harness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('poll settings honor private owner, selected team managers, validation and audited reset', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const url = (kind: string, id: string) => `/api/v1/identity/accounts/${kind}:${id}/mail-sync`
  const write = (address: string, minutes: unknown) => h.app.inject({ method: 'PUT', url: address,
    payload: { pollIntervalMinutes: minutes } })
  h.as('member')
  const personal = url('mailbox', h.ids.mailboxPersonal)
  const native = url('comms', h.ids.comms)
  assert.equal((await write(personal, 3)).statusCode, 200)
  assert.equal((await write(native, 7)).statusCode, 200)
  assert.equal((await write(url('comms', h.ids.commsOthers), 3)).statusCode, 404)
  assert.equal((await write(url('mailbox', h.ids.mailboxShared), 3)).statusCode, 403)
  for (const value of [0, 1441, 1.5, '5']) assert.equal((await write(personal, value)).statusCode, 400)
  h.as('admin')
  assert.equal((await write(personal, 3)).statusCode, 404)
  const shared = url('mailbox', h.ids.mailboxShared)
  assert.equal((await write(shared, 15)).statusCode, 200)
  const response = await write(shared, null)
  assert.deepEqual(MailSyncSettingsSchema.parse(response.json().data), {
    canManage: true, defaultPollIntervalMinutes: 10, pollIntervalMinutes: null,
  })
  assert.equal(await prisma.auditLog.count({ where: { organizationId: h.ids.organizationId,
    action: 'mail.sync.settings.updated', resourceId: h.ids.mailboxShared } }), 2)
})
