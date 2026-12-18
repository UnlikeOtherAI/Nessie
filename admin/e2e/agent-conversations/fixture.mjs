// One organisation, two people, two ordinary agents and the Personal Assistant.
//
// The shape the cases need: A can see everything, B can see only the public
// room, and agent X is bound to all three rooms — so "the list shows only what
// the viewer is privy to" has something to withhold. Agent Y is bound to the
// public room alone, which is what gives that room the two agents the rail's
// strip exists for, and what lets "a conversation's audience is its room, not
// its starter" be asserted from B's side. Every row is written through the
// same functions the product writes them with (`seedScope`,
// `ensurePersonalAssistantBootstrap`); nothing here re-implements a rule the
// suite then proves.
import { MemberRole } from '@prisma/client'
import { randomUUID } from 'node:crypto'

/** Sent in the first conversation; must never appear in the second. */
export const ALPHA_QUESTION = 'Alpha question one'
/** Sent in the second conversation; must never appear in the first. */
export const BETA_QUESTION = 'Beta question two'
/**
 * What the first conversation is renamed to, through the header's own door.
 * Deliberately unlike anything said in it, so an assertion on the title cannot
 * pass on the strength of a message.
 */
export const RENAMED_TITLE = 'Alpha renamed'

export const seedFixture = async (pipeline, seedScope, ensurePersonalAssistantBootstrap) => {
  const prisma = pipeline.prisma
  const scope = await seedScope(prisma, 'agent-conversations-browser')
  const suffix = scope.organizationId.slice(0, 8)
  const owner = { id: scope.userId, role: MemberRole.owner, sessionId: randomUUID() }
  const outsider = await prisma.user.create({
    data: {
      displayName: 'Bára Outsider',
      email: `agent-conversations-outsider-${Date.now()}@example.test`,
    },
  })
  const outsiderSessionId = randomUUID()

  const agentName = `Pricing Analyst ${suffix}`
  // A's own room with the agent — a two-party `dm` whose bindings are exactly
  // this agent, which is the first room `startAgentConversation` resolves to.
  //
  // Most cases live here because a DM is the narrowest surface: exactly one
  // agent, so the rail names it without a strip and the panel's accessible name
  // is a fixed string. The ordinary rooms below carry the two cases a DM cannot
  // state — a room the agent merely works in (`room-rail`) and a room with two
  // of them (`room-strip`).
  const dmRoom = await prisma.channel.create({
    data: {
      dmKey: `agent:${scope.organizationId}:${owner.id}:${scope.agentId}`,
      label: agentName,
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      teamId: scope.teamId,
      type: 'dm',
      visibility: 'private',
    },
  })
  // Private and standard: A is a member, B is not, and the agent is bound — so
  // its General row belongs in A's list through the binding arm and in nobody
  // else's.
  const privateRoom = await prisma.channel.create({
    data: {
      label: 'Pricing room',
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      // A standard channel carries a slug (check constraint); a DM does not.
      slug: `pricing-room-${suffix}`,
      teamId: scope.teamId,
      visibility: 'private',
    },
  })
  // Public: both people are members, and both agents are bound. Three cases
  // stand on it — the withheld card (one doorway, two readers, two different
  // renderings), the rail's agent strip, and B's read of a conversation A
  // started, which is the room's audience rather than the starter's.
  const publicRoom = await prisma.channel.create({
    data: {
      label: 'Team desk',
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      slug: `team-desk-${suffix}`,
      teamId: scope.teamId,
      visibility: 'public',
    },
  })
  const [dmThread, privateThread, publicThread] = await Promise.all([
    prisma.thread.create({ data: { channelId: dmRoom.id, title: agentName } }),
    prisma.thread.create({ data: { channelId: privateRoom.id, title: 'Pricing room' } }),
    prisma.thread.create({ data: { channelId: publicRoom.id, title: 'Team desk' } }),
  ])

  await prisma.$transaction([
    prisma.authSession.createMany({
      data: [
        { id: owner.sessionId, userId: owner.id },
        { id: outsiderSessionId, userId: outsider.id },
      ],
    }),
    prisma.refreshToken.createMany({
      data: [
        { sessionId: owner.sessionId, userId: owner.id },
        { sessionId: outsiderSessionId, userId: outsider.id },
      ].map((entry) => ({
        expiresAt: new Date(Date.now() + 86_400_000),
        familyId: entry.sessionId,
        providerId: 'local',
        providerType: 'local-bootstrap',
        sessionId: entry.sessionId,
        tokenHash: `agent-conversations-session-${entry.userId}`,
        userId: entry.userId,
      })),
    }),
    prisma.organizationMember.createMany({
      data: [
        { organizationId: scope.organizationId, role: MemberRole.member, userId: outsider.id },
      ],
    }),
    prisma.projectMember.createMany({
      data: [
        { projectId: scope.projectId, role: MemberRole.member, userId: outsider.id },
      ],
    }),
    prisma.teamMember.createMany({
      data: [
        { teamId: scope.teamId, role: MemberRole.member, userId: outsider.id },
      ],
    }),
    prisma.channelMember.createMany({
      data: [
        { channelId: dmRoom.id, role: MemberRole.member, userId: owner.id },
        { channelId: privateRoom.id, role: MemberRole.member, userId: owner.id },
        { channelId: publicRoom.id, role: MemberRole.member, userId: owner.id },
        { channelId: publicRoom.id, role: MemberRole.member, userId: outsider.id },
      ],
    }),
    // An ordinary shared agent, inserted rather than created through the agent
    // route: the route generates an avatar, which is a model call this suite
    // has no business scripting.
    prisma.agent.update({
      where: { id: scope.agentId },
      data: {
        agentKind: 'shared',
        name: agentName,
        ownerUserId: owner.id,
        projectId: scope.projectId,
        systemManaged: false,
        teamId: scope.teamId,
        visibility: 'team',
      },
    }),
    prisma.agentBinding.createMany({
      data: [
        { agentId: scope.agentId, channelId: dmRoom.id },
        { agentId: scope.agentId, channelId: privateRoom.id },
        { agentId: scope.agentId, channelId: publicRoom.id },
      ],
    }),
  ])

  // Y: a second ordinary agent, in the public room alone. Inserted directly for
  // the same reason X is — the agent route generates an avatar, which is a
  // model call this suite has no business scripting — and *after* the
  // transaction above, because `agents_organization_id_owner_user_id_fkey`
  // requires the owner's organisation membership to exist first. Its creation
  // being later than X's is what makes X the first agent `GET /api/v1/agents`
  // returns (`orderBy: createdAt asc`), so the strip opens on X and selecting Y
  // is a real change of subject.
  const secondAgentName = `Copy Reviewer ${suffix}`
  const secondAgent = await prisma.agent.create({
    data: {
      agentKind: 'shared',
      bindings: { create: [{ channelId: publicRoom.id }] },
      model: 'mock-model',
      name: secondAgentName,
      organizationId: scope.organizationId,
      ownerUserId: owner.id,
      projectId: scope.projectId,
      provider: 'openai',
      systemManaged: false,
      systemPrompt: 'You are a deterministic smoke-test assistant. Keep answers short.',
      teamId: scope.teamId,
      visibility: 'team',
    },
  })

  // The Personal Assistant, through the very function every sign-in calls. Its
  // DM, its thread and its default tool grants come with it — including
  // `agent_conversation_start`, which the card case needs in the toolset.
  const assistant = await ensurePersonalAssistantBootstrap(prisma, {
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    userId: owner.id,
  })

  return {
    agent: { id: scope.agentId, name: agentName },
    assistant,
    dmRoom,
    dmThread,
    outsider: { id: outsider.id, role: MemberRole.member, sessionId: outsiderSessionId },
    owner,
    privateRoom,
    privateThread,
    publicRoom,
    publicThread,
    scope,
    secondAgent: { id: secondAgent.id, name: secondAgentName },
  }
}

