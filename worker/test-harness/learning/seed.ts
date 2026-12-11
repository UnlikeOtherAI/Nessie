// One isolated organisation per (fixture, arm, repeat): `pipeline.ts`'
// `seedScope`, the arm's builtin policy, the fixture world as a granted
// connector, and for B5 the gold procedure as an always-loaded platform skill.
// Nothing evaluator-private is written here; this module cannot import it.
import { randomUUID } from 'node:crypto'
import {
  createPlatformSkill, createPlatformSkillPage, draftPlatformSkillSnapshot, getPlatformSkill, publishPlatformSkill,
  resolveAgentSkillPolicy, saveAgentSkillPolicy,
} from '@nessie/knowledge'
import { catalogContentDigest } from '@nessie/runtime'
import type { AgentEffort, AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'

import type { ArmSpec } from './arms.js'
import { exposedGoldProcedure, type LearningFixture } from './fixtures/index.js'
import { installWorldConnector, type WorldConnector } from './world-connector.js'
import { seedScope, type SeedScope } from '../pipeline.js'

export type GoldSkill = { skillId: string; categoryId: string; authorUserId: string }

export type ArmOrganization = {
  fixtureId: string
  armId: ArmSpec['id']
  repeat: number
  scope: SeedScope
  connector: WorldConnector | null
  goldSkill: GoldSkill | null
}

/** The model a live arm's agent runs on; mock mode keeps the seeded `mock-model`. */
export type AgentModel = { provider: string; model: string }

/**
 * B5's expert procedure, published the way an operator publishes a platform
 * skill (a clean content review, then publication) and selected as `always`
 * for this agent only. The author is a separate super-admin fixture user, so
 * the evaluated agent's requester holds no elevated role.
 */
const publishGoldSkill = async (
  prisma: PrismaClient, scope: SeedScope, fixture: LearningFixture,
): Promise<GoldSkill> => {
  const suffix = randomUUID().slice(0, 8)
  const author = await prisma.user.create({ data: {
    email: `learning-skill-author-${suffix}@example.test`, displayName: 'Learning skill author', superAdmin: true,
  } })
  const category = await prisma.platformSkillCategory.create({ data: {
    slug: `learning-${fixture.id.toLowerCase()}-${suffix}`, name: `Learning ${fixture.id} ${suffix}` } })
  const skill = await createPlatformSkill(prisma, author.id, { slug: `learning-${fixture.id.toLowerCase()}-${suffix}`,
    name: fixture.title, description: `How to do this task (${fixture.id} gold procedure).`, categoryId: category.id })
  await createPlatformSkillPage(prisma, author.id, skill.id, { kind: 'document', title: 'SKILL.md',
    body: exposedGoldProcedure(fixture) })
  const { snapshot } = await draftPlatformSkillSnapshot(prisma, skill.id)
  await prisma.catalogContentReview.create({ data: { subjectId: skill.id, subjectKind: 'skill_bundle',
    digest: catalogContentDigest(snapshot), snapshot: snapshot as Prisma.InputJsonValue, requestKey: randomUUID(),
    requestedBy: author.id, state: 'clean', model: 'learning-harness-fixture-review', completedAt: new Date() } })
  await publishPlatformSkill(prisma, author.id, skill.id, (await getPlatformSkill(prisma, skill.id)).revision)
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: scope.userId, roles: ['owner'] },
    tenant: { organizationId: scope.organizationId, teamId: scope.teamId, projectId: scope.projectId },
    actionContext: { requestId: `learning-skill-${suffix}` } } as AuthorizedActionContext
  const policy = await resolveAgentSkillPolicy(prisma, scope.agentId)
  await saveAgentSkillPolicy(prisma, actor, scope.agentId, { mode: 'selected_only', revision: policy.revision,
    unavailableSelections: [], selections: [{ skillId: skill.id, loadMode: 'always' }] })
  return { skillId: skill.id, categoryId: category.id, authorUserId: author.id }
}

export const seedArmOrganization = async (prisma: PrismaClient, input: {
  fixture: LearningFixture
  arm: ArmSpec
  repeat: number
  agentModel?: AgentModel
  agentEffort?: AgentEffort
}): Promise<ArmOrganization> => {
  const scope = await seedScope(prisma, 'learning-eval')
  // The arm's policy first: the connector grant below adds its own entries to it.
  // The agent is bound to its room, as an agent a team talks to is.
  await prisma.agent.update({ where: { id: scope.agentId }, data: {
    bindings: { create: { channelId: scope.channelId } },
    memoryEnabled: input.arm.consolidate,
    toolPolicy: input.arm.toolPolicy,
    systemPrompt: 'You are a team agent. Use the tools you have to do what the person asks.',
    ...(input.agentModel ? { provider: input.agentModel.provider, model: input.agentModel.model } : {}),
    ...(input.agentEffort !== undefined ? { effort: input.agentEffort } : {}),
  } })
  // B5 publishes platform-wide releases. Every other arm must be unable to discover them.
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: scope.userId, roles: ['owner'] },
    tenant: { organizationId: scope.organizationId, teamId: scope.teamId, projectId: scope.projectId },
    actionContext: { requestId: `learning-skill-isolation:${randomUUID()}` } } as AuthorizedActionContext
  const policy = await resolveAgentSkillPolicy(prisma, scope.agentId)
  await saveAgentSkillPolicy(prisma, actor, scope.agentId, { mode: 'selected_only', revision: policy.revision,
    unavailableSelections: [], selections: [] })
  const connector = input.fixture.world ? await installWorldConnector(prisma, scope, input.fixture) : null
  const goldSkill = input.arm.goldSkill ? await publishGoldSkill(prisma, scope, input.fixture) : null
  return { fixtureId: input.fixture.id, armId: input.arm.id, repeat: input.repeat, scope, connector, goldSkill }
}

/** Remove a gold skill and its author; the organisation itself goes through `cleanupScope`. */
export const removeGoldSkill = async (prisma: PrismaClient, skill: GoldSkill): Promise<void> => {
  await prisma.platformSkillAudit.deleteMany({ where: { skillId: skill.skillId } })
  await prisma.catalogContentReview.deleteMany({ where: { subjectId: skill.skillId } })
  await prisma.platformSkillPage.updateMany({ where: { skillId: skill.skillId }, data: { parentPageId: null } })
  await prisma.platformSkill.deleteMany({ where: { id: skill.skillId } })
  await prisma.platformSkillCategory.deleteMany({ where: { id: skill.categoryId } })
  await prisma.user.deleteMany({ where: { id: skill.authorUserId } })
}
