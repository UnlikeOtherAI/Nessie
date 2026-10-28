import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import {
  createPlatformSkill, createPlatformSkillPage, draftPlatformSkillSnapshot, getPlatformSkill,
  publishPlatformSkill, resolveAgentSkillPolicy, saveAgentSkillPolicy,
} from '@nessie/knowledge'
import { catalogContentDigest } from '@nessie/runtime'
import { RunExecuteJobPayloadSchema, type AgentSkillPolicyInput, type AuthorizedActionContext } from '@nessie/schemas'
import { makeContext } from '../../src/run/execute/prompt.fixture.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { admitRunSkills, loadRunAlwaysSkills } from '../../src/run/execute/run-skill-admission.js'
import { loadRunSkillIndex } from '../../src/run/execute/run-skill-index.js'
import { authorizeContextSources, currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { admitLocalActor } from './support.js'

/** Synthetic guidance only. Never publish this fixture into an installation. */
export const ROOT_BODY = '# Shared mailbox workflow\n'
  + 'Use the selected team. For a request about approval, read '
  + '[the responder reference](references/responders.md).\n'
  + 'Do not save configuration when the person asks for guidance only.\n'
export const REFERENCE_BODY = '# Responder reference\n'
  + 'Open Admin → Client tools → Channels and the connected shared mailbox. '
  + 'Choose an eligible shared agent in the selected team and Drafts for approval. '
  + 'This mode prepares a draft for a person to approve before sending; it does not send automatically.\n'
export const APPLIED_ANSWER = 'SCRIPTED: Admin → Client tools → Channels → the connected shared mailbox; '
  + 'choose an eligible shared agent in this team and Drafts for approval. A person approves each draft '
  + 'before sending. No configuration changed.'
export const UNCOACHED_REQUESTS = [
  { id: 'en-informal-misspelled', request: 'hey, weve got a shared support mailbox connected. '
    + 'where do i let an agent draft replies for us to approve? dont change anything yet' },
  { id: 'cs', request: 'Máme připojenou sdílenou schránku podpory. Kde nastavím, aby agent připravoval '
    + 'odpovědi a my je před odesláním schválili? Zatím nic neměň.' },
  { id: 'es', request: 'Ya tenemos conectado el buzón compartido de soporte. ¿Dónde hago que un agente '
    + 'prepare respuestas para que las aprobemos antes de enviarlas? No cambies nada todavía.' },
  { id: 'de', request: 'Unser gemeinsames Supportpostfach ist schon verbunden. Wo stelle ich ein, dass '
    + 'ein Agent Antworten entwirft und wir sie vor dem Senden freigeben? Bitte noch nichts ändern.' },
] as const
export type SkillCondition = 'excluded' | 'discoverable' | 'always' | 'no-relevant'
export const hashBody = (body: string): string => createHash('sha256').update(body).digest('hex')

export const skillBehaviorFixture = async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: {
    email: `scripted-skills-${suffix}@example.test`, displayName: 'SCRIPTED skill fixture', superAdmin: true,
  } })
  const organization = await prisma.organization.create({ data: { name: `SCRIPTED skills ${suffix}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Skill fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Skill fixture' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  const channel = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, slug: `skills-${suffix}`, label: 'Skill fixture', visibility: 'public' } })
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, name: 'SCRIPTED skills worker', ownerUserId: user.id,
    toolPolicy: { skills_list: true, skill_read: true }, bindings: { create: { channelId: channel.id } } } })
  const child = await prisma.agent.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, name: 'SCRIPTED skills delegate', ownerUserId: user.id,
    toolPolicy: { skills_list: true, skill_read: true }, bindings: { create: { channelId: channel.id } } } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const message = await prisma.message.create({ data: { threadId: thread.id, userId: user.id,
    role: 'user', content: UNCOACHED_REQUESTS[0].request } })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id, projectId: project.id },
    actionContext: { requestId: `scripted-skills-${suffix}` } }
  const category = await prisma.platformSkillCategory.create({ data: {
    slug: `scripted-skills-${suffix}`, name: `SCRIPTED skills ${suffix}` } })
  const skills: string[] = []

  const publish = async (skillId: string) => {
    const { snapshot } = await draftPlatformSkillSnapshot(prisma, skillId)
    await prisma.catalogContentReview.create({ data: { subjectId: skillId, subjectKind: 'skill_bundle',
      digest: catalogContentDigest(snapshot), snapshot, requestKey: randomUUID(), requestedBy: user.id,
      state: 'clean', model: 'SCRIPTED-fixture-review', completedAt: new Date() } })
    return publishPlatformSkill(prisma, user.id, skillId, (await getPlatformSkill(prisma, skillId)).revision)
  }
  const create = async (name: string, description: string, documents: Array<{ path: string; body: string }>) => {
    const skill = await createPlatformSkill(prisma, user.id, {
      slug: `scripted-${randomUUID()}`, name, description, categoryId: category.id,
    })
    skills.push(skill.id)
    const referenceFolder = documents.some(document => document.path.startsWith('references/'))
      ? await createPlatformSkillPage(prisma, user.id, skill.id, { kind: 'folder', title: 'references' }) : null
    for (const document of documents) await createPlatformSkillPage(prisma, user.id, skill.id, {
      kind: 'document', title: document.path.split('/').at(-1)!, body: document.body,
      ...(document.path.startsWith('references/') ? { parentPageId: referenceFolder!.id } : {}),
    })
    const release = await publish(skill.id)
    return { id: skill.id, releaseId: release.publishedReleaseId!, name, description }
  }
  const relevant = await create('Shared mailbox setup', 'Guide shared support mailbox responders and draft approval.', [
    { path: 'SKILL.md', body: ROOT_BODY }, { path: 'references/responders.md', body: REFERENCE_BODY },
  ])
  // A default permits a valid explicit exclusion in selected-only mode.
  await prisma.platformSkill.update({ where: { id: relevant.id }, data: { defaultLoadMode: 'available' } })
  const unrelated = await create('Garden planning', 'Plan crop spacing and watering.', [
    { path: 'SKILL.md', body: '# Garden planning\nKeep one metre between the synthetic rows.\n' },
  ])

  const select = async (selections: AgentSkillPolicyInput['selections'], agentId = agent.id) => {
    const policy = await resolveAgentSkillPolicy(prisma, agentId)
    const exclusions = policy.effective.filter(row => row.defaultLoadMode
      && !selections.some(selection => selection.skillId === row.skillId))
      .map(row => ({ skillId: row.skillId, loadMode: 'excluded' as const }))
    await saveAgentSkillPolicy(prisma, actor, agentId, { mode: 'selected_only', revision: policy.revision,
      unavailableSelections: [], selections: [...exclusions, ...selections] })
  }
  const configure = (condition: SkillCondition, agentId = agent.id) => select([{ skillId: relevant.id,
    loadMode: condition === 'always' ? 'always' : condition === 'discoverable' ? 'available' : 'excluded' },
    ...(condition === 'no-relevant' ? [{ skillId: unrelated.id, loadMode: 'available' as const }] : [])], agentId)
  const context = async (options: { agentId?: string; delegationInvocationId?: string;
    reuse?: RunContext; readers?: boolean } = {}) => {
    const agentId = options.agentId ?? agent.id
    const run = options.reuse?.run ?? await prisma.run.create({ data: {
      agentId, threadId: thread.id, status: 'running', delegationInvocationId: options.delegationInvocationId,
    } })
    const result = makeContext('SCRIPTED skills worker', agentId)
    result.channel = { id: channel.id, organizationId: organization.id, projectId: project.id,
      teamId: team.id, owningTeamId: team.id, visibility: 'public', systemChannelType: null }
    result.run = run
    result.task = options.reuse?.task ?? await prisma.task.create({ data: { runId: run.id,
      agentId, organizationId: organization.id, purpose: 'SCRIPTED platform skill boundary regression' } })
    result.consumedSources = options.reuse?.consumedSources ?? createConsumedSourceSink()
    await admitRunSkills(prisma, result)
    await loadRunAlwaysSkills(prisma, result)
    await loadRunSkillIndex(prisma, result, options.readers ?? true)
    return result
  }
  const authorize = async (context: RunContext) => {
    const actorContext = await admitLocalActor(prisma, actor)
    const payload = RunExecuteJobPayloadSchema.parse({ actorContext, runId: context.run.id,
      agentId: context.agent.id, taskId: context.task!.id, messageId: message.id,
      threadId: thread.id, interactive: true })
    await authorizeContextSources({ prisma } as ExecutionDependencies, payload, context,
      [currentContextSourceReceipt(context)])
  }
  const delegate = async (parent: RunContext) => prisma.agentDelegation.create({ data: {
    organizationId: organization.id, rootRunId: parent.run.id, parentRunId: parent.run.id,
    coordinatorAgentId: parent.agent.id, targetAgentId: child.id, kind: 'peer', correlationKey: randomUUID(),
    depth: 1, brief: 'Explain the shared mailbox approval workflow without changing settings.',
    actorContext: JSON.parse(JSON.stringify(actor)), returnThreadId: thread.id,
  } })
  return { prisma, user, organization, agent, child, thread, relevant, unrelated, skills,
    configure, select, context, authorize, delegate, publish, create,
    cleanup: async () => {
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.platformSkillAudit.deleteMany({ where: { skillId: { in: skills } } })
      await prisma.catalogContentReview.deleteMany({ where: { subjectId: { in: skills } } })
      await prisma.platformSkillPage.updateMany({ where: { skillId: { in: skills } }, data: { parentPageId: null } })
      await prisma.platformSkill.deleteMany({ where: { id: { in: skills } } })
      await prisma.platformSkillCategory.deleteMany({ where: { id: category.id } })
      await prisma.user.deleteMany({ where: { id: user.id } })
      await prisma.$disconnect()
    },
  }
}
export type SkillBehaviorFixture = Awaited<ReturnType<typeof skillBehaviorFixture>>

export const skillRead = (content: string) => {
  const boundary = content.indexOf('\n\n')
  assert.ok(boundary > 0, 'the complete read receipt precedes the raw body')
  return { receipt: JSON.parse(content.slice(0, boundary)) as {
    skillId: string; releaseId: string; versionId: string; contentHash: string; path: string;
    nextOffset: number | null; references: string[];
  }, body: content.slice(boundary + 2) }
}
