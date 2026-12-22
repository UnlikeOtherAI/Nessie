import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { NESSIE_RECRUIT_ACCESS_TOOLS } from '@nessie/schemas'
import { createBoard } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { isProjectDelegatedRun, resolveProjectDelegatedToolIds } from '../src/run/execute/run-tool-admission.js'
import {
  runTicketBoardReadTool,
  runTicketCreateTool,
  runTicketListTool,
  runTicketTransitionTool,
  runTicketUpdateTool,
} from '../src/run/pa-tools/tickets.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import { authorizeToolCall } from '../src/run/tool-policy.js'

/**
 * The list tools an ordinary agent holds once it is granted the `lists`
 * access (docs/standards/nessie-recruits.md → "Access"): the board tools the
 * Personal Assistant's tools and the routes call, lent on a person's turn in a
 * conversation of the project the agent works in — a person's direct chat with
 * it is in their team's own project, like a family's lists. It reads a board,
 * adds an item, ticks and unticks it, edits and removes it, as the person
 * asking; another project, another team and a project the person cannot open
 * are refused.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const LISTS = NESSIE_RECRUIT_ACCESS_TOOLS.lists
const listsPolicy = Object.fromEntries(LISTS.map((toolId) => [toolId, true]))

test('the lists access is the lent board tools, admitted only on a person’s turn in the project', () => {
  for (const toolId of LISTS) {
    const definition = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === toolId)
    assert.equal(definition?.projectDelegatedOnly, true, `${toolId} is a lent board tool`)
    assert.equal(definition?.requiresExplicitGrant ?? false, false, `${toolId} needs no admin grant`)
  }
  const run = { actorType: 'user', agentKind: 'shared', channelProjectId: randomUUID(), interactive: true }
  const lent = resolveProjectDelegatedToolIds(isProjectDelegatedRun(run), listsPolicy)
  // Ticket write grants carry the ticket's own Checklist, Evals and dependencies (docs/standards/ticket-activity.md).
  const inherited = ['ticket_checklist_apply', 'ticket_checklist_read', 'ticket_checklist_step_update',
    'ticket_evals_read', 'ticket_evals_update', 'ticket_verify_live', 'ticket_dependencies_update']
  assert.deepEqual([...lent].sort(), [...LISTS, ...inherited].sort(), 'the granted list tools and what their tickets carry')
  assert.deepEqual([...resolveProjectDelegatedToolIds(isProjectDelegatedRun(run), {})], [], 'nothing ungranted')
  assert.equal(isProjectDelegatedRun({ ...run, interactive: false }), false, 'no person on the turn, no lists')
  assert.equal(isProjectDelegatedRun({ ...run, agentKind: 'shared', channelProjectId: null }), false,
    'no project, no lists')
  const enabled = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
  for (const toolId of LISTS) {
    assert.deepEqual(authorizeToolCall(toolId, enabled, BUILTIN_TOOL_DEFINITIONS, listsPolicy, null, 'shared',
      { projectDelegatedToolIds: lent }), { allowed: true }, `${toolId} admitted`)
  }
  // Editing comments and board administration stay where they were.
  for (const toolId of ['ticket_comment_update', 'ticket_board_create', 'ticket_archive_done',
    'ticket_search', 'ticket_document_link_add']) {
    assert.equal(authorizeToolCall(toolId, enabled, BUILTIN_TOOL_DEFINITIONS, listsPolicy, null, 'shared',
      { projectDelegatedToolIds: lent }).allowed, false, `${toolId} is not a list tool`)
  }
})

dbTest('an ordinary agent keeps a list for the person asking, and nowhere else', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const requesterId = randomUUID()
  const agentId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Helper lists org' } })
    await prisma.user.create({ data: { id: requesterId, displayName: 'Mum', email: `${requesterId}@test.local` } })
    await prisma.organizationMember.create({ data: { organizationId, role: 'member', userId: requesterId } })
    const makeTeam = async (name: string) => {
      const project = await prisma.project.create({ data: { name, organizationId } })
      const team = await prisma.team.create({ data: { name, projectId: project.id } })
      await prisma.project.update({ data: { teamId: team.id }, where: { id: project.id } })
      return { project, team }
    }
    const home = await makeTeam('The Carters')
    const away = await makeTeam('Elsewhere')
    await prisma.projectMember.create({ data: { projectId: home.project.id, userId: requesterId } })
    // The parents' project of the same team, which this person is not in.
    const parents = await prisma.project.create({ data: { name: 'Parents', organizationId, teamId: home.team.id } })
    const shopping = await createBoard(prisma, { id: home.project.id, organizationId }, { name: 'Shopping' })
    const parentsBoard = await createBoard(prisma, { id: parents.id, organizationId }, { name: 'Bills' })
    await prisma.agent.create({ data: { id: agentId, name: 'Basil', organizationId, teamId: home.team.id,
      toolPolicy: listsPolicy, recruitKey: 'basil' } })

    const chatIn = async (projectId: string, teamId: string) => {
      const channel = await prisma.channel.create({ data: {
        dmKey: `helper-lists:${randomUUID()}`, label: 'Basil', organizationId, projectId, teamId, type: 'dm',
        visibility: 'private', members: { create: { role: 'owner', userId: requesterId } },
      } })
      await prisma.agentBinding.create({ data: { agentId, channelId: channel.id } })
      return channel
    }
    const contextIn = (channel: { id: string; projectId: string | null }, teamId: string) => ({
      actorContext: {
        actionContext: { requestId: randomUUID() },
        actor: { actorId: requesterId, actorType: 'user', roles: ['member'] },
        tenant: { organizationId, teamId },
      },
      agentId,
      agentKind: 'shared',
      channel: { id: channel.id, organizationId, owningTeamId: teamId, projectId: channel.projectId },
      consumedSources: createConsumedSourceSink(),
      ledgerIdentity: null,
      prisma,
      realtimeTransport: { publishWs: async () => undefined },
      run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
      toolCallId: randomUUID(),
    }) as unknown as BuiltinToolRuntimeContext

    // Mum's own chat with Basil is in the family's project.
    const chat = contextIn(await chatIn(home.project.id, home.team.id), home.team.id)
    const boards = await runTicketBoardReadTool(chat, {})
    assert.match(boards.outputPreview, new RegExp(`Board "Shopping" \\| boardId=${shopping.id}`))

    const created = await runTicketCreateTool(chat, { boardId: shopping.id, title: 'Milk (Ella asked)' })
    const milkId = /ticketId=([0-9a-f-]{36})/u.exec(created.outputPreview)?.[1]
    assert.ok(milkId, created.outputPreview)
    const milk = await prisma.task.findUniqueOrThrow({ where: { id: milkId } })
    assert.equal(milk.boardId, shopping.id, 'on the Shopping list')
    assert.equal(milk.createdByUserId, requesterId, 'added for the person who asked')
    assert.match((await runTicketListTool(chat, {})).outputPreview, /Milk \(Ella asked\)/u)

    await runTicketTransitionTool(chat, { status: 'done', ticketId: milkId })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: milkId } })).status, 'done', 'ticked')
    await runTicketTransitionTool(chat, { status: 'inbox', ticketId: milkId })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: milkId } })).status, 'inbox', 'unticked')
    await runTicketUpdateTool(chat, { ticketId: milkId, title: 'Milk, 2 l' })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: milkId } })).title, 'Milk, 2 l', 'edited')
    await runTicketTransitionTool(chat, { status: 'cancelled', ticketId: milkId })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: milkId } })).status, 'cancelled', 'removed')

    // Another project of the same team is not the one this chat works in.
    await assert.rejects(runTicketBoardReadTool(chat, { projectId: parents.id }),
      /only on the project that owns this channel/u)
    await assert.rejects(runTicketCreateTool(chat, { boardId: parentsBoard.id, title: 'Pay the council' }))
    assert.equal(await prisma.task.count({ where: { boardId: parentsBoard.id } }), 0, 'nothing on another board')
    // Another team's project, likewise.
    await assert.rejects(runTicketBoardReadTool(chat, { projectId: away.project.id }),
      /only on the project that owns this channel/u)
    // A conversation in a project Mum cannot open reads none of its boards, even with Basil in it.
    const closed = contextIn(await chatIn(parents.id, home.team.id), home.team.id)
    await assert.rejects(runTicketBoardReadTool(closed, {}), /cannot open this project/u)
    await assert.rejects(runTicketCreateTool(closed, { title: 'Sneaky' }), /cannot open this project/u)
    assert.equal(await prisma.task.count({ where: { projectId: parents.id } }), 0)
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: requesterId } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
