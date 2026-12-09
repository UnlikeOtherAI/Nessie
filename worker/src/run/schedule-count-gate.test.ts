import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { CONDITIONALLY_APPROVAL_GATED_TOOL_IDS, isPersonApprovedTool } from '@nessie/runtime'
import { buildScheduleCountApprovalHook, SCHEDULES_BEFORE_APPROVAL } from './schedule-count-gate.js'
import type { RunContext } from './execute/types.js'

const ORG = '00000000-0000-4000-8000-000000000001'
const TEAM = '00000000-0000-4000-8000-000000000002'
const PERSON = '00000000-0000-4000-8000-000000000003'
const OWNER = '00000000-0000-4000-8000-000000000004'

const gate = (active: number, actorType: 'user' | 'system' = 'user') => {
  const counted: unknown[] = []
  const prisma = { agentTrigger: { count: async (args: unknown) => { counted.push(args); return active } } }
  const actorContext = {
    actor: { actorType, actorId: actorType === 'user' ? PERSON : 'scheduler', roles: [] },
    tenant: { organizationId: ORG, teamId: TEAM },
    actionContext: { requestId: 'r', ...(actorType === 'user' ? { effectiveUserId: PERSON } : {}) },
  } as unknown as AuthorizedActionContext
  const context = {
    agent: { id: '00000000-0000-4000-8000-000000000005', ownerUserId: OWNER },
    channel: { id: '00000000-0000-4000-8000-000000000006', organizationId: ORG, owningTeamId: TEAM },
  } as unknown as RunContext
  return { counted, hook: buildScheduleCountApprovalHook(prisma as unknown as PrismaClient, context, actorContext) }
}

test('a schedule past the owner\'s 25th active one waits for their approval, never a refusal', async () => {
  const below = gate(SCHEDULES_BEFORE_APPROVAL - 1)
  assert.deepEqual(await below.hook({ toolName: 'schedule_task', args: {} }), { escalate: false })
  const at = gate(SCHEDULES_BEFORE_APPROVAL)
  const asked = await at.hook({ toolName: 'schedule_message', args: {} })
  assert.equal(asked?.escalate, true)
  assert.equal(asked?.requiredApproverUserId, PERSON, 'the person who would own it approves it')
  assert.match(asked?.reason ?? '', /25 active schedules/)
})

test('a schedule nobody started asks the agent owner; other tools are not this gate\'s', async () => {
  const unattended = gate(40, 'system')
  assert.equal((await unattended.hook({ toolName: 'schedule_task', args: {} }))?.requiredApproverUserId, OWNER)
  const other = gate(40)
  assert.equal(await other.hook({ toolName: 'cancel_scheduled_task', args: {} }), null)
  assert.equal(other.counted.length, 0)
})

test('schedule tools are asked of a named person only when their gate says so', () => {
  for (const id of ['schedule_task', 'schedule_message']) {
    assert.equal(CONDITIONALLY_APPROVAL_GATED_TOOL_IDS.has(id), true)
    assert.equal(isPersonApprovedTool(id), true)
  }
  assert.equal(isPersonApprovedTool('list_scheduled_tasks'), false)
})
