import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { buildFinanceRoutingBlock, loadFinanceRoutingFacts } from './finance-routing.js'
import { makeContext } from './prompt.fixture.js'
import { buildModelPrompt } from './prompt.js'

const PERSON = '0f100000-0000-4000-8000-000000000001'
const AGENT = '0f100000-0000-4000-8000-000000000002'
const now = new Date('2026-11-27T09:00:00.000Z')

const actorContext = (actorType: 'user' | 'agent'): AuthorizedActionContext => ({
  actor: { actorType, actorId: PERSON, roles: ['member'] },
  tenant: { organizationId: '0f100000-0000-4000-8000-000000000003' },
  actionContext: { requestId: 'finance-routing' },
} as unknown as AuthorizedActionContext)

const fakePrisma = (input: { superAdmin: boolean; siteAgent?: boolean }) => {
  const calls: unknown[] = []
  const prisma = {
    user: { findUnique: async (query: unknown) => { calls.push(query); return { superAdmin: input.superAdmin } } },
    agent: { findUnique: async (query: unknown) => {
      calls.push(query)
      return { siteAgentInstallation: input.siteAgent ? { id: 'installation' } : null }
    } },
  }
  return { prisma: prisma as unknown as Pick<PrismaClient, 'agent' | 'user'>, calls }
}

const load = (input: { superAdmin: boolean; siteAgent?: boolean; actor?: 'user' | 'agent'; tools?: string[] }) =>
  loadFinanceRoutingFacts(fakePrisma(input).prisma, {
    actorContext: actorContext(input.actor ?? 'user'), agentId: AGENT, toolIds: new Set(input.tools ?? []),
  })

test('only a person who can open Finance is told where its records are', async () => {
  assert.deepEqual(await load({ superAdmin: true, tools: ['attachment_read'] }), { canReadAttachments: true })
  assert.deepEqual(await load({ superAdmin: true }), { canReadAttachments: false })
  assert.equal(await load({ superAdmin: false }), null)
})

test('an agent-initiated run and a website assistant keep their own instructions', async () => {
  assert.equal(await load({ superAdmin: true, actor: 'agent' }), null)
  assert.equal(await load({ superAdmin: true, siteAgent: true }), null)
})

test('a run holding any Finance tool is not told it has none, and reads nothing to decide that', async () => {
  const { prisma, calls } = fakePrisma({ superAdmin: true })
  assert.equal(await loadFinanceRoutingFacts(prisma, {
    actorContext: actorContext('user'), agentId: AGENT, toolIds: new Set(['finance_native_read']),
  }), null)
  assert.equal(calls.length, 0)
})

test('the block names the export path only to a run that can read the attached file', () => {
  const readable = buildFinanceRoutingBlock({ canReadAttachments: true })!
  assert.match(readable, /You cannot open or change those records from here/)
  assert.match(readable, /\[Reports\]\(\/finance\/live\/cash\/reports\)/)
  assert.match(readable, /Freeze export under Accountant export/)
  assert.match(readable, /attachment_read/)
  const unreadable = buildFinanceRoutingBlock({ canReadAttachments: false })!
  assert.doesNotMatch(unreadable, /attachment_read|Freeze export/)
  assert.match(unreadable, /Ask the person for the figures/)
  assert.equal(buildFinanceRoutingBlock(null), null)
})

test('the block joins the system instructions once, and is absent without facts', () => {
  const system = (messages: ReturnType<typeof buildModelPrompt>) => String(messages[0]!.content)
  const plain = buildModelPrompt([], makeContext('CFO'), 'Which invoices are overdue?', null, { now })
  const told = buildModelPrompt([], makeContext('CFO'), 'Which invoices are overdue?', null,
    { now, finance: { canReadAttachments: true } })
  assert.doesNotMatch(system(plain), /\/finance/)
  assert.equal(system(told).split('Finance:\n').length, 2)
})
