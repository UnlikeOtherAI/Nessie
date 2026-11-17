import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  CommsCredentialCoordinatorError,
  selectUserMicrosoftConnection,
} from '../src/index.js'

/**
 * The Microsoft credential chokepoint fails closed: every tool call and the
 * Teams call link select through `selectUserMicrosoftConnection`, so a
 * connection is used only when Microsoft granted the capability's permissions,
 * the person has not blocked it here, and exactly one account qualifies.
 */

const ORGANIZATION = '00000000-0000-4000-8000-0000000000a1'
const TEAM = '00000000-0000-4000-8000-0000000000a2'
const USER = '00000000-0000-4000-8000-0000000000a3'

type Row = { id: string; status: string; grantedScopes: string[]; disabledCapabilities: string[] }

const prismaWith = (rows: Row[]) => {
  const queries: Array<Record<string, unknown>> = []
  const prisma = {
    commsConnection: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        queries.push(where)
        return rows.filter((row) => !where.id || row.id === where.id)
      },
    },
  } as unknown as PrismaClient
  return { prisma, queries }
}

const input = (capabilityId: Parameters<typeof selectUserMicrosoftConnection>[1]['capabilityId']) => ({
  organizationId: ORGANIZATION, teamId: TEAM, userId: USER, capabilityId,
})

const refusal = async (call: Promise<unknown>): Promise<string> => {
  try {
    await call
  } catch (error) {
    assert.ok(error instanceof CommsCredentialCoordinatorError)
    return error.code
  }
  assert.fail('the selection should have refused')
}

const row = (id: string, grantedScopes: string[], extra: Partial<Row> = {}): Row => ({
  id, status: 'active', grantedScopes, disabledCapabilities: [], ...extra,
})

test('reads only the caller’s own Microsoft accounts in the selected team', async () => {
  const { prisma, queries } = prismaWith([row('one', ['Calendars.Read'])])
  assert.deepEqual(await selectUserMicrosoftConnection(prisma, input('outlook.calendar.read')), { id: 'one' })
  assert.equal(queries[0]?.provider, 'microsoft')
  assert.equal(queries[0]?.ownerUserId, USER)
  assert.equal(queries[0]?.organizationId, ORGANIZATION)
  assert.equal(queries[0]?.teamId, TEAM)
})

test('no account is CONNECTION_NOT_FOUND, so the tool asks the person to connect', async () => {
  const { prisma } = prismaWith([])
  assert.equal(await refusal(selectUserMicrosoftConnection(prisma, input('teams.chats.read'))), 'CONNECTION_NOT_FOUND')
})

test('an account without the capability’s permissions is SCOPE_MISSING, never a best guess', async () => {
  // Mail import granted, Teams never asked for: a Teams read must not run.
  const { prisma } = prismaWith([row('mail-only', ['Mail.Read', 'User.Read', 'openid'])])
  assert.equal(await refusal(selectUserMicrosoftConnection(prisma, input('teams.chats.read'))), 'SCOPE_MISSING')
  // All-of: half of what `teams.teams.read` needs is not enough.
  const half = prismaWith([row('half', ['Team.ReadBasic.All'])])
  assert.equal(await refusal(selectUserMicrosoftConnection(half.prisma, input('teams.teams.read'))), 'SCOPE_MISSING')
})

test('a capability switched off here is refused although Microsoft granted it', async () => {
  const { prisma } = prismaWith([row('blocked', ['Files.ReadWrite'], { disabledCapabilities: ['excel.write'] })])
  assert.equal(await refusal(selectUserMicrosoftConnection(prisma, input('excel.write'))), 'CAPABILITY_BLOCKED')
})

test('two qualifying accounts are ambiguous; a pinned one is used', async () => {
  const rows = [row('work', ['Sites.Read.All']), row('second', ['sites.read.all'])]
  const { prisma } = prismaWith(rows)
  assert.equal(await refusal(selectUserMicrosoftConnection(prisma, input('sharepoint.read'))), 'AMBIGUOUS_ACCOUNT')
  const pinned = prismaWith(rows)
  assert.deepEqual(await selectUserMicrosoftConnection(pinned.prisma, { ...input('sharepoint.read'), connectionId: 'second' }),
    { id: 'second' })
})

test('an account that needs signing in again says so', async () => {
  const { prisma } = prismaWith([row('stale', ['Chat.Read'], { status: 'needs_reauthorization' })])
  assert.equal(await refusal(selectUserMicrosoftConnection(prisma, input('teams.chats.read'))), 'NEEDS_REAUTHORIZATION')
})

test('Graph’s resource-qualified scope spelling counts as granted', async () => {
  const { prisma } = prismaWith([row('qualified', ['https://graph.microsoft.com/OnlineMeetings.ReadWrite'])])
  assert.deepEqual(await selectUserMicrosoftConnection(prisma, input('teams.meetings.create')), { id: 'qualified' })
})
