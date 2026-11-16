import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import { readCanonicalAgentCore, readPortableAgentSkillPolicy } from '@nessie/knowledge'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { NessieRecruitSetupItem } from '@nessie/schemas'

import {
  hireNessieRecruit,
  listNessieRecruits,
  NessieRecruitError,
  readNessieRecruitSetup,
  type NessieRecruitDeps,
} from '../src/index.js'
import {
  SALES_DIRECTOR_INSTRUCTIONS,
  SALES_DIRECTOR_NAME,
  SALES_DIRECTOR_PERSONALITY,
} from '../src/recruits/sales-director-instructions.js'
import { agentStoreTestDeps, dbTest, withPublisher, type PublisherSeed } from './agent-store-db-fixture.js'

/**
 * Hiring the Sales Director (docs/standards/nessie-recruits.md): an ordinary
 * shared agent of the hirer's selected team, its instructions as written, its
 * skill read at the start of every task, no explicit-grant tool, and one per
 * team however often Hire is pressed. The setup list reads each step live.
 */

const KEY = 'sales-director'
const EXPLICIT = new Set(BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.requiresExplicitGrant).map((tool) => tool.id))

const refused = (code: string) => (error: unknown) => error instanceof NessieRecruitError && error.code === code

/** Jobs the instruction documents queued for these organisations; the tenants themselves go with the seed. */
const removeJobs = async (prisma: PrismaClient, seed: PublisherSeed): Promise<void> => {
  await prisma.queueJob.deleteMany({
    where: {
      OR: [seed.organization.id, seed.otherOrganization.id].map((organizationId) => ({
        payload: { equals: organizationId, path: ['organizationId'] },
      })),
    },
  })
}

const withRecruitDeps = async (
  prisma: PrismaClient,
  research: { available: boolean; done: boolean },
  run: (deps: NessieRecruitDeps) => Promise<void>,
) => {
  const { cleanup, deps } = agentStoreTestDeps(prisma)
  try {
    await run({ files: deps.files, knowledge: deps.knowledge, research: async () => research })
  } finally {
    await cleanup()
  }
}

const item = <K extends NessieRecruitSetupItem['kind']>(items: readonly NessieRecruitSetupItem[], kind: K) =>
  items.find((entry): entry is Extract<NessieRecruitSetupItem, { kind: K }> => entry.kind === kind)

dbTest('a hire makes an ordinary team agent from the definition, and a second hire opens it', async () => {
  await withPublisher('recruit-hire', async (prisma, seed) => {
    await withRecruitDeps(prisma, { available: false, done: false }, async (deps) => {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const hired = await hireNessieRecruit(prisma, deps, asOwner, KEY)
      assert.equal(hired.created, true)
      assert.equal(hired.name, SALES_DIRECTOR_NAME)

      const agent = await prisma.agent.findUniqueOrThrow({ where: { id: hired.agentId } })
      assert.equal(agent.teamId, seed.teamA.id, 'the selected team, from the session')
      assert.equal(agent.organizationId, seed.organization.id)
      assert.equal(agent.ownerUserId, seed.owner.id, 'the hirer owns it')
      assert.equal(agent.visibility, 'team')
      assert.equal(agent.agentKind, 'shared')
      assert.equal(agent.systemManaged, false)
      assert.equal(agent.systemSlug, null, 'not a global agent')
      const policy = (agent.toolPolicy ?? {}) as Record<string, unknown>
      assert.deepEqual(Object.keys(policy).filter((key) => EXPLICIT.has(key)), [], 'no explicit-grant tool is set')

      const skills = await readPortableAgentSkillPolicy(prisma, agent.id)
      assert.equal(skills.mode, 'all_published')
      assert.deepEqual(skills.selections.filter((row) => row.slug === KEY), [{ loadMode: 'always', slug: KEY }])

      const core = await readCanonicalAgentCore(prisma, deps.files, {
        agentId: agent.id, organizationId: seed.organization.id,
      })
      assert.equal(core?.systemPrompt, SALES_DIRECTOR_INSTRUCTIONS, 'AGENTS.md is the instructions as written')
      assert.equal(core?.speakingStyle, SALES_DIRECTOR_PERSONALITY, 'personality.md is the personality as written')

      const again = await hireNessieRecruit(prisma, deps, seed.actor(seed.colleague.id, 'member', seed.teamA.id), KEY)
      assert.equal(again.created, false)
      assert.equal(again.agentId, hired.agentId, 'the second hire opens the first')
      assert.equal(await prisma.agent.count({
        where: { deletedAt: null, name: SALES_DIRECTOR_NAME, teamId: seed.teamA.id },
      }), 1)

      const listed = await listNessieRecruits(prisma, asOwner)
      assert.deepEqual(listed.recruits, [{ canHire: true, hiredAgentId: hired.agentId, key: KEY }])
      assert.equal((await listNessieRecruits(prisma, seed.actor(seed.owner.id, 'member', seed.teamB.id)))
        .recruits[0]?.hiredAgentId, null, 'another team has none')
    })
  }, removeJobs)
})

dbTest('another team gets its own agent and cannot read the first one', async () => {
  await withPublisher('recruit-teams', async (prisma, seed) => {
    await withRecruitDeps(prisma, { available: false, done: false }, async (deps) => {
      const inA = await hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), KEY)
      const asOwnerInB = seed.actor(seed.owner.id, 'member', seed.teamB.id)
      const inB = await hireNessieRecruit(prisma, deps, asOwnerInB, KEY)
      assert.equal(inB.created, true)
      assert.notEqual(inB.agentId, inA.agentId)
      assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: inB.agentId } })).teamId, seed.teamB.id)
      await assert.rejects(readNessieRecruitSetup(prisma, deps, asOwnerInB, inA.agentId), refused('AGENT_NOT_FOUND'))
      const stranger = seed.actor(seed.stranger.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id)
      await assert.rejects(readNessieRecruitSetup(prisma, deps, stranger, inA.agentId), refused('AGENT_NOT_FOUND'))
    })
  }, removeJobs)
})

