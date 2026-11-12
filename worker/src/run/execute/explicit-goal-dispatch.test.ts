import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { createCatalogDispatch } from './catalog-dispatch.js'
import { gateExplicitGoalDispatch } from './explicit-goal-dispatch.js'

test('external open and search wait for goal binding through execute and prepare; inert browsing stays available', async () => {
  let goalOwnerId: string | null = null
  let calls = 0
  const execute = async () => { calls += 1; return { inputSummary: '', output: 'done', success: true } }
  const gate = gateExplicitGoalDispatch({ run: { findUnique: async () => ({ goalOwnerId }) } } as never,
    'run', { executeTool: execute, prepareTool: async () => ({ kind: 'execute', execute }) } as never,
    name => name.replace(/^functions\./, ''))
  for (const action of ['open', 'search']) {
    for (const server of ['reviewed-program', '', '   ', undefined]) {
      const args = { action, capabilityId: 'local-computers', server }
      const external = server === 'reviewed-program'
      const before = calls
      assert.equal((await gate.executeTool('functions.tool_catalog', args, 'call')).success, !external)
      const prepared = await gate.prepareTool('functions.tool_catalog', args, 'call')
      assert.equal(prepared.kind, 'execute')
      if (prepared.kind === 'execute') assert.equal((await prepared.execute()).success, !external)
      assert.equal(calls - before, external ? 0 : 2)
    }
  }
  goalOwnerId = 'bound-goal'
  for (const action of ['open', 'search']) {
    const args = { action, capabilityId: 'local-computers', server: 'reviewed-program' }
    assert.equal((await gate.executeTool('tool_catalog', args, 'call')).success, true)
    const prepared = await gate.prepareTool('tool_catalog', args, 'call')
    if (prepared.kind === 'execute') assert.equal((await prepared.execute()).success, true)
  }
})

test('catalogue and create_goal remain callable; ordinary tools wait for persisted binding', async () => {
  let goalOwnerId: string | null = null
  const calls: string[] = []
  const prisma = { run: { findUnique: async () => ({ goalOwnerId }) } } as unknown as Pick<PrismaClient, 'run'>
  const original = {
    executeTool: async (name: string) => {
      calls.push(name)
      if (name === 'create_goal') goalOwnerId = 'goal-one'
      return { inputSummary: '', output: 'done', success: true }
    },
    prepareTool: async (name: string) => ({ kind: 'execute' as const, execute: async () => {
      calls.push(name)
      return { inputSummary: '', output: 'done', success: true }
    } }),
  } as unknown as ReturnType<typeof createCatalogDispatch>
  const gate = gateExplicitGoalDispatch(prisma, 'run-one', original, name => name)
  const refusal = { code: 'GOAL_SETUP_REQUIRED', requiredOperation: 'create_goal' }
  assert.deepEqual(JSON.parse((await gate.executeTool('web_search', {}, 'call-1')).output), refusal)
  const prepared = await gate.prepareTool('kb_document_compose', {}, 'call-2')
  assert.equal(prepared.kind, 'execute')
  if (prepared.kind !== 'execute') return
  assert.deepEqual(JSON.parse((await prepared.execute()).output), refusal)
  assert.deepEqual(calls, [])
  assert.equal((await gate.executeTool('tool_catalog', { action: 'list' }, 'call-3')).success, true)
  assert.deepEqual(JSON.parse((await gate.executeTool('tool_catalog', {
    action: 'open', capabilityId: 'local-computers', server: 'machine',
  }, 'call-4')).output), refusal)
  assert.equal((await gate.executeTool('create_goal', {}, 'call-5')).success, true)
  assert.equal((await gate.executeTool('web_search', {}, 'call-6')).success, true)
  assert.deepEqual(calls, ['tool_catalog', 'create_goal', 'web_search'])
})
