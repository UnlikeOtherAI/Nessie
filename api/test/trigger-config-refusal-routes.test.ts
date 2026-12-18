import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { EmailTriggerSetupError } from '@nessie/team-admin'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { registerTriggerRoutes } from '../src/routes/triggers.js'

// A `ticket_changed` trigger is refused field by field: both the create and
// the update route answer 400 `TRIGGER_CONFIG_REFUSED` with the first field as
// `error.field` and every refusal in `error.details`, instead of the generic
// "Trigger configuration is invalid" the other types keep.

const AGENT_ID = '31000000-0000-4000-8000-000000000001'
const CHANNEL_ID = '31000000-0000-4000-8000-000000000003'
const ORGANIZATION_ID = '31000000-0000-4000-8000-000000000005'
const TRIGGER_ID = '31000000-0000-4000-8000-000000000007'

const actorContext: AuthorizedActionContext = {
  actor: { actorId: '31000000-0000-4000-8000-000000000004', actorType: 'user', roles: ['owner'] },
  actionContext: { requestId: 'trigger-config-refusal' },
  tenant: {
    organizationId: parseOrganizationId(ORGANIZATION_ID),
    teamId: parseTeamId('31000000-0000-4000-8000-000000000006'),
  },
}

const triggerRow = {
  agentId: AGENT_ID,
  config: {},
  createdAt: new Date(0),
  description: null,
  enabled: true,
  id: TRIGGER_ID,
  lastFiredAt: null,
  name: 'Pick up tickets',
  nextRunAt: null,
  status: 'active',
  targetChannelId: CHANNEL_ID,
  targetThreadId: null,
  type: 'ticket_changed',
  updatedAt: new Date(0),
  workflowInstallationId: null,
}

const agent = { agentKind: 'shared', id: AGENT_ID, name: 'CTO', organizationId: ORGANIZATION_ID, systemSlug: null }

// Just enough of Prisma for the refusal: the agent exists, and the channel
// the trigger names does not. Nothing is ever written.
const tx = {
  $executeRaw: async (sql: TemplateStringsArray, key: string) => {
    assert.match(sql.join('?'), /pg_advisory_xact_lock/)
    assert.equal(key, `board-research-agent:${AGENT_ID}`)
    return 0
  },
  agentTrigger: { findFirst: async () => triggerRow },
  team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null,
    project: { organization: { externalOrgId: null } } }) },
  teamMember: { count: async () => 1 },
  agent: { findUnique: async () => agent, findFirst: async () => null },
  channel: { findFirst: async () => null },
}
const prisma = {
  team: tx.team, teamMember: tx.teamMember,
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  $transaction: async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
  agent: { findUnique: async () => agent, findFirst: async () => null },
  agentTrigger: {
    create: async () => assert.fail('a refused trigger is never written'),
    findFirst: async () => triggerRow,
    update: async () => assert.fail('a refused trigger is never written'),
  },
} as unknown as PrismaClient

const buildApp = (overrides: Record<string, unknown> = {}) => {
  const app = Fastify({ logger: false })
  registerTriggerRoutes(app, {
    isAgentAccessibleToActor: async () => true,
    resolveAgentTriggerHolder: async () => ({ authorUserId: null }),
    isTriggerAccessibleToActor: async () => true,
    prisma,
    requireActorContext: () => actorContext,
    requireOrgAdmin: () => true,
    requireUserActor: () => true,
    ...overrides,
  } as unknown as Parameters<typeof registerTriggerRoutes>[1])
  return app
}

const REFUSAL = { path: 'targetChannelId', reason: 'no such channel in this organisation' }

test('creating and editing a ticket trigger answer its refusal field by field', async () => {
  const app = buildApp()
  try {
    const config = { instructions: { general: 'Read the ticket first.' } }
    for (const [method, url] of [
      ['POST', `/api/v1/workflows/agents/${AGENT_ID}/triggers`],
      ['PUT', `/api/v1/workflows/triggers/${TRIGGER_ID}`],
    ] as const) {
      const response = await app.inject({
        method,
        payload: method === 'POST' ? { config, targetChannelId: CHANNEL_ID, type: 'ticket_changed' } : { config },
        url,
      })
      assert.equal(response.statusCode, 400, `${method} ${url}: ${response.body}`)
      const body = response.json() as {
        error: { code: string; details: { refusals: unknown[] }; field: string; message: string }
      }
      assert.equal(body.error.code, 'TRIGGER_CONFIG_REFUSED')
      assert.equal(body.error.message, 'targetChannelId: no such channel in this organisation')
      assert.equal(body.error.field, 'targetChannelId')
      assert.deepEqual(body.error.details.refusals, [REFUSAL])
    }
  } finally {
    await app.close()
  }
})

test('editing a trigger answers an email refusal with its own code and status', async () => {
  const put = async (overrides: Record<string, unknown>, payload: Record<string, unknown>) => {
    const app = buildApp(overrides)
    try {
      const response = await app.inject({ method: 'PUT', payload, url: `/api/v1/workflows/triggers/${TRIGGER_ID}` })
      return [response.statusCode, (response.json() as { error: { code: string } }).error.code]
    } finally {
      await app.close()
    }
  }
  const threadId = '31000000-0000-4000-8000-000000000008'
  const row = { ...triggerRow, type: 'event', targetThreadId: threadId, eventName: null, scopeRef: null,
    managedSourceKey: null, reportThreadId: null, signingSecret: null, agent: { agentKind: 'shared', visibility: 'team' } }
  const withRow = (stored: typeof row, transaction: () => Promise<unknown>) => ({ prisma: {
    ...prisma, $transaction: transaction,
    agentTrigger: { findFirst: async () => stored, findUnique: async () => null },
  } })

  // A shared mailbox's rule whose setup can no longer be read, given another room.
  const moved = { targetChannelId: '31000000-0000-4000-8000-000000000009' }
  assert.deepEqual(await put(withRow({ ...row, config: { mailboxRouting: {} } },
    async () => assert.fail('refused before any write')), moved), [404, 'EMAIL_TRIGGER_UNAVAILABLE'])

  // Whatever the email writer refuses with, from inside its transaction or from the read that admits the edit.
  for (const [code, status] of [
    ['EMAIL_TRIGGER_UNAVAILABLE', 404], ['EMAIL_TRIGGER_UNAVAILABLE', 409],
    ['EMAIL_TRIGGER_DESTINATION_UNAVAILABLE', 409], ['EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED', 409],
    ['EMAIL_TRIGGER_READER_ACCESS_REQUIRED', 403], ['EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE', 503],
  ] as const) {
    const refuse = async () => { throw new EmailTriggerSetupError(code, 'No.', status) }
    assert.deepEqual(await put(withRow(row, refuse), { name: 'Replies' }), [status, code])
    assert.deepEqual(await put({ isTriggerAccessibleToActor: refuse }, { name: 'Replies' }), [status, code])
  }
})
