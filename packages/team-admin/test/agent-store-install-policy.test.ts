import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { AgentInstallBody } from '@nessie/schemas'

import { buildInstalledToolPolicy } from '../src/agent-store/install/tool-policy.js'
import { snapshotConfig } from './agent-store-db-fixture.js'

const body = (apps: string[]): AgentInstallBody => ({
  apps, include: { checklists: false, documents: false, learned: false, schedules: false },
  model: 'model', modelSubscriptionId: null, name: 'Agent', provider: 'openai', tools: [], visibility: 'team',
})

test('connected app selection maps only declared stable tool ids and leaves grants absent', async () => {
  const row = (app: string, toolId: string, explicit = false) => ({
    id: randomUUID(), metadata: explicit ? { requiresExplicitGrant: true } : {}, scopeKey: 'team:team', toolId,
    mcpInstance: { catalogEntry: { slug: app, label: app, displayName: app } },
  })
  const kept = row('app', 'read')
  const newOperation = row('app', 'write')
  const unrelated = row('unrelated', 'read')
  const explicit = row('app', 'protected', true)
  const rows = [kept, newOperation, unrelated, explicit]
  const prisma = {
    toolRegistryEntry: { findMany: async (input: { where: { id?: { in: string[] } } }) =>
      input.where.id ? rows.filter((entry) => input.where.id?.in.includes(entry.id)) : rows },
  } as unknown as PrismaClient
  const ordinary = BUILTIN_TOOL_DEFINITIONS.find((tool) => !tool.requiresExplicitGrant && !tool.projectDelegatedOnly)
  assert.ok(ordinary)
  const config = snapshotConfig({ tools: [{ id: ordinary.id, name: ordinary.label }], apps: [{ catalogueKey: 'app', name: 'App', toolIds: ['read', 'protected'] }] })
  const policy = await buildInstalledToolPolicy(prisma, { organizationId: 'org', teamId: 'team' }, config,
    [{ appSlug: 'app', catalogueKey: 'app', name: 'App', state: 'connected' }], body(['app']))
  assert.equal(policy[kept.id], undefined, 'the declared default-on operation stays on')
  assert.equal(policy[newOperation.id], false, 'destination-only operation stays off')
  assert.equal(policy[unrelated.id], false, 'an unrelated destination app stays off')
  assert.equal(policy[explicit.id], undefined, 'the store grants no protected operation')
  assert.equal(policy[ordinary.id], false, 'an unticked builtin stays off')
  const declined = await buildInstalledToolPolicy(prisma, { organizationId: 'org', teamId: 'team' }, config,
    [{ appSlug: 'app', catalogueKey: 'app', name: 'App', state: 'connected' }], body([]))
  assert.equal(declined[kept.id], false, 'unticking the app switches its ordinary operation off')
})