dbTest('a hire is refused without a team to create agents in, and for an unknown recruit', async () => {
  await withPublisher('recruit-refusals', async (prisma, seed) => {
    await withRecruitDeps(prisma, { available: false, done: false }, async (deps) => {
      const noTeam = seed.actor(seed.owner.id, 'member', NO_SELECTED_TEAM_ID)
      await assert.rejects(hireNessieRecruit(prisma, deps, noTeam, KEY), refused('RECRUIT_HIRE_REFUSED'))
      assert.deepEqual((await listNessieRecruits(prisma, noTeam)).recruits,
        [{ canHire: false, hiredAgentId: null, key: KEY }])
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      await assert.rejects(hireNessieRecruit(prisma, deps, asOwner, 'head-of-everything'), refused('RECRUIT_NOT_FOUND'))
      assert.equal(await prisma.agent.count({
        where: { name: SALES_DIRECTOR_NAME, organizationId: seed.organization.id },
      }), 0)
    })
  }, removeJobs)
})

dbTest('a team agent already using the name refuses the hire instead of being taken over', async () => {
  await withPublisher('recruit-name', async (prisma, seed) => {
    await withRecruitDeps(prisma, { available: false, done: false }, async (deps) => {
      await prisma.agent.create({ data: {
        name: SALES_DIRECTOR_NAME, organizationId: seed.organization.id, ownerUserId: seed.owner.id,
        teamId: seed.teamA.id, visibility: 'team',
      } })
      await assert.rejects(hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), KEY),
        refused('RECRUIT_NAME_TAKEN'))
    })
  }, removeJobs)
})

dbTest('the setup list reads each step from where it is decided', async () => {
  await withPublisher('recruit-setup', async (prisma, seed) => {
    await prisma.user.update({ data: { superAdmin: true }, where: { id: seed.admin.id } })
    await withRecruitDeps(prisma, { available: true, done: true }, async (deps) => {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const hired = await hireNessieRecruit(prisma, deps, asOwner, KEY)
      assert.equal(hired.setup.recruitKey, KEY)
      assert.deepEqual(item(hired.setup.items, 'project_channel'),
        { channelId: null, done: false, kind: 'project_channel' })
      assert.deepEqual(item(hired.setup.items, 'clients_role'), { done: false, endpointId: null, kind: 'clients_role' })
      assert.deepEqual(item(hired.setup.items, 'research'), { available: true, done: true, kind: 'research' },
        'research is the research service\'s own answer')
      assert.deepEqual(item(hired.setup.items, 'client_records'), { done: false, kind: 'client_records' })
      assert.equal(item(hired.setup.items, 'skill_published'), undefined,
        'only a platform superuser sees the skill row')

      await prisma.agentBinding.create({ data: { agentId: hired.agentId, channelId: seed.room.id } })
      const endpoint = await prisma.commsEndpoint.create({ data: {
        address: 'sales@example.test', externalAccountId: `sales-${randomUUID()}@example.test`, label: 'Sales',
        organizationId: seed.organization.id, provider: 'email', status: 'active', teamId: seed.teamA.id,
      } })
      await prisma.commsEndpointAgentAccess.create({ data: {
        agentId: hired.agentId, endpointId: endpoint.id, grantedByUserId: seed.owner.id,
        mode: 'on_request', organizationId: seed.organization.id,
      } })
      await prisma.agent.update({ data: { toolPolicy: { clients_crm_read: true } }, where: { id: hired.agentId } })

      const after = await readNessieRecruitSetup(prisma, deps, asOwner, hired.agentId)
      assert.deepEqual(item(after.items, 'project_channel'),
        { channelId: seed.room.id, done: true, kind: 'project_channel' })
      assert.deepEqual(item(after.items, 'clients_role'), { done: true, endpointId: endpoint.id, kind: 'clients_role' })
      assert.deepEqual(item(after.items, 'client_records'), { done: true, kind: 'client_records' })

      await prisma.commsEndpoint.update({ data: { status: 'disconnected' }, where: { id: endpoint.id } })
      const disconnected = await readNessieRecruitSetup(prisma, deps, asOwner, hired.agentId)
      assert.equal(item(disconnected.items, 'clients_role')?.done, false, 'a disconnected channel is no role')

      const skill = await prisma.platformSkill.findUnique({ select: { id: true, publishedReleaseId: true },
        where: { slug: KEY } })
      const asSuperuser = seed.actor(seed.admin.id, 'admin', seed.teamA.id)
      const forSuperuser = await readNessieRecruitSetup(prisma, deps, asSuperuser, hired.agentId)
      const skillRow = item(forSuperuser.items, 'skill_published')
      if (skill?.publishedReleaseId) assert.equal(skillRow, undefined, 'a published skill needs nothing')
      else assert.deepEqual(skillRow, { done: false, kind: 'skill_published', skillId: skill?.id ?? null })

      const ordinary = await prisma.agent.create({ data: {
        name: `Ordinary ${randomUUID()}`, organizationId: seed.organization.id, ownerUserId: seed.owner.id,
        teamId: seed.teamA.id, visibility: 'team',
      } })
      assert.deepEqual(await readNessieRecruitSetup(prisma, deps, asOwner, ordinary.id),
        { items: [], recruitKey: null }, 'an agent that is not a hired recruit has no list')
    })
  }, removeJobs)
})
