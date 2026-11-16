import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AgentInstallPlan } from '@nessie/schemas'

import { resolveAgentInstallChoices } from '../src/index.js'

/**
 * A hire from conversation fills what it was not told with the hire dialog's
 * defaults (`admin/src/components/features/agent-store/install-view.ts`), and
 * leaves the schedules behind when there is no session to run them as.
 */

const actor = AuthorizedActionContextSchema.parse({
  actionContext: { requestId: 'request' },
  actor: { actorId: '00000000-0000-4000-8000-000000000001', actorType: 'user', roles: ['member'] },
  tenant: { organizationId: '00000000-0000-4000-8000-000000000002', teamId: '00000000-0000-4000-8000-000000000003' },
})

const plan: AgentInstallPlan = {
  apps: [
    { appSlug: 'crm', catalogueKey: 'crm', name: 'CRM', state: 'connected' },
    { appSlug: 'mail', catalogueKey: 'mail', name: 'Mail', state: 'connectable' },
  ],
  counts: { checklists: 0, documents: 2, examples: 0, lessons: 1, procedures: 0, schedules: 1 },
  grants: ['mailbox'],
  modelHint: null,
  modelTier: 'medium',
  name: 'Refund Desk',
  teamName: 'Support',
  tools: [{ id: 'web_search', name: 'Web search' }, { id: 'web_fetch', name: 'Web fetch' }],
}

// An explicit level never reads the model catalogue, so no database is needed.
const prisma = {} as PrismaClient
const deps = (ledgerSigningConfigured: boolean) => ({
  ledgerSigningConfigured,
  modelCatalogue: async () => { throw new Error('an explicit level reads no catalogue') },
})

test('omitted choices take the hire dialog’s defaults', async () => {
  const resolved = await resolveAgentInstallChoices(prisma, deps(false), actor, plan,
    { modelTier: 'medium', visibility: 'private' })
  assert.equal(resolved.kind, 'ready')
  if (resolved.kind !== 'ready') return
  assert.deepEqual(resolved.body, {
    apps: ['crm'],
    include: { checklists: false, documents: true, learned: true, schedules: true },
    modelSubscriptionId: null,
    modelTier: 'medium',
    name: 'Refund Desk',
    tools: ['web_search', 'web_fetch'],
    visibility: 'private',
  })
  assert.equal(resolved.schedulesLeftBehind, false)
})

test('a named choice wins over its default, and nothing is offered that the listing lacks', async () => {
  const resolved = await resolveAgentInstallChoices(prisma, deps(false), actor, plan, {
    apps: [], include: { documents: false, checklists: true }, modelTier: 'high', name: '  Refunds  ',
    tools: ['web_search'], visibility: 'team',
  })
  assert.equal(resolved.kind, 'ready')
  if (resolved.kind !== 'ready') return
  assert.deepEqual(resolved.body.include, { checklists: false, documents: false, learned: true, schedules: true })
  assert.deepEqual([resolved.body.name, resolved.body.modelTier, resolved.body.apps, resolved.body.tools],
    ['Refunds', 'high', [], ['web_search']])
})

test('without a session to run them as, the schedules are left behind and said to be', async () => {
  // A deployment that signs Ledger calls needs the person's UOA identity for a schedule; this actor has none.
  const resolved = await resolveAgentInstallChoices(prisma, deps(true), actor, plan,
    { modelTier: 'medium', visibility: 'team' })
  assert.equal(resolved.kind, 'ready')
  if (resolved.kind !== 'ready') return
  assert.equal(resolved.body.include.schedules, false)
  assert.equal(resolved.schedulesLeftBehind, true)

  const declined = await resolveAgentInstallChoices(prisma, deps(true), actor, plan,
    { include: { schedules: false }, modelTier: 'medium', visibility: 'team' })
  assert.equal(declined.kind === 'ready' && declined.schedulesLeftBehind, false, 'a declined schedule is not left behind')
})
