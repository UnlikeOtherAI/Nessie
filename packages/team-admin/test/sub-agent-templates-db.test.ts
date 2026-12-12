import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'
import { readCanonicalAgentCore } from '@nessie/knowledge'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { MODEL_LEVEL_ACCESS_SETTING_KEY } from '@nessie/schemas'

import {
  addCustomSubAgent,
  addSubAgentTemplate,
  AgentSpecialistError,
  assertAgentSpecialistInvocation,
  listSubAgentTemplates,
  upsertAgentSpecialist,
  type SubAgentTemplateDeps,
} from '../src/index.js'
import {
  RESEARCHER_INSTRUCTIONS, RESEARCHER_NAME, RESEARCHER_PERSONALITY, RESEARCHER_PURPOSE, RESEARCHER_ROLE,
} from '../src/sub-agent-templates/researcher.js'
import { agentStoreTestDeps, dbTest, withPublisher, type PublisherSeed } from './agent-store-db-fixture.js'

/**
 * Adding a ready-made sub-agent (docs/standards/specialist-teams.md →
 * "Ready-made sub-agents"): an ordinary agent made as written, connected by an
 * ordinary relationship its coordinator can use at once, one per coordinator
 * however often it is added, and only by somebody who may edit that agent.
 */

const KEY = 'researcher'
const EXPLICIT = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.requiresExplicitGrant).map((tool) => tool.id)

const refused = (code: string) => (error: unknown) => error instanceof AgentSpecialistError && error.code === code

/** Jobs the instruction documents queued for this organisation; the tenant itself goes with the seed. */
const removeJobs = async (prisma: PrismaClient, seed: PublisherSeed): Promise<void> => {
  await prisma.queueJob.deleteMany({
    where: { payload: { equals: seed.organization.id, path: ['organizationId'] } },
  })
}

const withDeps = async (prisma: PrismaClient, run: (deps: SubAgentTemplateDeps) => Promise<void>) => {
  const { cleanup, deps } = agentStoreTestDeps(prisma)
  try {
    await run({
      files: deps.files,
      knowledge: deps.knowledge,
      // No Ledger key, so nothing is fetched; the deployment default is offered as the Medium level.
      models: { config: { apiKey: '', baseUrl: '', modelName: 'deepseek-v4-flash', provider: 'deepseek' } },
    })
  } finally {
    await cleanup()
  }
}

