import assert from 'node:assert/strict'

import { CFO_BLUEPRINT, ensureGlobalAgentBootstrap } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runSheetCreateTool } from '../../src/run/pa-tools/spreadsheet-tools.js'
import { seedSpreadsheetRun, answerOf } from './spreadsheet-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('CFO creates its register in the requesting person’s team-scoped My Docs', async (t) => {
  const fixture = await seedSpreadsheetRun('cfo-docs')
  t.after(fixture.cleanup)
  const home = await ensureGlobalAgentBootstrap(fixture.prisma, {
    blueprint: CFO_BLUEPRINT,
    organizationId: fixture.organizationId,
    teamId: fixture.teamId,
    userId: fixture.userId,
  })
  const channel = await fixture.prisma.channel.findUniqueOrThrow({ where: { id: home.channelId } })
  const agent = await fixture.prisma.agent.findUniqueOrThrow({ where: { id: home.agentId } })
  const context = {
    ...fixture.context,
    agentId: home.agentId,
    channel: { ...channel, owningTeamId: fixture.teamId },
    actorContext: {
      ...fixture.context.actorContext,
      actor: { actorType: 'user', actorId: fixture.userId, roles: ['owner'] },
      actionContext: { ...fixture.context.actorContext.actionContext, effectiveUserId: fixture.userId },
    },
    runContext: { agent, channel },
  } as unknown as BuiltinToolRuntimeContext
  const result = await runSheetCreateTool(context, { title: 'Demo — purchases' })
  const { pageId } = answerOf<{ pageId: string }>(result)
  const page = await fixture.prisma.knowledgePage.findUniqueOrThrow({ where: { id: pageId } })
  const space = await fixture.prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: page.spaceId } })
  assert.equal(space.userId, fixture.userId)
  assert.equal(space.visibility, 'private')
  assert.deepEqual(space.metadata, { personal: true })
  assert.equal(space.projectId, fixture.projectId)
  const again = await ensureGlobalAgentBootstrap(fixture.prisma, {
    blueprint: CFO_BLUEPRINT, organizationId: fixture.organizationId,
    teamId: fixture.teamId, userId: fixture.userId,
  })
  assert.deepEqual(again, home, 'the same directory doorway opens the same home')
  assert.equal(agent.financialBoundary, 'drafts_only')
})