/** A session token for one of the fixture's people, exactly as the API mints one. */
export const tokenFor = async (issueSessionToken, user, scope) => (await issueSessionToken({
  org: scope.organizationId,
  proj: scope.projectId,
  providerId: 'local',
  providerType: 'local-bootstrap',
  roles: [user.role],
  sub: user.id,
  team: scope.teamId,
  tv: 0,
}, process.env.NESSIE_AUTH_SECRET, 3_600, user.sessionId)).token

/**
 * The doorway message production writes, planted in a room both people can
 * read.
 *
 * The card itself is server-written only, and the two tools that write it put
 * it where the run was — A's private assistant DM, which B can never open. To
 * see the *card's own* per-viewer resolution in a browser, the same pointer has
 * to sit somewhere both readers stand. This is the one row the suite inserts
 * directly rather than through a door (the precedent is
 * `seedDashboardWorkspace`'s presentation pointer); everything the case then
 * asserts — the fetch, the 404, the withheld idiom — is real product code.
 */
export const plantConversationRef = async (prisma, { agentId, channelId, threadId, into }) =>
  prisma.message.create({
    data: {
      content: 'Sharing where this is being worked on.',
      metadata: { conversationRef: { agentId, channelId, schemaVersion: 1, threadId } },
      role: 'assistant',
      threadId: into,
    },
    select: { id: true },
  })

/** The newest run for (agent, thread), however it was admitted. */
export const waitForRun = async (pipeline, { agentId, threadId, timeoutMs = 60_000 }) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const run = await pipeline.prisma.run.findFirst({
      orderBy: { createdAt: 'desc' },
      where: { agentId, threadId },
    })
    if (run) return run
    await new Promise((done) => { setTimeout(done, 100) })
  }
  throw new Error(`No run was admitted for thread ${threadId}`)
}

