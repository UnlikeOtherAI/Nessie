import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import Fastify from 'fastify'
import { PrismaClient, type Prisma } from '@prisma/client'
import { createNativeKnowledgeProvider, type NativeKnowledgeProviderOptions } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerKnowledgeBaseRoutes } from '../../src/routes/knowledge-base.js'

export const seedKnowledgeCreation = async (
  t: TestContext, options: NativeKnowledgeProviderOptions = {}, onReceiptLockAttempt?: () => void,
) => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const ids = { organizationId: randomUUID(), userId: randomUUID(), projectId: randomUUID(),
    teamId: randomUUID(), spaceId: randomUUID() }
  let successful = false
  const retained = () => t.diagnostic(`Retained knowledge fixture: ${JSON.stringify(ids)}`)
  t.after(async () => {
    try {
      if (!successful) { retained(); return }
      await prisma.$transaction([
        prisma.operationReceipt.deleteMany({ where: { scopeKind: 'knowledge_page_creation', organizationId: ids.organizationId } }),
        prisma.organization.deleteMany({ where: { id: ids.organizationId } }),
        prisma.user.deleteMany({ where: { id: ids.userId } }),
      ])
    } catch (error) { retained(); throw error } finally {
      await Promise.all([prisma.$disconnect(), app.close()])
    }
  })
  const org = await prisma.organization.create({ data: {
    id: ids.organizationId, name: `creation-recovery-${randomUUID()}`,
  } })
  const user = await prisma.user.create({ data: {
    id: ids.userId, email: `${randomUUID()}@test.local`, displayName: 'Writer',
  } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: {
    id: ids.projectId, organizationId: org.id, name: 'Project',
  } })
  const team = await prisma.team.create({ data: { id: ids.teamId, projectId: project.id, name: 'Team' } })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }
  for (const action of ['create', 'view', 'edit', 'approve'] as const) {
    await prisma.policyRule.create({ data: { organizationId: org.id, scope: 'organization', scopeId: org.id,
      resourceType: 'knowledge_page', action, effect: 'allow', createdBy: user.id,
      bindings: { create: { actorType: 'role', actorId: '*' } } } })
  }
  const space = await prisma.knowledgeSpace.create({ data: {
    id: ids.spaceId, organizationId: org.id, projectId: project.id, teamId: team.id, createdBy: user.id, name: 'Docs',
    visibility: 'organization',
  } })
  const provider = createNativeKnowledgeProvider(prisma, options)
  const routePrisma = onReceiptLockAttempt ? new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction((tx) =>
      work(new Proxy(tx, { get(client, method) {
        if (method !== '$executeRaw') return Reflect.get(client, method)
        return (...args: Parameters<typeof client.$executeRaw>) => {
          if (typeof args[1] === 'string' && args[1].startsWith('{')) onReceiptLockAttempt()
          return client.$executeRaw(...args)
        }
      } })))
  } }) : prisma
  const deps = { prisma: routePrisma, knowledgeProvider: provider, requireActorContext: () => actor }
  registerKnowledgeBaseRoutes(app, deps as unknown as Parameters<typeof registerKnowledgeBaseRoutes>[1])
  const create = (key: string, payload: Record<string, unknown>) => app.inject({ method: 'POST',
    url: `/api/knowledge-base/spaces/${space.id}/pages`, headers: { 'idempotency-key': key }, payload })
  const receipt = (key: string) => app.inject({ method: 'GET',
    url: `/api/knowledge-base/spaces/${space.id}/page-creations/${key}` })
  const markSuccessful = () => { successful = true }
  return { prisma, org, user, project, team, actor, space, app, provider, create, receipt, markSuccessful }
}
