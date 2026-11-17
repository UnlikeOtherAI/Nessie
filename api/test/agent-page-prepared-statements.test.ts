import assert from 'node:assert/strict'
import test from 'node:test'
import type { Agent, PrismaClient, Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { readAgentPageEntity } from '@nessie/team-admin'
import { readAgentPageDocumentFacts } from '@nessie/knowledge'
import { readKnowledgeUserFacts, readDisclosureGrantAbsence } from '@nessie/runtime'
import { readAgentPageActivityFacts } from '../src/services/agent-page-activity-facts.js'
import { readAgentPageAttentionFacts } from '../src/services/agent-page-attention-facts.js'
import { readAgentPageFundingFacts } from '../src/services/agent-page-funding-facts.js'
import { readAgentPageMailboxFacts } from '../src/services/agent-page-mailbox-facts.js'
import { readAgentPageAccountFacts } from '../src/services/agent-page-account-facts.js'
import { canReadAgentMessage, filterReadableAgentRuns } from '../src/services/agent-read-disclosure.js'

const id = '74000000-0000-4000-8000-000000000041'
const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: id, actorType: 'user', roles: ['owner'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'prepared-page' } })
const scope = { organizationId: id, teamId: id, userId: id, includeUnbound: true, includeSystemManaged: true }
const live = { kind: 'local' as const, organizationId: id, userId: id }
const visibility = { ...scope, sourceActor: actor, includeAllOrgChannels: true, uoaIdentity: undefined,
  liveEntitlements: live }
const agent = { id, organizationId: id, teamId: id, agentKind: 'shared', systemManaged: false,
  ownerUserId: id, visibility: 'team', localInferenceBindingId: null } as Agent

const collector = (rows: unknown[]) => {
  const statements: Prisma.Sql[] = []
  const prisma = new Proxy({ $queryRaw: async (sql: Prisma.Sql) => { statements.push(sql); return rows } }, {
    get(target, key) {
      if (key === '$queryRaw') return target.$queryRaw
      assert.fail(`a prepared fact group attempted another operation: ${String(key)}`)
    },
  }) as unknown as PrismaClient
  return { prisma, statements }
}

test('each page fact group emits one statement, including its relation graph', async () => {
  const groups = [
    { rows: [], run: (db: PrismaClient) => readAgentPageEntity(db, actor, id, scope, live) },
    { rows: [{ home: null, ownerName: null, members: [], marker: null, documents: [], attachments: [] }],
      run: (db: PrismaClient) => readAgentPageDocumentFacts(db, { agentId: id, organizationId: id }) },
    { rows: [{ localRole: 'owner', channelIds: [], teamIds: [id], visibleAgentIds: [], projectIds: [],
      disclosureProjectIds: [], teamAgentIds: [], teamProjects: [] }],
    run: (db: PrismaClient) => readKnowledgeUserFacts(db, scope, live) },
    { rows: [{ recordMessage: null, recordRun: null, message: null, run: null, children: [] }],
      run: (db: PrismaClient) => readAgentPageActivityFacts(db, id, scope, visibility) },
    { rows: [{ failedRuns: 0, stoppedSchedules: 0 }],
      run: (db: PrismaClient) => readAgentPageAttentionFacts(db, id, visibility, { authorUserId: null }) },
    { rows: [{ grant: null, bindings: [], teamExists: true, settings: [], plan: null }],
      run: (db: PrismaClient) => readAgentPageFundingFacts(db, actor, agent, id) },
    { rows: [{ mailbox: null, signature: null, principal: null, assignment: null }],
      run: (db: PrismaClient) => readAgentPageMailboxFacts(db, actor, agent) },
    { rows: [{ funding: { grant: null, bindings: [], teamExists: true, settings: [], plan: null },
      mailbox: { mailbox: null, signature: null, principal: null, assignment: null },
      attention: { failedRuns: 0, stoppedSchedules: null } }],
    run: (db: PrismaClient) => readAgentPageAccountFacts(db, actor, agent, visibility, null) },
    { rows: [{ anyLiveGrant: false }], run: (db: PrismaClient) => readDisclosureGrantAbsence(db, id,
      [{ agentId: id, channelId: id, messageId: id }]) },
  ]
  for (const group of groups) {
    const { prisma, statements } = collector(group.rows)
    await group.run(prisma)
    assert.equal(statements.length, 1)
    assert.equal(/\b(?:INSERT|UPDATE|DELETE|MERGE)\b/.test(statements[0]!.sql), false)
  }
})

test('the activity group bounds latest children and history in SQL', async () => {
  const { prisma, statements } = collector([{ recordMessage: null, recordRun: null,
    message: null, run: null, children: [] }])
  await readAgentPageActivityFacts(prisma, id, scope, visibility)
  assert.equal(statements.length, 1)
  assert.ok((statements[0]!.sql.match(/LIMIT 1/g) ?? []).length >= 5)
  assert.ok(statements[0]!.sql.includes('CROSS JOIN LATERAL'))
})

test('prepared status provenance uses the same reader without repeating its facts', async () => {
  const { prisma, statements } = collector([])
  const reader = { kind: 'user' as const, userId: id, teamId: id,
    scopes: [{ scopeType: 'project', scopeId: id }] }
  const prepared = { ...visibility, preparedViewer: async () => reader }
  const basisScopes = [{ scopeType: 'project', scopeId: id }]
  const runs = [{ id }]
  assert.deepEqual(await filterReadableAgentRuns(prisma, runs, prepared,
    new Map([[id, { owningTeamId: id, basisScopes }]])), runs)
  assert.equal(await canReadAgentMessage(prisma, { id, agentId: id, owningTeamId: id,
    basisScopes, disclosureSources: [], thread: { channelId: id } }, prepared), true)
  assert.equal(statements.length, 0)
})
