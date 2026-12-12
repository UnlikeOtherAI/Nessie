import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { type AuthorizedActionContext } from '@nessie/schemas'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'
import { hasNativeAppReach } from './native-app-reach.js'
import { makeContext } from './prompt.fixture.js'
import { createMailboxReachDelegates } from '../pa-tools/mailbox-reach.fixture.js'

const actorContext = { actor: { actorType: 'user', actorId: 'person' },
  tenant: { organizationId: 'o', teamId: 'selected-team' }, actionContext: {} } as AuthorizedActionContext
const context = { ...makeContext('Private helper'), channel: {
  ...makeContext('Private helper').channel, owningTeamId: 'selected-team',
} }
type ReachMailbox = { id: string; organizationId: string; status: string;
  ownerUserId: string | null; teamId: string | null; clientsOnly?: boolean }

test('native app use requires a live account, every scope and an unblocked capability in the selected team', async () => {
  const account = { id: 'connection', status: 'active', disabledCapabilities: [] as string[],
    grantedScopes: getGoogleCapability('gmail.read').scopes }
  const ownedAccount = { organizationId: 'o', ownerUserId: 'person', teamId: 'selected-team',
    provider: 'google', status: { not: 'disconnected' } }
  let rows: Array<typeof account> = []
  let mailboxAgentAllowed = false
  let reads = 0
  const prisma = {
    operationReceipt: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.scopeKind, 'gmail_mailbox_agent_access')
        assert.equal(where.operationKey, context.agent.id)
        assert.equal(where.inputHash, 'person')
        return mailboxAgentAllowed ? rows.map((row) => ({ scopeId: row.id })) : []
      },
    },
    commsConnection: {
      findMany: async ({ where }: Prisma.CommsConnectionFindManyArgs) => {
        reads += 1
        assert.deepEqual(where, { ...ownedAccount, id: { in: rows.map((row) => row.id) } })
        return mailboxAgentAllowed ? rows : []
      },
      findFirst: async ({ where, select }: Prisma.CommsConnectionFindFirstArgs) => {
        reads += 1
        assert.deepEqual(where, ownedAccount)
        assert.deepEqual(select, { id: true })
        return rows[0] ? { id: rows[0].id } : null
      },
    },
  } as unknown as PrismaClient
  const input = { actorContext, context, catalog: { hasOperation: (name: string) => name === 'gmail_search' } }
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [account]
  assert.equal(await hasNativeAppReach(prisma, input), false, 'an owned account still needs a grant to the agent')
  mailboxAgentAllowed = true
  assert.equal(await hasNativeAppReach(prisma, input), true)
  rows = [{ ...account, disabledCapabilities: ['gmail.read'] }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ ...account, grantedScopes: [] }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ ...account, status: 'needs_reauthorization' }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [account, { ...account, id: 'second' }]
  assert.equal(await hasNativeAppReach(prisma, input), true, 'multiple allowed accounts are partial access')
  const readsBeforeNarrowing = reads
  assert.equal(await hasNativeAppReach(prisma, { ...input, catalog: { hasOperation: () => false } }), false)
  assert.equal(reads, readsBeforeNarrowing, 'a narrowed helper does not inspect the parent’s accounts')
})

test('mailbox reach stays inside the selected team and the effective owner', async () => {
  const row: ReachMailbox = {
    id: 'mailbox', organizationId: 'o', status: 'active', teamId: 'selected-team', ownerUserId: null,
  }
  let rows: ReachMailbox[] = []
  let granted = true
  const delegates = createMailboxReachDelegates({
    agent: { id: context.agent.id, organizationId: 'o' }, connections: () => rows,
    grants: () => granted ? [{ connectionId: row.id, agentId: context.agent.id, grantedByUserId: 'person' }] : [],
  })
  const prisma = delegates as unknown as PrismaClient
  const input = { actorContext, context, catalog: { hasOperation: (name: string) => name === 'mailbox_search' } }
  rows = [{ ...row, teamId: 'other-team' }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ ...row, teamId: null, ownerUserId: 'someone-else' }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ ...row, teamId: null, ownerUserId: 'person' }]
  assert.equal(await hasNativeAppReach(prisma, input), true, 'an explicitly granted owner mailbox has a user basis')
  granted = false
  assert.equal(await hasNativeAppReach(prisma, input), false, 'a tool grant cannot replace a mailbox access row')
  granted = true
  rows = [{ ...row, clientsOnly: true }]
  assert.equal(await hasNativeAppReach(prisma, input), false, 'a Clients-only grant cannot expose native mail')
  rows = [row]
  assert.equal(await hasNativeAppReach(prisma, input), true)
  const queryCount = delegates.agentQueries.length
  assert.equal(await hasNativeAppReach(prisma, { ...input, catalog: { hasOperation: () => false } }), false)
  assert.equal(delegates.agentQueries.length, queryCount, 'a narrowed helper does not inspect parent mailboxes')
})

test('the Personal Assistant has native mail reach only through its current owner-issued private grant', async () => {
  const row: ReachMailbox = {
    id: 'mailbox', organizationId: 'o', status: 'active', ownerUserId: 'person', teamId: null,
  }
  let rows: ReachMailbox[] = [row]
  let grantIssuer = 'person'
  const delegates = createMailboxReachDelegates({
    agent: { id: context.agent.id, organizationId: 'o', systemManaged: true,
      agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user' },
    connections: () => rows,
    grants: () => [{ connectionId: row.id, agentId: context.agent.id, grantedByUserId: grantIssuer }],
  })
  const prisma = delegates as unknown as PrismaClient
  const input = { actorContext,
    context: { ...context, agent: { ...context.agent, agentKind: 'personal_assistant' as const } },
    catalog: { hasOperation: (name: string) => name === 'mailbox_read' } }
  assert.equal(await hasNativeAppReach(prisma, input), true)
  grantIssuer = 'previous-owner'
  assert.equal(await hasNativeAppReach(prisma, input), false)
  grantIssuer = 'person'
  rows = [{ ...row, ownerUserId: 'someone-else' }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ ...row, ownerUserId: null, teamId: 'selected-team' }]
  assert.equal(await hasNativeAppReach(prisma, input), false, 'a system PA cannot acquire shared mailbox reach')
})
