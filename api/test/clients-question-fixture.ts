import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { setCommsEndpointAgentAccess } from '@nessie/team-admin'
import { withEmail, message, conversationOf, type MailFixture, type MailFixtureOptions }
  from '../../worker/test/db/clients-email-fixture.js'
import { runClientsAskTool } from '../../worker/src/run/pa-tools/clients-question.js'
import { runClientsReadTool } from '../../worker/src/run/pa-tools/clients-tools.js'
import type { RunContext } from '../../worker/src/run/execute/types.js'
import { registerAgentCardRoutes } from '../src/routes/agent-cards.js'
import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import type { RouteDeps } from '../src/routes/types.js'

export const origin = 'http://localhost:5455'
export const receipt = async (context: ReturnType<MailFixture['toolContext']>) => {
  const read = await runClientsReadTool(context, {})
  const token = /replyToken: (\S+)/.exec(read.outputPreview)?.[1]
  assert.ok(token)
  return token
}

export const withQuestion = (
  run: (fixture: Awaited<ReturnType<typeof setup>>) => Promise<void>, options: MailFixtureOptions = {},
) =>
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
    if (mail.boundUoa) {
      await mail.prisma.productAccountLink.deleteMany({ where: { organizationId: mail.organizationId,
        userId: fixture.staff.id, productSlug: 'nessie' } })
      await mail.prisma.organizationPrincipal.deleteMany({ where: { organizationId: mail.organizationId,
        userId: fixture.staff.id } })
    }
    await mail.prisma.user.delete({ where: { id: fixture.staff.id } })
  }
}, options)

const setup = async (mail: MailFixture) => {
  const { prisma, organizationId, teamId, agentId, endpointId, memberId } = mail
  const project = await prisma.project.create({ data: { organizationId, teamId, name: 'Book catalogue' } })
  const channel = await prisma.channel.create({ data: { organizationId, teamId, projectId: project.id,
    label: 'Book questions', slug: 'book-questions', visibility: 'public', agentBindings: { create: { agentId } } } })
  const readerAuthority: Parameters<typeof setCommsEndpointAgentAccess>[1]['readerAuthority'] =
    mail.boundUoa ? async (_client, input) => ({ status: 'allowed', entitlements: {
      kind: 'uoa', organizationId: input.organizationId, userId: input.userId,
      organizationRole: 'owner', teamIds: [teamId], teamRoles: {},
    } }) : undefined
  await setCommsEndpointAgentAccess(prisma, { organizationId, endpointId, agentId, actorUserId: memberId,
    mode: 'draft', questionChannelId: channel.id, ...(readerAuthority ? { readerAuthority } : {}) })
  await mail.activate()
  await prisma.mailboxConnection.update({ where: { id: mail.mailboxId }, data: { mailAutomationSettings: {} } })
  const incoming = message({ body: 'Máte podepsanou Babičku? pls check ty', from: 'book-customer@example.test' })
  await mail.sync([incoming])
  const conversation = await conversationOf(mail)
  const initialRun = await prisma.run.findFirstOrThrow({ where: { agentId, threadId: conversation.agentThreadId! } })
  const room = await prisma.channel.findUniqueOrThrow({ where: { id: (await prisma.commsEndpoint.findUniqueOrThrow({
    where: { id: endpointId },
  })).roomChannelId! } })
  const contextFor = (runId: string) => {
    const context = mail.toolContext({ conversationId: conversation.id, runId })
    context.channel = { ...room, owningTeamId: teamId } as typeof context.channel
    context.actorContext = AuthorizedActionContextSchema.parse({ ...context.actorContext,
      tenant: { ...context.actorContext.tenant, teamId },
      actionContext: { ...context.actorContext.actionContext, ...(mail.boundUoa ? { uoaIdentity: {
        subject: mail.boundUoa.memberSubject, tokenVersion: 4,
        organizationId: mail.boundUoa.externalOrgId, teamId: mail.boundUoa.externalTeamId,
      } } : {}) } })
    context.run.threadId = initialRun.threadId!
    context.runContext = { ...context.runContext, agent: { id: agentId, agentKind: 'shared' }, channel: context.channel,
      boundAgentIds: [agentId], run: context.run, consumedSources: context.consumedSources } as unknown as RunContext
    return context
  }
  const context = contextFor(initialRun.id)
  const staffSub = `question-staff-${randomUUID()}`
  const staff = await prisma.user.create({ data: mail.boundUoa
    ? { uoaSub: staffSub }
    : { displayName: 'Colleague', email: `${randomUUID()}@example.test`,
      organizationMembers: { create: { organizationId, role: 'member' } },
      teamMembers: { create: { teamId } } } })
  if (mail.boundUoa) {
    await prisma.organizationPrincipal.create({ data: { organizationId, userId: staff.id, uoaSub: staffSub } })
    await prisma.productAccountLink.create({ data: { organizationId, userId: staff.id, productSlug: 'nessie',
      status: 'linked', activeOrgId: mail.boundUoa.externalOrgId, activeTeamId: mail.boundUoa.externalTeamId,
      uoaSub: staffSub, uoaTokenVersion: 4 } })
  }
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: staff.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId, projectId: project.id }, actionContext: { requestId: randomUUID(),
      ...(mail.boundUoa ? { uoaIdentity: { subject: staffSub, tokenVersion: 4,
        organizationId: mail.boundUoa.externalOrgId, teamId: mail.boundUoa.externalTeamId } } : {}) } })
  const app = Fastify({ logger: false })
  const routeDeps = { ...createRequestHelpers(prisma), prisma, config: { mode: 'local' },
    ...(mail.uoaEntitlementDeps ? { uoaEntitlementDeps: mail.uoaEntitlementDeps } : {}),
    allowedCorsOrigins: new Set([origin]), parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
    isJsonContentType: () => true, requireUserActor: () => true, requireActorContext: () => actor,
    dashboardCredentials: {}, mcpSecretStore: {}, messageMemoryCaptureConfig: null,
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
    method: 'POST', url: `/api/agent-cards/${cardId}/respond`, headers: { origin },
    payload: { actionKey: 'share_answer', values: { answer } },
  })
  return { ...mail, project, channel, staff, actor, app, initialRun, context,
    contextFor, conversation, incoming, ask, share }
}
