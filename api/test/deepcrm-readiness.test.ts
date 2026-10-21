import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  canConfigureTeamCrm,
  deepCrmApproverRefusal,
  deepCrmSessionPerson,
  deepCrmTeamRole,
} from '../src/services/deepcrm-readiness.js'

/**
 * Who stands where in a team's DeepCRM (team-enablement.md → "The products
 * entry"; approvals.md → "Who may press"): the rules the `crm` block's viewer
 * and the resolve check share.
 */

const REQUESTER = '00000000-0000-4000-8000-000000000001'
const PRESSER = '00000000-0000-4000-8000-000000000002'
const ORG = 'uoa-org'
const TEAM = 'uoa-team'

const actor = (input: {
  userId?: string
  orgRole?: 'owner' | 'admin' | 'member'
  teamRole?: string
  identity?: 'team' | 'other-org' | 'no-epoch' | 'none'
}): AuthorizedActionContext => ({
  actor: { actorId: input.userId ?? PRESSER, actorType: 'user', roles: [input.orgRole ?? 'member'] },
  tenant: { organizationId: '00000000-0000-4000-8000-00000000000a' },
  actionContext: {
    requestId: 'request',
    ...(input.teamRole ? { uoaTeamRoles: { [TEAM]: input.teamRole } } : {}),
    ...(input.identity === 'none' ? {} : {
      uoaIdentity: {
        subject: 'uoa-subject',
        organizationId: input.identity === 'other-org' ? 'another-org' : ORG,
        // The session's active team need not be the card's: the delegation is minted for the team.
        teamId: 'uoa-session-team',
        tokenVersion: input.identity === 'no-epoch' ? null : 4,
      },
    }),
  },
}) as unknown as AuthorizedActionContext

const card = (kind: 'confirm' | 'approval', requiredRole: 'admin' | 'owner' | null) => ({
  context: {
    deepCrm: {
      kind, message: 'Merge?', tool: 'crm_merge_records', exposedName: 'mcp_crm_merge_records',
      requiredRole, requesterUserId: REQUESTER, requesterName: 'Mira', agentName: 'Sales Assistant',
      teamId: '00000000-0000-4000-8000-00000000000b', teamName: 'Sales', argumentsSummary: 'survivor_id: rec_a',
    },
  },
  resumeState: {
    actorContext: {
      actor: { actorId: REQUESTER, actorType: 'user' },
      tenant: { organizationId: '00000000-0000-4000-8000-00000000000a' },
      actionContext: { requestId: 'parked' },
    },
    args: {},
    interactive: true,
    messageId: 'message',
    deepCrm: {
      instanceId: '00000000-0000-4000-8000-00000000000c',
      registryEntryId: '00000000-0000-4000-8000-00000000000d',
      descriptorFingerprint: 'fp', tool: 'crm_merge_records', exposedName: 'mcp_crm_merge_records',
      args: {}, requestKey: kind, requestedSchema: {}, requestState: 'state',
      externalOrgId: ORG, externalTeamId: TEAM,
    },
  },
})

test('an approval needs a signed-in team admin or owner other than the requester', () => {
  const approval = card('approval', 'admin')
  assert.equal(deepCrmApproverRefusal(approval, actor({ teamRole: 'admin' })), null)
  assert.equal(deepCrmApproverRefusal(approval, actor({ teamRole: 'owner' })), null, 'an owner satisfies admin')
  assert.equal(deepCrmApproverRefusal(approval, actor({ orgRole: 'owner' })), null, 'so does the organisation owner')
  assert.equal(deepCrmApproverRefusal(approval, actor({ teamRole: 'lead' })), null, 'lead is the legacy admin')
  assert.equal(deepCrmApproverRefusal(approval, actor({ teamRole: 'member' })), 'DEEPCRM_APPROVER_ROLE_REQUIRED')
  assert.equal(deepCrmApproverRefusal(approval, actor({ orgRole: 'admin' })), null,
    'the organisation admin has the same Nessie administration standing')
  assert.equal(deepCrmApproverRefusal(approval, actor({ teamRole: 'viewer' })), 'DEEPCRM_APPROVER_ROLE_REQUIRED')
  assert.equal(deepCrmApproverRefusal(approval, actor({ userId: REQUESTER, teamRole: 'owner' })),
    'DEEPCRM_APPROVER_MUST_DIFFER')
  for (const identity of ['none', 'no-epoch', 'other-org'] as const) {
    assert.equal(deepCrmApproverRefusal(approval, actor({ teamRole: 'admin', identity })), 'DEEPCRM_SIGN_IN_REQUIRED')
  }
})

test('an owner-only approval: an admin never satisfies it', () => {
  const approval = card('approval', 'owner')
  assert.equal(deepCrmApproverRefusal(approval, actor({ teamRole: 'owner' })), null)
  assert.equal(deepCrmApproverRefusal(approval, actor({ teamRole: 'admin' })), 'DEEPCRM_APPROVER_ROLE_REQUIRED')
  assert.equal(deepCrmApproverRefusal(approval, actor({ orgRole: 'admin' })), 'DEEPCRM_APPROVER_ROLE_REQUIRED',
    'Nessie parity does not invent an actual owner role for an external approval')
  assert.equal(deepCrmApproverRefusal(approval, actor({ orgRole: 'admin', teamRole: 'owner' })), null,
    'an actual UOA team owner retains that identity even with organisation admin standing')
})

test('a confirmation is the requester alone; a card without its blocks is answered by nobody', () => {
  const confirm = card('confirm', null)
  assert.equal(deepCrmApproverRefusal(confirm, actor({ userId: REQUESTER })), null)
  assert.equal(deepCrmApproverRefusal(confirm, actor({ teamRole: 'owner' })), 'APPROVER_REQUIRED')
  assert.equal(deepCrmApproverRefusal({ context: {}, resumeState: {} }, actor({ teamRole: 'owner' })),
    'DEEPCRM_APPROVER_ROLE_REQUIRED')
})

test('the viewer block\'s rules: configure, role and sign-in', () => {
  assert.equal(canConfigureTeamCrm(actor({ teamRole: 'admin' }), TEAM), true)
  assert.equal(canConfigureTeamCrm(actor({ orgRole: 'admin' }), TEAM), true)
  assert.equal(canConfigureTeamCrm(actor({ teamRole: 'member' }), TEAM), false)
  assert.equal(canConfigureTeamCrm(actor({ teamRole: 'admin' }), null), false)
  assert.equal(deepCrmTeamRole(actor({ orgRole: 'owner', teamRole: 'member' }), TEAM), 'owner')
  assert.equal(deepCrmTeamRole(actor({ teamRole: 'member' }), TEAM), 'member')
  assert.equal(deepCrmTeamRole(actor({}), TEAM), null)
  assert.deepEqual(deepCrmSessionPerson(actor({}), { externalOrgId: ORG }), {
    subject: 'uoa-subject', organizationId: ORG, teamId: 'uoa-session-team', tokenVersion: 4,
  })
  assert.equal(deepCrmSessionPerson(actor({ identity: 'no-epoch' }), { externalOrgId: ORG }), null)
  assert.equal(deepCrmSessionPerson(actor({}), { externalOrgId: null }), null)
})