/**
 * Two tickets the agent works, each with its work thread in the public room,
 * and a person who reads that room but cannot edit the project's boards
 * (docs/standards/ticket-work.md → "The work thread").
 *
 * The thread and its wake row are written by the functions the ticket work
 * seam writes them with (`ensureTicketWorkThread`, `writeTicketWorkThreadRow`);
 * the trigger and the work records are inserted, because what starts real work
 * is a person's move through the dispatcher — a different suite's claim — and
 * this one is about where the threads land in a conversation list and who may
 * write in them.
 */
export const seedTicketThreads = async (prisma, fixture) => {
  const { ensureTicketWorkThread, ticketWorkThreadTitle } =
    await import('../../../packages/team-admin/src/ticket-work-thread.ts')
  const { writeTicketWorkThreadRow } = await import('../../../worker/src/control/ticket-work-run.ts')
  const { cancelTicketWorkReminder } = await import('../../../packages/team-admin/src/agent-reminders.ts')
  const { scope } = fixture
  const board = await prisma.board.create({
    data: { name: 'Engineering', organizationId: scope.organizationId, position: 9, projectId: scope.projectId },
  })
  const trigger = await prisma.agentTrigger.create({
    data: {
      agentId: fixture.agent.id,
      config: { boardId: board.id, instructions: { general: 'Triage the ticket.' } },
      name: 'Start work from In progress',
      scopeBoardId: board.id,
      scopeProjectId: scope.projectId,
      targetChannelId: fixture.publicRoom.id,
      type: 'ticket_changed',
    },
  })
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: fixture.owner.id }, select: { displayName: true } })
  const tickets = []
  for (const [title, status] of [['Fix login redirect', 'active'], ['Refactor billing', 'parked']]) {
    const task = await prisma.task.create({
      data: { organizationId: scope.organizationId, projectId: scope.projectId, title, boardId: board.id },
    })
    const thread = await prisma.$transaction((tx) => ensureTicketWorkThread(tx, {
      agentId: fixture.agent.id,
      channelId: fixture.publicRoom.id,
      taskId: task.id,
      title: ticketWorkThreadTitle({ title }),
      triggerId: trigger.id,
    }))
    const work = await prisma.agentTicketWork.create({
      data: {
        agentId: fixture.agent.id, organizationId: scope.organizationId, projectId: scope.projectId,
        startedByUserId: fixture.owner.id, status, taskId: task.id, threadId: thread.id, triggerId: trigger.id,
      },
    })
    await writeTicketWorkThreadRow(prisma, {
      event: { kind: 'woken', reason: 'pickup', summary: `work started — ${owner.displayName} moved the ticket into a start-work column`, workId: work.id },
      threadId: thread.id,
    })
    tickets.push({ task, threadId: thread.id, title })
  }
  const firstWork = await prisma.agentTicketWork.findFirstOrThrow({ where: { threadId: tickets[0].threadId } })
  await writeTicketWorkThreadRow(prisma, {
    event: {
      kind: 'woken', reason: 'ticket_commented', summary: `${owner.displayName} commented`,
      workId: firstWork.id,
    },
    threadId: tickets[0].threadId,
  })
  // The agent's reminder, cancelled on the ticket's chip by the owner: the
  // thread says who, through the very function the cancel route calls.
  const reminder = await prisma.agentReminder.create({
    data: {
      agentId: fixture.agent.id, threadId: tickets[0].threadId, workId: firstWork.id,
      dueAt: new Date(Date.now() + 20 * 60_000), note: 'waiting for CI',
    },
  })
  await cancelTicketWorkReminder(prisma, {
    taskId: tickets[0].task.id, reminderId: reminder.id, byUserId: fixture.owner.id,
  })

  // Reads the room as a member of its team and channel. Keep the visitor off
  // the project so they can read the work thread without editing its board.
  const visitor = await prisma.user.create({
    data: { displayName: 'Cleo Visitor', email: `agent-conversations-visitor-${Date.now()}@example.test` },
  })
  const visitorSessionId = randomUUID()
  await prisma.$transaction([
    prisma.authSession.create({ data: { id: visitorSessionId, userId: visitor.id } }),
    prisma.refreshToken.create({
      data: {
        expiresAt: new Date(Date.now() + 86_400_000), familyId: visitorSessionId, providerId: 'local',
        providerType: 'local-bootstrap', sessionId: visitorSessionId,
        tokenHash: `agent-conversations-session-${visitor.id}`, userId: visitor.id,
      },
    }),
    prisma.organizationMember.create({
      data: { organizationId: scope.organizationId, role: MemberRole.member, userId: visitor.id },
    }),
    prisma.teamMember.create({
      data: { teamId: scope.teamId, role: MemberRole.member, userId: visitor.id },
    }),
    prisma.channelMember.create({
      data: { channelId: fixture.publicRoom.id, role: MemberRole.member, userId: visitor.id },
    }),
  ])
  return {
    tickets,
    visitor: { id: visitor.id, role: MemberRole.member, sessionId: visitorSessionId },
  }
}
