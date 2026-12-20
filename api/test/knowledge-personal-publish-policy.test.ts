import assert from 'node:assert/strict'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { PolicyRuleRow } from '@nessie/team-admin'

import { documentPublicationPolicy } from '../src/services/knowledge-document-policy.js'

const ORG_ID = '00000000-0000-4000-8000-000000000101'
const TEAM_ID = '00000000-0000-4000-8000-000000000102'
const PROJECT_ID = '00000000-0000-4000-8000-000000000103'
const PAGE_ID = '00000000-0000-4000-8000-000000000104'
const USER_ID = '00000000-0000-4000-8000-000000000105'
const OTHER_USER_ID = '00000000-0000-4000-8000-000000000106'
const AGENT_ID = '00000000-0000-4000-8000-000000000107'

const DEFAULT_OWNER_APPROVE_RULE: PolicyRuleRow = {
  action: 'approve',
  actorId: 'owner',
  actorType: 'role',
  conditions: null,
  effect: 'allow',
  id: '00000000-0000-4000-8000-000000000201',
  priority: 10,
  resourceType: 'knowledge_page',
  scope: 'organization',
  scopeId: ORG_ID,
}

const makeActor = (
  roles: string[],
  actorType: 'user' | 'agent' | 'service' = 'user',
  actorId = USER_ID,
) =>
  AuthorizedActionContextSchema.parse({
    actionContext: { requestId: 'personal-doc-publish-test' },
    actor: { actorId, actorType, roles },
    tenant: { organizationId: ORG_ID, teamId: TEAM_ID },
  })

const makePrisma = (rules: PolicyRuleRow[]) =>
  ({
    $queryRaw: async () => rules,
    agent: {
      findFirst: async () => null,
    },
  }) as never

test('member and team admin can publish documents in their own My Documents space', async () => {
  const prisma = makePrisma([DEFAULT_OWNER_APPROVE_RULE])
  const page = { id: PAGE_ID, projectId: PROJECT_ID }
  const ownSpace = { ownerAgentId: null, userId: USER_ID }

  for (const roles of [['member'], ['team_admin']]) {
    const decision = await documentPublicationPolicy(prisma, makeActor(roles), page, ownSpace)
    assert.deepEqual(decision, {
      allowed: true,
      policySource: 'personal_document_owner',
      reasonCode: 'ALLOWED',
    })
  }
})

test('explicit deny policy still blocks publication in a user personal space', async () => {
  const denyRule: PolicyRuleRow = {
    action: 'approve',
    actorId: USER_ID,
    actorType: 'user',
    conditions: null,
    effect: 'deny',
    id: '00000000-0000-4000-8000-000000000202',
    priority: 5,
    resourceType: 'knowledge_page',
    scope: 'organization',
    scopeId: ORG_ID,
  }
  const prisma = makePrisma([denyRule, DEFAULT_OWNER_APPROVE_RULE])
  const decision = await documentPublicationPolicy(
    prisma,
    makeActor(['member']),
    { id: PAGE_ID, projectId: PROJECT_ID },
    { ownerAgentId: null, userId: USER_ID },
  )

  assert.equal(decision.allowed, false)
  assert.equal(decision.reasonCode, 'EXPLICIT_DENY')
  assert.equal(decision.policySource, `organization:${ORG_ID}/deny`)
})

test('member cannot publish in another user personal space or a shared project space without approve policy', async () => {
  const prisma = makePrisma([DEFAULT_OWNER_APPROVE_RULE])
  const actor = makeActor(['member'])
  const page = { id: PAGE_ID, projectId: PROJECT_ID }

  const otherPersonal = await documentPublicationPolicy(
    prisma,
    actor,
    page,
    { ownerAgentId: null, userId: OTHER_USER_ID },
  )
  assert.deepEqual(otherPersonal, {
    allowed: false,
    policySource: 'none',
    reasonCode: 'NO_MATCHING_ALLOW',
  })

  const sharedProject = await documentPublicationPolicy(
    prisma,
    actor,
    page,
    { ownerAgentId: null, userId: null },
  )
  assert.deepEqual(sharedProject, {
    allowed: false,
    policySource: 'none',
    reasonCode: 'NO_MATCHING_ALLOW',
  })
})

test('non-user actors and agent-owned spaces do not receive personal_document_owner exemption', async () => {
  const prisma = makePrisma([DEFAULT_OWNER_APPROVE_RULE])
  const page = { id: PAGE_ID, projectId: PROJECT_ID }

  const agentActorDecision = await documentPublicationPolicy(
    prisma,
    makeActor(['member'], 'agent', USER_ID),
    page,
    { ownerAgentId: null, userId: USER_ID },
  )
  assert.equal(agentActorDecision.allowed, false)
  assert.equal(agentActorDecision.reasonCode, 'NO_MATCHING_ALLOW')

  const agentOwnedSpaceDecision = await documentPublicationPolicy(
    prisma,
    makeActor(['member'], 'user', USER_ID),
    page,
    { ownerAgentId: AGENT_ID, userId: USER_ID },
  )
  assert.equal(agentOwnedSpaceDecision.allowed, false)
  assert.equal(agentOwnedSpaceDecision.reasonCode, 'NO_MATCHING_ALLOW')
})
