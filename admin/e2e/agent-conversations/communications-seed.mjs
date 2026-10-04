import { randomUUID } from 'node:crypto'

/** Persist ordinary product records, including hidden prompts that must never reach the reader. */
export const seedCommunicationHistory = async (prisma, fixture) => {
  const title = 'Compare the release options'
  const activeConversation = await prisma.thread.create({ data: {
    channelId: fixture.dmRoom.id, agentId: fixture.agent.id, startedByUserId: fixture.owner.id,
    title, messages: { create: { role: 'user', userId: fixture.owner.id, content: 'Please compare the release options.' } },
  } })
  const parent = await prisma.run.create({ data: {
    agentId: fixture.agent.id, threadId: activeConversation.id, status: 'completed',
  } })
  const exchanges = []
  for (const name of ['Release Researcher', 'Release Designer']) {
    const target = await prisma.agent.create({ data: {
      organizationId: fixture.scope.organizationId, teamId: fixture.scope.teamId,
      projectId: fixture.scope.projectId, name, visibility: 'team',
    } })
    await prisma.agentBinding.create({ data: { agentId: target.id, channelId: fixture.privateRoom.id } })
    const targetThread = await prisma.thread.create({ data: {
      channelId: fixture.privateRoom.id, agentId: target.id, title: `${name} assignment`,
      messages: { create: { role: 'system', content: 'hidden-communication-prompt-canary' } },
    } })
    const targetRun = await prisma.run.create({ data: {
      agentId: target.id, threadId: targetThread.id, status: 'completed',
    } })
    const brief = `Compare a phased rollout with a full launch. ${name}, which gives the team a safer release next week?`
    const result = 'I recommend a phased rollout, starting with the pilot group on Monday. That gives us two days to check the new conversation browser against real usage.\n\nThe pilot should cover phone and desktop, shared rooms, and permission changes during a session. A full launch would affect the whole team if navigation fails.\n\nIf those checks pass by Wednesday, expand access on Thursday and confirm there are no blocked conversations.'
    const delegation = await prisma.agentDelegation.create({ data: {
      organizationId: fixture.scope.organizationId, coordinatorAgentId: fixture.agent.id,
      targetAgentId: target.id, rootRunId: parent.id, parentRunId: parent.id,
      targetRunId: targetRun.id, returnThreadId: activeConversation.id, kind: 'specialist',
      status: 'completed', correlationKey: randomUUID(), depth: 1, brief, resultText: result,
      actorContext: {}, finishedAt: new Date(),
    } })
    exchanges.push({ id: `delegation:${delegation.id}`, title, correspondent: name, brief, result })
  }
  const other = await prisma.thread.create({ data: {
    channelId: fixture.privateRoom.id, agentId: fixture.agent.id, title: 'Release support plan',
    messages: { create: { role: 'assistant', agentId: fixture.agent.id, content: 'The support team will review the pilot feedback on Wednesday.' } },
  } })
  return { activeConversation, exchanges, otherConversation: {
    id: other.id, channelId: fixture.privateRoom.id, title: other.title,
    roomLabel: fixture.privateRoom.label, body: 'The support team will review the pilot feedback on Wednesday.',
  } }
}