dbTest('adding the researcher makes an ordinary agent as written and connects it for use', async () => {
  await withPublisher('sub-agent-add', (prisma, seed) => withDeps(prisma, async (deps) => {
    const owner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
    const coordinatorId = seed.agents.steward.id

    const offered = await listSubAgentTemplates(prisma, owner, coordinatorId)
    assert.deepEqual(offered, { canAdd: true, templates: [{
      // The definition that ships: one agent, described by the app's own translated words.
      addedAgentId: null, agentCount: 1, appCopy: true, key: KEY, name: 'Researcher',
      summary: offered.templates[0]?.summary,
    }] })
    assert.match(offered.templates[0]?.summary ?? '', /Looks things up on the web/u)

    const added = await addSubAgentTemplate(prisma, deps, owner, coordinatorId, KEY)
    assert.equal(added.created, true)
    assert.equal(added.name, RESEARCHER_NAME)
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: added.agentId } })
    assert.equal(agent.subAgentTemplate, KEY)
    assert.equal(agent.role, RESEARCHER_ROLE)
    assert.equal(agent.ownerUserId, seed.owner.id, 'the person who added it owns it')
    assert.equal(agent.teamId, seed.teamA.id)
    assert.equal(agent.visibility, 'team', 'it is as visible as the agent it works for')
    assert.equal(agent.agentKind, 'shared')
    assert.equal(agent.systemManaged, false)
    assert.equal(agent.parentAgentId, null, 'a saved sub-agent is not a temporary helper')
    assert.equal(agent.provider, null, 'it runs on the organisation’s models by level')
    assert.equal(agent.modelTier, 'medium', 'the lowest level this place offers')

    const policy = agent.toolPolicy as Record<string, boolean>
    assert.equal(policy['web_search'], undefined)
    assert.equal(policy['web_fetch'], undefined)
    assert.equal(policy['agent_specialist_delegate'], false)
    for (const id of EXPLICIT) assert.notEqual(policy[id], true, `${id} is not granted by adding it`)

    const core = await readCanonicalAgentCore(prisma, deps.files, {
      agentId: agent.id, organizationId: seed.organization.id,
    })
    assert.equal(core?.systemPrompt, RESEARCHER_INSTRUCTIONS)
    assert.equal(core?.speakingStyle, RESEARCHER_PERSONALITY)

    const relationship = await prisma.agentSpecialist.findFirstOrThrow({
      where: { coordinatorAgentId: coordinatorId, specialistAgentId: agent.id },
    })
    assert.equal(relationship.enabled, true)
    assert.equal(relationship.purpose, RESEARCHER_PURPOSE)
    const node = added.graph.nodes.find((entry) => entry.agentId === agent.id)
    assert.equal(node?.modelTier, 'medium', 'the chart names its level, not a model')
    // The coordinator can hand it work straight away.
    await assertAgentSpecialistInvocation(prisma, {
      actorContext: owner, coordinatorAgentId: coordinatorId, specialistAgentId: agent.id,
    })
    assert.equal(await prisma.auditLog.count({
      where: { action: 'agent.created', organizationId: seed.organization.id, resourceId: agent.id },
    }), 1)

    // Once per coordinator: a second add, or a tool call sent twice, finds the first.
    const again = await addSubAgentTemplate(prisma, deps, owner, coordinatorId, KEY)
    assert.deepEqual({ agentId: again.agentId, created: again.created }, { agentId: agent.id, created: false })
    assert.equal(await prisma.agent.count({ where: { organizationId: seed.organization.id, subAgentTemplate: KEY } }), 1)
    assert.deepEqual((await listSubAgentTemplates(prisma, owner, coordinatorId)).templates
      .map((template) => [template.key, template.addedAgentId]), [[KEY, agent.id]])

    // A switched-off relationship is switched back on, with a purpose when one is given.
    await upsertAgentSpecialist(prisma, owner, coordinatorId, agent.id, { enabled: false, purpose: 'Paused.' })
    const resumed = await addSubAgentTemplate(prisma, deps, owner, coordinatorId, KEY, { purpose: 'Check prices.' })
    assert.equal(resumed.created, false)
    const edge = resumed.graph.edges.find((entry) => entry.specialistAgentId === agent.id)
    assert.deepEqual({ enabled: edge?.enabled, purpose: edge?.purpose }, { enabled: true, purpose: 'Check prices.' })
  }), removeJobs)
})

dbTest('each coordinator gets its own researcher, named beside it when the plain name is taken', async () => {
  await withPublisher('sub-agent-names', (prisma, seed) => withDeps(prisma, async (deps) => {
    const owner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
    const first = await addSubAgentTemplate(prisma, deps, owner, seed.agents.steward.id, KEY)
    assert.equal(first.name, RESEARCHER_NAME)

    // A private agent's sub-agent is private to the same person, with its own home.
    const second = await addSubAgentTemplate(prisma, deps, owner, seed.agents.private.id, KEY)
    assert.equal(second.created, true)
    assert.notEqual(second.agentId, first.agentId)
    assert.equal(second.name, `${RESEARCHER_NAME} (${seed.agents.private.name})`)
    const privateOne = await prisma.agent.findUniqueOrThrow({ where: { id: second.agentId } })
    assert.equal(privateOne.visibility, 'private')
    assert.equal(privateOne.ownerUserId, seed.owner.id)
    await assertAgentSpecialistInvocation(prisma, {
      actorContext: owner, coordinatorAgentId: seed.agents.private.id, specialistAgentId: second.agentId,
    })
  }), removeJobs)
})

