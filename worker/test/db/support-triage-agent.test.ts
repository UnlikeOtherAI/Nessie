import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { CLIENTS_REPLY_PURPOSE, SUPPORT_INTAKE } from '@nessie/schemas'
import { setCommsEndpointAgentAccess } from '@nessie/team-admin'
import { withMetaFixture } from '../../../api/test/comms-meta-fixture.js'
import { actor } from '../../../api/test/comms-fixture.js'
import { supportFixture } from '../../../api/test/support-triage-fixture.js'
import { runSupportReport } from '../../src/run/pa-tools/support-report.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

const db = process.env.DATABASE_URL ? test : test.skip
db('only a granted interactive Support agent can submit a report, including on retry', async () => {
  await withMetaFixture(async f => {
    const { prisma, organizationId, teamId, memberId } = f
    const s = await supportFixture(f)
    const agent = await prisma.agent.create({ data: { organizationId, teamId, projectId: s.projectId,
      agentKind: 'shared', name: 'Support', visibility: 'team', toolPolicy: { [SUPPORT_INTAKE]: true } } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: s.channel.id } })
    const grant = (mode: 'read' | 'on_request' | null) => setCommsEndpointAgentAccess(prisma, {
      organizationId, endpointId: f.facebookEndpointId, agentId: agent.id, mode, actorUserId: memberId,
    })
    const context: BuiltinToolRuntimeContext = {
      prisma, agentId: agent.id, agentKind: 'shared',
      actorContext: {
        actor: { actorType: 'agent', actorId: agent.id, roles: ['system'] },
        tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID() },
      },
      channel: { id: s.channel.id, organizationId, projectId: s.projectId, owningTeamId: teamId },
      run: { id: randomUUID(), threadId: randomUUID(), interactive: true, messageId: randomUUID() },
      ledgerIdentity: null, toolCallId: randomUUID(), realtimeTransport: {} as never,
      consumedSources: createConsumedSourceSink(),
    }
    const send = () => runSupportReport({ ...context, actorContext: s.person }, s.first)
    await assert.rejects(send())
    await grant('read')
    await assert.rejects(send())
    await grant('on_request')
    await assert.rejects(runSupportReport(context, s.first))
    await prisma.organizationMember.updateMany({ where: { organizationId, userId: f.outsiderId },
      data: { role: 'member' } })
    await prisma.commsEndpointGrant.create({ data: { endpointId: f.facebookEndpointId, userId: f.outsiderId,
      role: 'responder', grantedByUserId: memberId } })
    const responder = actor(organizationId, f.outsiderId, teamId)
    responder.actor.roles = ['member']
    await assert.rejects(runSupportReport({ ...context, actorContext: responder }, s.first))
    context.actorContext = s.person
    await assert.rejects(runSupportReport({ ...context, actorContext: { ...context.actorContext,
      actionContext: { ...context.actorContext.actionContext, purpose: CLIENTS_REPLY_PURPOSE } } }, s.first))
    await assert.rejects(runSupportReport({ ...context, run: { ...context.run, interactive: false } }, s.first))
    await assert.rejects(runSupportReport({ ...context,
      channel: { ...context.channel, projectId: randomUUID() } }, s.first))
    assert.equal(await prisma.task.count({ where: { projectId: s.projectId } }), 0)
    const report = await runSupportReport({ ...context, actorContext: s.person }, s.first)
    assert.match(report.outputPreview, /pending/)
    assert.equal((await send()).outputPreview, report.outputPreview)
    await grant(null)
    await assert.rejects(send())
    assert.equal(await prisma.task.count({ where: { projectId: s.projectId, assigneeAgentId: null } }), 1)
  })
})
