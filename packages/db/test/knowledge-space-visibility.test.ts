import assert from 'node:assert/strict'
import test from 'node:test'

import { buildVisibleAgentWhere } from '../src/agent-visibility.js'
import { visibleKnowledgeSpaceWhere } from '../src/knowledge-space-visibility.js'
import { visibleUserAlertWhere } from '../src/user-alerts.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'

test('visibleKnowledgeSpaceWhere gives agent-owned spaces the live agent audience', () => {
  assert.deepEqual(visibleKnowledgeSpaceWhere({ reach: { channelIds: [], teamIds: [] }, organizationId, userId }), {
    deletedAt: null,
    organizationId,
    OR: [
      {
        ownerAgentId: { not: null },
        OR: [
          { members: { some: { userId } } },
          { ownerAgent: { is: buildVisibleAgentWhere({ organizationId, userId }) } },
        ],
      },
      {
        ownerAgentId: null,
        OR: [
          { createdBy: userId },
          { members: { some: { userId } } },
          { visibility: 'organization' },
          {
            visibility: 'project',
            project: { members: { some: { userId } } },
          },
        ],
      },
    ],
  })
})

test('visibleKnowledgeSpaceWhere opens team and channel spaces to the people in them', () => {
  const where = visibleKnowledgeSpaceWhere({
    organizationId,
    reach: { channelIds: ['channel-1'], teamIds: ['team-1', 'team-2'] },
    userId,
  })
  const ordinary = where.OR?.find((arm) => arm.ownerAgentId === null)
  assert.deepEqual(ordinary?.OR?.slice(-2), [
    { visibility: 'team', teamId: { in: ['team-1', 'team-2'] } },
    { visibility: 'channel', channelId: { in: ['channel-1'] } },
  ])
})

test('visibleUserAlertWhere composes the shared knowledge-space predicate', () => {
  const where = visibleUserAlertWhere({ reach: { channelIds: [], teamIds: [] }, organizationId, userId })
  const knowledgePublished = where.OR?.find((arm) => arm.kind === 'knowledge_published')

  assert.deepEqual(knowledgePublished?.knowledgePage?.is?.space?.is, visibleKnowledgeSpaceWhere({ reach: { channelIds: [], teamIds: [] },
    organizationId,
    userId,
  }))
})

test('team invitation visibility relies on the outer active membership gate', () => {
  const where = visibleUserAlertWhere({ reach: { channelIds: [], teamIds: [] }, organizationId, userId })
  assert.deepEqual(
    where.OR?.find((arm) => arm.kind === 'team_invitation'),
    { kind: 'team_invitation' },
  )
  assert.deepEqual(where.user, {
    organizationMembers: {
      some: { deactivatedAt: null, organizationId },
    },
  })
})
