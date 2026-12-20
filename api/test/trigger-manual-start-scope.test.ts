import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { mapTriggerRecord } from '@nessie/team-admin'
import { ownManualStartDeliveryWhere } from '../src/services/manual-start-visibility.js'
import { triggerOperationWhere } from '../src/services/trigger-operation-scope.js'

test('triggerOperationWhere admits caller-owned manual start receipts for system agents without a room', () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const viewerUserId = randomUUID()
  const triggerId = randomUUID()

  const where = triggerOperationWhere({ organizationId, teamId, triggerId, viewerUserId })
  const andClauses = Array.isArray(where.AND) ? where.AND : []
  const teamClause = andClauses.find(
    (clause) => clause && typeof clause === 'object' && 'OR' in clause && Array.isArray(clause.OR),
  ) as { OR: unknown[] } | undefined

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
  const anonymousAnd = Array.isArray(anonymousWhere.AND) ? anonymousWhere.AND : []
  const anonymousTeam = anonymousAnd.find(
    (clause) => clause && typeof clause === 'object' && 'OR' in clause && Array.isArray(clause.OR),
  ) as { OR: unknown[] } | undefined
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