dbTest('a sub-agent made for a job no template covers is an ordinary agent, once per name', async () => {
  await withPublisher('sub-agent-custom', (prisma, seed) => withDeps(prisma, async (deps) => {
    const owner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
    const coordinatorId = seed.agents.steward.id
    const definition = {
      instructions: 'Read each contract and list every clause with a deadline.', name: 'Contract reader',
      purpose: 'Hand it a contract; it returns the deadlines.', role: 'reads contracts',
    }
    const added = await addCustomSubAgent(prisma, deps, owner, coordinatorId, definition)
    assert.deepEqual({ created: added.created, name: added.name }, { created: true, name: 'Contract reader' })
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: added.agentId } })
    assert.deepEqual({
      owner: agent.ownerUserId, policy: agent.toolPolicy, role: agent.role, template: agent.subAgentTemplate,
      tier: agent.modelTier, visibility: agent.visibility,
    }, {
      owner: seed.owner.id, policy: null, role: 'reads contracts', template: null, tier: 'medium', visibility: 'team',
    }, 'the ordinary tools, no template marker, the lowest level, as visible as its coordinator')
    const core = await readCanonicalAgentCore(prisma, deps.files, {
      agentId: agent.id, organizationId: seed.organization.id,
    })
    assert.equal(core?.systemPrompt, definition.instructions)
    await assertAgentSpecialistInvocation(prisma, {
      actorContext: owner, coordinatorAgentId: coordinatorId, specialistAgentId: agent.id,
    })

    // The same request again changes what it does and makes no second agent.
    const again = await addCustomSubAgent(prisma, deps, owner, coordinatorId,
      { ...definition, name: 'contract READER', purpose: 'Deadlines and penalties.' })
    assert.deepEqual({ agentId: again.agentId, created: again.created }, { agentId: agent.id, created: false })
    assert.equal(again.graph.edges.find((edge) => edge.specialistAgentId === agent.id)?.purpose,
      'Deadlines and penalties.')
    // A name another agent holds is not taken over.
    await assert.rejects(addCustomSubAgent(prisma, deps, owner, coordinatorId, { ...definition, name: 'Private' }),
      refused('SUB_AGENT_NAME_TAKEN'))
    await assert.rejects(addCustomSubAgent(prisma, deps, seed.actor(seed.colleague.id, 'member', seed.teamA.id),
      coordinatorId, { ...definition, name: 'Another' }), refused('SPECIALIST_EDIT_DENIED'))
  }), removeJobs)
})

dbTest('only somebody who may edit the agent adds one; a level for admins is not taken for a member', async () => {
  await withPublisher('sub-agent-authority', (prisma, seed) => withDeps(prisma, async (deps) => {
    const owner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
    const colleague = seed.actor(seed.colleague.id, 'member', seed.teamA.id)
    const coordinatorId = seed.agents.steward.id

    // A colleague sees the agent in their room and may not change its team.
    assert.equal((await listSubAgentTemplates(prisma, colleague, coordinatorId)).canAdd, false)
    await assert.rejects(addSubAgentTemplate(prisma, deps, colleague, coordinatorId, KEY), refused('SPECIALIST_EDIT_DENIED'))
    await assert.rejects(addSubAgentTemplate(prisma, deps, owner, coordinatorId, 'nobody'),
      refused('SUB_AGENT_TEMPLATE_NOT_FOUND'))
    // Another team's session does not reach this team's agent.
    await assert.rejects(addSubAgentTemplate(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamB.id),
      coordinatorId, KEY), refused('AGENT_NOT_FOUND'))
    // A built-in agent and a temporary helper have no saved team.
    for (const id of [seed.agents.builtIn.id, seed.agents.helper.id]) {
      await assert.rejects(addSubAgentTemplate(prisma, deps, owner, id, KEY), refused('AGENT_NOT_FOUND'))
    }
    assert.equal(await prisma.agent.count({ where: { organizationId: seed.organization.id, subAgentTemplate: KEY } }), 0)

    // The one level this place offers is for admins: a member's sub-agent keeps the default level.
    await prisma.scopedSetting.create({ data: {
      key: MODEL_LEVEL_ACCESS_SETTING_KEY, organizationId: seed.organization.id, scope: 'organization',
      updatedByUserId: seed.admin.id, value: { medium: 'admins' },
    } })
    const added = await addSubAgentTemplate(prisma, deps, owner, coordinatorId, KEY)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: added.agentId } })).modelTier, 'medium')
  }), removeJobs)
})
