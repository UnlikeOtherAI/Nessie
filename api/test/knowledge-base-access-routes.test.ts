import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { canManageKnowledgeSpaceAccess } from '../src/routes/knowledge-base-access.js'
import {
  actorContext,
  makeApp,
  makeSpace,
  organizationId,
  projectId,
  spaceId,
  teamId,
  userId,
} from './knowledge-base-route-support.js'
test('a plain writer cannot widen a shared space, raise its sensitivity, or edit membership', async () => {
  const calls: string[] = []
  const memberContext: AuthorizedActionContext = {
    ...actorContext,
    actor: { ...actorContext.actor, roles: ['member'] },
  }
  const { app } = makeApp('allow', {
    getSpace: async () => makeSpace({
      createdBy: '00000000-0000-4000-8000-000000000099',
    }),
    updateSpace: async () => {
      calls.push('updateSpace')
      return makeSpace()
    },
  }, memberContext)

  const response = await app.inject({
    method: 'PATCH',
    url: `/api/knowledge-base/spaces/${spaceId}`,
    payload: {
      memberUserIds: [userId],
      sensitivityTier: 'sensitive',
      visibility: 'organization',
      writeRestricted: true,
    },
  })

  assert.equal(response.statusCode, 403)
  assert.equal(response.json().error.code, 'POLICY_DENIED')
  assert.match(response.json().error.message, /SPACE_ADMIN_REQUIRED/)
  assert.deepEqual(calls, [])
  await app.close()
})

test('agents cannot initiate knowledge space access changes', () => {
  const agentContext: AuthorizedActionContext = {
    actor: { actorType: 'agent', actorId: '00000000-0000-4000-8000-000000000099', roles: [] },
    tenant: { organizationId, projectId, teamId: teamId as never },
    actionContext: { requestId: 'req-kb-agent-access' },
  }

  assert.equal(
    canManageKnowledgeSpaceAccess(makeSpace({ createdBy: agentContext.actor.actorId }), agentContext),
    false,
  )
})

test('a plain writer may still edit non-administrative space details', async () => {
  const calls: string[] = []
  const memberContext: AuthorizedActionContext = {
    ...actorContext,
    actor: { ...actorContext.actor, roles: ['member'] },
  }
  const { app } = makeApp('allow', {
    getSpace: async () => makeSpace({
      createdBy: '00000000-0000-4000-8000-000000000099',
    }),
    updateSpace: async (_organizationId, _spaceId, input) => {
      calls.push(input.name ?? '')
      return makeSpace({ name: input.name ?? 'Engineering' })
    },
  }, memberContext)

  const response = await app.inject({
    method: 'PATCH',
    url: `/api/knowledge-base/spaces/${spaceId}`,
    payload: { name: 'Platform' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(calls, ['Platform'])
  await app.close()
})

test('an entitled administrator can reverse writeRestricted on an agent home they can read', async () => {
  const calls: Array<Record<string, unknown>> = []
  const agentHomeId = '00000000-0000-4000-8000-000000000099'
  const { app } = makeApp('allow', {
    getSpace: async () => makeSpace({
      createdBy: agentHomeId,
      ownerAgentId: agentHomeId,
      visibility: 'private',
      writeRestricted: true,
    }),
    updateSpace: async (_organizationId, _spaceId, input) => {
      calls.push(input)
      return makeSpace({
        createdBy: agentHomeId,
        ownerAgentId: agentHomeId,
        visibility: 'private',
        writeRestricted: input.writeRestricted ?? true,
      })
    },
  }, actorContext, [agentHomeId])

  const response = await app.inject({
    method: 'PATCH',
    url: `/api/knowledge-base/spaces/${spaceId}`,
    payload: { writeRestricted: false },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(calls, [{ writeRestricted: false }])
  await app.close()
})

// The session's `proj` claim is only the caller's oldest project membership, so
// scoping the space list to it hid org-visibility spaces filed in a sibling
// project and the caller's own "My Docs" when it lived under another project —
// and an empty list makes the admin seed a duplicate "General". What the caller
// may see is canReadSpace's decision inside listSpaces, not their session.
test('knowledge space listing is organization-wide unless a project is requested', async () => {
  const seen: Array<string | undefined> = []
  const { app } = makeApp('allow', {
    listSpaces: async (input) => {
      seen.push(input.projectId)
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
  })

  const orgWide = await app.inject({ method: 'GET', url: '/api/knowledge-base/spaces' })
  assert.equal(orgWide.statusCode, 200)

  const otherProjectId = '00000000-0000-4000-8000-0000000000a1'
  const narrowed = await app.inject({
    method: 'GET',
    url: `/api/knowledge-base/spaces?projectId=${otherProjectId}`,
  })
  assert.equal(narrowed.statusCode, 200)

  assert.deepEqual(seen, [undefined, otherProjectId])
  await app.close()
})

test('knowledge space listing forwards pagination direction and explicit personal-space access', async () => {
  const seen: Array<{ cursor?: string; direction?: string; includePersonal?: boolean }> = []
  const { app } = makeApp('allow', {
    listSpaces: async (input) => {
      seen.push({
        cursor: input.cursor,
        direction: input.direction,
        includePersonal: input.includePersonal,
      })
      return {
        data: [makeSpace()],
        meta: {
          cursor: 'next-from-provider',
          hasMore: true,
          previousCursor: 'previous-from-provider',
        },
      }
    },
  })

  const response = await app.inject({
    method: 'GET',
    url: '/api/knowledge-base/spaces?cursor=cursor-from-client&direction=backward&includePersonal=true',
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(seen, [{
    cursor: 'cursor-from-client',
    direction: 'backward',
    includePersonal: true,
  }])
  assert.deepEqual(response.json().meta, {
    hasMore: true,
    nextCursor: 'next-from-provider',
    prevCursor: 'previous-from-provider',
  })
  await app.close()
})

test('knowledge search is organization-wide unless a project is requested', async () => {
  const seen: Array<string | undefined> = []
  const { app } = makeApp('allow', {
    searchPagesHybrid: async (input) => {
      seen.push(input.projectId)
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
  })

  const orgWide = await app.inject({
    method: 'POST',
    url: '/api/knowledge-base/search',
    payload: { query: 'runbook' },
  })
  assert.equal(orgWide.statusCode, 200)

  const otherProjectId = '00000000-0000-4000-8000-0000000000a2'
  const narrowed = await app.inject({
    method: 'POST',
    url: '/api/knowledge-base/search',
    payload: { query: 'runbook', projectId: otherProjectId },
  })
  assert.equal(narrowed.statusCode, 200)

  assert.deepEqual(seen, [undefined, otherProjectId])
  await app.close()
})
