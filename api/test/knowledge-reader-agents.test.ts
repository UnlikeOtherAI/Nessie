import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { LiveEntitlements } from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, parseUserId, type AuthorizedActionContext } from '@nessie/schemas'
import { createKnowledgeReader } from '../src/services/knowledge-reader.js'
import { attachRequestAdmissionFacts } from '../src/services/request-admission-cache.js'

const ORG = '00000000-0000-4000-8000-000000000001'
const TEAM = '00000000-0000-4000-8000-000000000002'
const USER = '00000000-0000-4000-8000-000000000003'

const actor = (): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: parseUserId(USER), roles: [] },
  tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
  actionContext: { requestId: 'request', sessionId: 'session' },
}) as unknown as AuthorizedActionContext

/** Nothing is stored: only which agent list the disclosure read is handed matters here. */
const emptyDatabase = new Proxy({}, {
  get: () => new Proxy({}, {
    get: (_model, method) => async () => (method === 'findMany' ? [] : null),
  }),
}) as PrismaClient

const handedAgentList = async (role: string, admitted: { isGuest: boolean } | null): Promise<boolean> => {
  let handed: boolean | undefined
  const reader = createKnowledgeReader({
    prisma: emptyDatabase,
    knowledgeProvider: {} as KnowledgeProvider,
    resolveLiveEntitlements: async () => ({
      kind: 'uoa', organizationId: ORG, userId: USER, organizationRole: role, teamIds: [TEAM],
    }) as unknown as LiveEntitlements,
    resolveDisclosureViewer: async (_prisma: unknown, _organizationId: unknown, _userId: unknown, hints: object) => {
      handed = 'preloadedVisibleAgentIds' in hints
      return null
    },
  } as unknown as Parameters<typeof createKnowledgeReader>[0])
  const context = actor()
  if (admitted) {
    attachRequestAdmissionFacts(context, {
      externalOrgId: 'uoa-org', isGuest: admitted.isGuest, localRole: null, organizationId: ORG, teamId: TEAM,
      teamSectionPolicy: { allowAll: true, allowedSections: [] }, userId: USER,
    })
  }
  await reader.buildViewer(context)
  assert.notEqual(handed, undefined)
  return handed!
}

test('the shorter agent list stands in for the disclosure read only where both hold the same agents', async () => {
  assert.equal(await handedAgentList('member', { isGuest: false }), true)
  assert.equal(await handedAgentList('owner', { isGuest: true }), true)
  assert.equal(await handedAgentList('owner', { isGuest: false }), false)
  // A paired MCP credential brings no admission facts, so an administrator's wider reach is unproven either way.
  assert.equal(await handedAgentList('owner', null), false)
  assert.equal(await handedAgentList('member', null), false)
})
