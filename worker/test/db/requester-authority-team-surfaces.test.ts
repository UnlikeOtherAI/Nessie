import assert from 'node:assert/strict'
import test from 'node:test'

import type { CommsContactAgentRequest } from '@nessie/schemas'

import { withOutreachAgent, type OutreachAgentFixture } from './outreach-agent-fixture.js'
import { assertBatchSourcesShareable } from '../../src/run/pa-tools/clients-batch-tool.js'
import { runClientsIdentityTool } from '../../src/run/pa-tools/clients-identity-tool.js'
import { runClientsManagementTool } from '../../src/run/pa-tools/clients-management.js'
import { assertNewsletterWriteDestination } from '../../src/run/pa-tools/newsletter-access.js'
import { assertTableWriteShareable } from '../../src/run/pa-tools/table-disclosure.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

/*
 * Requester authority on the other team surfaces
 * (docs/standards/disclosure-boundaries/requester-authority.md): an outreach
 * batch, a table, a newsletter, a Clients change and a next step with no
 * project take what the person whose live turn the run serves can read right
 * now, whoever wrote it. A teammate who cannot read it, and a run in which
 * nobody's own turn is open, are refused, and each release and refusal is
 * audited.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

type Turn = { context: BuiltinToolRuntimeContext; calls: CommsContactAgentRequest[] }

/** A run of Scout's as this person, their own turn open (`asking`) or not (a replay, a delegated child). */
const turnOf = async (fixture: OutreachAgentFixture, userId: string, asking = true): Promise<Turn> => {
  const context = await fixture.toolContext({ userId })
  if (asking) context.consumedSources!.openRequestedReads({
    userId, messageId: context.run.messageId, scopeKeys: new Set() })
  const calls: CommsContactAgentRequest[] = []
  return { calls, context: { ...context, runContext: undefined,
    clientsIdentityOperation: async (request: CommsContactAgentRequest) => {
      calls.push(request)
      return {}
    } } as BuiltinToolRuntimeContext }
}

const audits = (fixture: OutreachAgentFixture) => fixture.prisma.auditLog.findMany({
  where: { organizationId: fixture.organizationId, action: 'disclosure.write_release' },
  orderBy: { createdAt: 'asc' }, select: { outcome: true, reason: true, metadata: true },
})

databaseTest('the live requester releases what they can read into every team surface, and nobody else does',
  async () => {
    assert.ok(process.env.DATABASE_URL, 'Postgres is required; this proof must not skip')
    await withOutreachAgent(async fixture => {
      const { prisma, organizationId, teamId, managerId, responderId } = fixture
      const project = (await prisma.channel.findUniqueOrThrow({ where: { id: fixture.roomId } })).projectId!
      // A protected room only Mia is in, a private agent of Mia's, and her direct conversation with Scout,
      // where Rafa's words were read too.
      const board = await prisma.channel.create({ data: { label: 'board', slug: `board-${organizationId}`,
        organizationId, projectId: project, teamId, visibility: 'protected',
        members: { create: { userId: managerId } } } })
      const researcher = await prisma.agent.create({ data: { agentKind: 'shared', name: 'Researcher',
        organizationId, ownerUserId: managerId, teamId, visibility: 'private' } })
      const direct = await prisma.channel.create({ data: { label: 'Mia and Scout',
        slug: `mia-scout-${organizationId}`, organizationId, projectId: project, teamId, visibility: 'private',
        members: { create: { userId: managerId } } } })
      // A protected project of the team only Mia is in, with a table of its own.
      const bids = await prisma.project.create({ data: { name: 'Bids', organizationId, teamId,
        visibility: 'protected', members: { create: { userId: managerId } } } })
      const read = (turn: Turn): Turn => {
        const sink = turn.context.consumedSources!
        sink.add({ scopeType: 'channel', scopeId: board.id })
        sink.add({ scopeType: 'agent', scopeId: researcher.id })
        for (const author of [managerId, responderId]) {
          sink.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: direct.id })
        }
        return turn
      }
      const task = { action: 'create', title: 'Call the Crown', dueDate: '2026-12-11T09:00:00Z',
        assigneeUserId: managerId,
        clientReference: { provider: 'deepcrm', teamId, objectId: 'business', recordId: 'crown' } }
      const surfaces: Array<[string, (context: BuiltinToolRuntimeContext) => Promise<unknown>]> = [
        ['clients_batch_propose', context => assertBatchSourcesShareable(context)],
        ['table_rows_write', context => assertTableWriteShareable(context, 'table_rows_write',
          { scopeType: 'team', scopeId: teamId })],
        ['newsletter_content_set', context => assertNewsletterWriteDestination(context,
          { organizationId, teamId }, 'newsletter_content_set')],
        ['clients_outreach_manage', context => runClientsManagementTool('clients_outreach_manage', context,
          { action: 'settings_update', patch: { maxRecipientsPerBatch: 50 } })],
        // A next step outside any project is the team's.
        ['clients_tasks', context => runClientsIdentityTool('clients_tasks',
          { ...context, channel: { ...context.channel, projectId: null } }, task)],
      ]
      try {
        for (const [tool, write] of surfaces) {
          const mia = read(await turnOf(fixture, managerId))
          await write(mia.context)
          const rafa = read(await turnOf(fixture, responderId))
          await assert.rejects(write(rafa.context), /may not read it either/u,
            `${tool}: Rafa is not in the board room, the direct conversation or the researcher's audience`)
          const unopened = read(await turnOf(fixture, managerId, false))
          await assert.rejects(write(unopened.context), /^This run read /u, `${tool}: nobody's own turn is open`)
          if (tool === 'clients_outreach_manage' || tool === 'clients_tasks') {
            assert.equal(mia.calls.length, 1, `${tool}: Mia's change reaches the API`)
            assert.equal(rafa.calls.length + unopened.calls.length, 0, `${tool}: no refused change does`)
          }
        }
        // A project's table: its readers are the audience, and Rafa is not one of them.
        const bidsTable = { scopeType: 'project', scopeId: bids.id } as const
        await assertTableWriteShareable(read(await turnOf(fixture, managerId)).context, 'table_rows_write', bidsTable)
        await assert.rejects(assertTableWriteShareable(read(await turnOf(fixture, responderId)).context,
          'table_rows_write', bidsTable), /The person asking cannot read this table, so nothing was written\./u)

        const recorded = await audits(fixture)
        const count = (outcome: string, reason: string | null) =>
          recorded.filter(row => row.outcome === outcome && row.reason === reason).length
        assert.equal(count('success', null), surfaces.length + 1)
        assert.equal(count('denied', 'requester_cannot_read'), surfaces.length)
        assert.equal(count('denied', 'no_live_requester'), surfaces.length)
        assert.equal(count('denied', 'requester_outside_audience'), 1)
        for (const row of recorded.filter(entry => entry.outcome === 'success')) {
          assert.equal((row.metadata as { requesterUserId: string }).requesterUserId, managerId)
        }
        assert.deepEqual(new Set(recorded.map(row => (row.metadata as { toolId: string }).toolId)),
          new Set(surfaces.map(([tool]) => tool)))
      } finally {
        await prisma.project.delete({ where: { id: bids.id } })
      }
    })
  })
