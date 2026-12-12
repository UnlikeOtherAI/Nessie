import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'

import { runTicketBoardCreateTool } from '../../src/run/pa-tools/peer-delegation.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { operatorContext, refusal, seedProjectOperatorWorld, type ProjectOperatorWorld } from './project-operator-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * The Personal Assistant holds `ticket_board_create` like every builtin
 * (docs/standards/personal-assistant-tools.md), and makes a board as
 * `POST /api/v1/tasks/projects/:projectId/boards` does: in the project it names, for a
 * person who may change that project. It used to be refused as "not an
 * ordinary agent", which left the assistant unable to make a board at all.
 */

const asPersonalAssistant = async (
  prisma: PrismaClient,
  s: ProjectOperatorWorld,
  userId: string,
): Promise<BuiltinToolRuntimeContext> => ({
  ...(await operatorContext(prisma, s, userId)),
  agentKind: 'personal_assistant',
})

runDatabaseTest('the Personal Assistant makes a board where the person asking may change the project', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))

  const created = await runTicketBoardCreateTool(await asPersonalAssistant(prisma, s, s.memberId), {
    name: 'Roadmap',
    projectId: s.projectId,
  })
  assert.match(created.outputPreview, /^Created board:\n- \[Roadmap\]/)
  const board = await prisma.board.findFirstOrThrow({
    where: { name: 'Roadmap', projectId: s.projectId },
    select: { createdByUserId: true },
  })
  assert.equal(board.createdByUserId, s.memberId)

  // It works across projects, so it always names one.
  assert.match(
    await refusal(runTicketBoardCreateTool(await asPersonalAssistant(prisma, s, s.memberId), { name: 'Where' })),
    /Name the projectId/,
  )
  // Never where the person asking could not make one by clicking.
  assert.match(
    await refusal(runTicketBoardCreateTool(await asPersonalAssistant(prisma, s, s.memberId), {
      name: 'Not mine',
      projectId: s.otherProjectId,
    })),
    /^Project not found\. Resolve it with project_list first\.$/,
  )
  assert.match(
    await refusal(runTicketBoardCreateTool(await asPersonalAssistant(prisma, s, s.outsiderId), {
      name: 'Intruder',
      projectId: s.projectId,
    })),
    /^Project not found\. Resolve it with project_list first\.$/,
  )
  assert.equal(await prisma.board.count({ where: { name: { in: ['Where', 'Not mine', 'Intruder'] } } }), 0)
})
