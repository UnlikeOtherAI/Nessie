import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { teamScopeViewer, visibleUserAlertWhere } from '@nessie/db'
import {
  attachRequestAdmissionFacts,
  requestAdmissionFactsOf,
  retireRequestAdmissionFacts,
} from '../src/services/request-admission-cache.js'

const UUID = '00000000-0000-4000-8000-000000000001'

test('request admission facts bind strictly to actor tenant and retire on response', () => {
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: parseUserId(UUID), roles: ['owner'] },
    tenant: {
      organizationId: parseOrganizationId(UUID),
      projectId: parseProjectId(UUID),
      teamId: parseTeamId(UUID),
    },
    actionContext: { requestId: randomUUID(), sessionId: randomUUID() },
  }
  attachRequestAdmissionFacts(actor, {
    externalOrgId: null,
    isGuest: false,
    localRole: 'owner',
    organizationId: UUID,
    teamId: UUID,
    teamSectionPolicy: { defaults: ['admin'], overrides: {} },
    userId: UUID,
  })
  assert.equal(requestAdmissionFactsOf(actor)?.isGuest, false)
  // Mutating tenant breaks the binding so mismatched facts are never reused.
  actor.tenant.teamId = parseTeamId('00000000-0000-4000-8000-000000000002')
  assert.equal(requestAdmissionFactsOf(actor), undefined)
  actor.tenant.teamId = parseTeamId(UUID)
  assert.equal(requestAdmissionFactsOf(actor)?.localRole, 'owner')
  retireRequestAdmissionFacts(actor)
  assert.equal(requestAdmissionFactsOf(actor), undefined)
})

test('request admission facts are never used for a guest known only by their live role', () => {
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: parseUserId(UUID), roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(UUID), teamId: parseTeamId(UUID) },
    actionContext: {
      requestId: randomUUID(),
      sessionId: randomUUID(),
      uoaIdentity: { organizationId: 'org_1', subject: 'user_1', teamId: 'team_1', tokenVersion: 1 },
      uoaTeamRoles: { team_1: 'member' },
    },
  }
  // Nessie has no guest record for this person, so its own policy is a full member's.
  attachRequestAdmissionFacts(actor, {
    externalOrgId: 'org_1',
    isGuest: false,
    organizationId: UUID,
    teamId: UUID,
    teamSectionPolicy: { defaults: ['projects', 'search', 'admin'], overrides: {} },
    userId: UUID,
  })
  assert.equal(requestAdmissionFactsOf(actor)?.isGuest, false)
  actor.actionContext.uoaTeamRoles = { team_1: 'guest' }
  assert.equal(requestAdmissionFactsOf(actor), undefined)
})

test('teamScopeViewer elides guest subqueries only when live-verified non-guest', () => {
  assert.equal(teamScopeViewer(UUID, false), null)
  assert.equal(teamScopeViewer(UUID, true), UUID)
  assert.equal(teamScopeViewer(UUID, undefined), UUID)

  const nonGuestWhere = JSON.stringify(visibleUserAlertWhere({
    organizationId: UUID,
    teamId: UUID,
    userId: UUID,
    onlyKinds: ['mention', 'task_assigned'],
    viewerIsGuest: false,
  }))
  const unknownGuestWhere = JSON.stringify(visibleUserAlertWhere({
    organizationId: UUID,
    teamId: UUID,
    userId: UUID,
    onlyKinds: ['mention', 'task_assigned'],
  }))
  assert.equal(nonGuestWhere.includes('guestSetups'), false)
  assert.equal(unknownGuestWhere.includes('guestSetups'), true)
})
