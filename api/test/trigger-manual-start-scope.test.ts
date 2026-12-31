import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { mapTriggerRecord } from '@nessie/team-admin'
import { ownManualStartDeliveryWhere } from '../src/services/manual-start-visibility.js'
import { triggerOperationWhere } from '../src/services/trigger-operation-scope.js'

/** The team boundary is the clause of alternatives that does not name the trigger, as the viewer's own scope does. */
const teamClauseOf = (where: ReturnType<typeof triggerOperationWhere>) => [where.AND ?? []].flat()
  .find((clause) => Array.isArray(clause.OR) && !('id' in clause)) as { OR: unknown[] } | undefined

test('triggerOperationWhere admits caller-owned manual start receipts for system agents without a room', () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const viewerUserId = randomUUID()
  const triggerId = randomUUID()

  const where = triggerOperationWhere({ organizationId, teamId, triggerId, viewerUserId })
  const teamClause = teamClauseOf(where)

  assert.ok(teamClause, 'expected team boundary OR clause')
  const expectedManualStartArm = {
    type: 'manual',
    deliveries: { some: ownManualStartDeliveryWhere({ organizationId, teamId, userId: viewerUserId }) },
  }
  assert.ok(
    teamClause.OR.some((arm) => JSON.stringify(arm) === JSON.stringify(expectedManualStartArm)),
    'expected caller-owned manual start receipt arm in triggerInTeamWhere',
  )

  const anonymousWhere = triggerOperationWhere({ organizationId, teamId, triggerId, viewerUserId: null })
  const anonymousTeam = teamClauseOf(anonymousWhere)
  assert.ok(anonymousTeam)
  assert.equal(
    anonymousTeam.OR.some((arm) => Boolean(arm && typeof arm === 'object' && 'type' in arm && arm.type === 'manual')),
    false,
    'anonymous scope must not match manual start receipts',
  )
})

test('mapTriggerRecord exposes resolved agentName when agent relation is selected', () => {
  const now = new Date('2026-12-20T12:00:00.000Z')
  const baseRow = {
    agentId: randomUUID(),
    config: {},
    createdAt: now,
    description: null,
    enabled: false,
    id: randomUUID(),
    lastFiredAt: now,
    name: null,
    nextRunAt: null,
    reportThreadId: null,
    status: 'paused' as const,
    targetChannelId: null,
    targetThreadId: null,
    type: 'manual' as const,
    updatedAt: now,
    workflowInstallationId: null,
  }

  const withName = mapTriggerRecord({ ...baseRow, agent: { name: 'Agent Designer' } })
  assert.equal(withName.agentName, 'Agent Designer')

  const withoutName = mapTriggerRecord(baseRow)
  assert.equal(withoutName.agentName, undefined)
})
