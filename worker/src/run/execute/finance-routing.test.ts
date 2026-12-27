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
  tenant: { teamId: PERSON, organizationId: '0f100000-0000-4000-8000-000000000003' },
  actionContext: { requestId: 'finance-routing' },
} as unknown as AuthorizedActionContext)

const fakePrisma = (input: { siteAgent?: boolean }) => ({
  agent: { findUnique: async () => ({ siteAgentInstallation: input.siteAgent ? { id: 'installation' } : null }) },
}) as unknown as Pick<PrismaClient, 'agent'>

const load = (input: { siteAgent?: boolean; actor?: 'user' | 'agent'; tools?: string[] }) =>
  loadFinanceRoutingFacts(fakePrisma(input), {
    actorContext: actorContext(input.actor ?? 'user'), agentId: AGENT, toolIds: new Set(input.tools ?? []),
  })

test('a team member sees the report doorway without granting access', async () => {
  assert.deepEqual(await load({ tools: ['attachment_read'] }),
    { canReadAttachments: true, canSendReceipts: false })
  assert.deepEqual(await load({}), { canReadAttachments: false, canSendReceipts: false })
})

test('an agent-initiated run and a website assistant keep their own instructions', async () => {
  assert.equal(await load({ actor: 'agent' }), null)
  assert.equal(await load({ siteAgent: true }), null)
})

test('a Finance tool name does not establish direct access to the selected team’s records', async () => {
  assert.deepEqual(await load({ tools: ['finance_invoice_lookup', 'attachment_read'] }),
    { canReadAttachments: true, canSendReceipts: false })
})

test('the block names the export path only to a run that can read the attached file', () => {
  const readable = buildFinanceRoutingBlock({ canReadAttachments: true, canSendReceipts: false })!
  assert.match(readable, /no built-in reader or writer/)
  assert.match(readable, /\[Reports\]\(\/finance\/live\/cash\/reports\)/)
  assert.match(readable, /Freeze export under Accountant export/)
  assert.match(readable, /attachment_read/)
  assert.match(readable, /private conversation/)
  const unreadable = buildFinanceRoutingBlock({ canReadAttachments: false, canSendReceipts: false })!
  assert.doesNotMatch(unreadable, /attachment_read|Freeze export/)
  assert.match(unreadable, /Ask the person for the figures/)
  assert.equal(buildFinanceRoutingBlock(null), null)
})

test('a run that can send a mail receipt to Finance is told so, and that it still cannot read there', async () => {
  const facts = await load({ tools: ['attachment_read', 'mail_send_to_finance'] })
  assert.deepEqual(facts, { canReadAttachments: true, canSendReceipts: true })
  const block = buildFinanceRoutingBlock(facts)!
  assert.match(block, /cannot read those records/)
  assert.match(block, /mail_send_to_finance puts one email attachment into the receipts/)
  assert.doesNotMatch(block, /no built-in reader or writer/)
})

test('the block joins the system instructions once, and is absent without facts', () => {
  const system = (messages: ReturnType<typeof buildModelPrompt>) => String(messages[0]!.content)
  const plain = buildModelPrompt([], makeContext('CFO'), 'Which invoices are overdue?', null, { now })
  const told = buildModelPrompt([], makeContext('CFO'), 'Which invoices are overdue?', null,
    { now, finance: { canReadAttachments: true, canSendReceipts: false } })
  assert.doesNotMatch(system(plain), /\/finance/)
  assert.equal(system(told).split('Finance:\n').length, 2)
})
