import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { setCommsEndpointAgentAccess } from '@nessie/team-admin'
import { withEmail, message, conversationOf, type MailFixture } from '../../worker/test/db/clients-email-fixture.js'
import { runClientsAskTool } from '../../worker/src/run/pa-tools/clients-question.js'
import { runClientsReadTool } from '../../worker/src/run/pa-tools/clients-tools.js'
import type { RunContext } from '../../worker/src/run/execute/types.js'
import { registerAgentCardRoutes } from '../src/routes/agent-cards.js'
import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import type { RouteDeps } from '../src/routes/types.js'

export const origin = 'http://localhost:5455'
export const replyTokenFrom = (read: Awaited<ReturnType<typeof runClientsReadTool>>) => {
  const token = /replyToken: (\S+)/.exec(read.outputPreview)?.[1]
  assert.ok(token)
  return token
}

export const receipt = async (context: ReturnType<MailFixture['toolContext']>) =>
  replyTokenFrom(await runClientsReadTool(context, {}))

export const withQuestion = (run: (fixture: Awaited<ReturnType<typeof setup>>) => Promise<void>) =>
  withEmail(async (mail) => {
  const fixture = await setup(mail)
  try { await run(fixture) } finally {
    await fixture.app.close()
    const questions = await mail.prisma.commsQuestion.findMany({
      where: { agentId: mail.agentId }, select: { id: true },
    })
    await mail.prisma.queueJob.deleteMany({ where: { idempotencyKey: {
      in: questions.map(row => `clients-question-answer:${row.id}`),
    } } })
    await mail.prisma.user.delete({ where: { id: fixture.staff.id } })
  }
})

const setup = async (mail: MailFixture) => {
  const { prisma, organizationId, teamId, agentId, endpointId, memberId } = mail
  const project = await prisma.project.create({ data: { organizationId, teamId, name: 'Book catalogue' } })
  const channel = await prisma.channel.create({ data: { organizationId, teamId, projectId: project.id,
    label: 'Book questions', slug: 'book-questions', visibility: 'public', agentBindings: { create: { agentId } } } })
  await setCommsEndpointAgentAccess(prisma, { organizationId, endpointId, agentId, actorUserId: memberId,
    mode: 'draft', questionChannelId: channel.id })
  await mail.activate()
  await prisma.mailboxConnection.update({ where: { id: mail.mailboxId }, data: { mailAutomationSettings: {} } })
  const incoming = message({ body: 'Máte podepsanou Babičku? pls check ty', from: 'book-customer@example.test' })
  await mail.sync([incoming])
  const conversation = await conversationOf(mail)
  const initialRun = await prisma.run.findFirstOrThrow({ where: { agentId, threadId: conversation.agentThreadId! } })
  const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId }, select: { roomChannel: true } })
  const room = endpoint.roomChannel!
  const contextFor = (runId: string) => {
    const context = mail.toolContext({ conversationId: conversation.id, runId })
    context.channel = { ...room, owningTeamId: teamId } as typeof context.channel
    context.actorContext = AuthorizedActionContextSchema.parse({ ...context.actorContext,
      tenant: { ...context.actorContext.tenant, teamId } })
    context.run.threadId = initialRun.threadId!
    context.runContext = { ...context.runContext, agent: { id: agentId, agentKind: 'shared' }, channel: context.channel,
      boundAgentIds: [agentId], run: context.run, consumedSources: context.consumedSources } as unknown as RunContext
    return context
  }
  const context = contextFor(initialRun.id)
  const staff = await prisma.user.create({ data: { displayName: 'Colleague', email: `${randomUUID()}@example.test`,
    organizationMembers: { create: { organizationId, role: 'member' } },
    teamMembers: { create: { teamId } } } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: staff.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId, projectId: project.id }, actionContext: { requestId: randomUUID() } })
  const app = Fastify({ logger: false })
  const routeDeps = { ...createRequestHelpers(prisma), prisma, config: { mode: 'local' },
    allowedCorsOrigins: new Set([origin]), parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
    isJsonContentType: () => true, requireUserActor: () => true, requireActorContext: () => actor,
    dashboardCredentials: {}, mcpSecretStore: {}, messageMemoryCaptureConfig: null,
    personDisplays: context.personDisplays,
    realtimeHub: { publishWs: async () => undefined },
  } as unknown as RouteDeps & { dashboardCredentials: never }
  registerAgentCardRoutes(app, routeDeps)
  registerCustomerCommsEndpointAgentRoutes(app, routeDeps)
  const ask = async () => {
    const result = await runClientsAskTool(context, { replyToken: await receipt(context),
      question: 'Máme podepsanou Babičku skladem? Odpověď je pro tohoto zákazníka.' })
    return JSON.parse(result.outputPreview) as { cardId: string }
  }
  const share = (cardId: string, answer = 'Jo, jeden podepsaný výtisk máme. rezervujem ho, np 🙂') => app.inject({
    method: 'POST', url: `/api/v1/agents/agent-cards/${cardId}/respond`, headers: { origin },
    payload: { actionKey: 'share_answer', values: { answer } },
  })
  return { ...mail, project, channel, staff, actor, app, initialRun, context,
    contextFor, conversation, incoming, ask, share }
}
