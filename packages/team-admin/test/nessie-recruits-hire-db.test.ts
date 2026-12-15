import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import { readCanonicalAgentCore, readPortableAgentSkillPolicy } from '@nessie/knowledge'
import {
  BUILTIN_TOOL_DEFINITIONS, createUoaHumanAdmission, prepareActorHumanAuthority, writeScopedSetting,
} from '@nessie/runtime'
import { AGENT_AVATAR_STYLE_SETTING_KEY, type NessieRecruitSetupItem } from '@nessie/schemas'

import {
  deleteAgent,
  hireNessieRecruit,
  listCommsEndpointAgents,
  listNessieRecruits,
  NessieRecruitError,
  readNessieRecruitSetup,
  type NessieRecruitDeps,
} from '../src/index.js'
import {
  SALES_DIRECTOR_INSTRUCTIONS,
  SALES_DIRECTOR_NAME,
  SALES_DIRECTOR_PAGE_SKILL_SLUGS,
  SALES_DIRECTOR_PERSONALITY,
  SALES_DIRECTOR_ROLE,
} from '../src/recruits/sales-director-instructions.js'
import { agentStoreTestDeps, dbTest, withPublisher, type PublisherSeed } from './agent-store-db-fixture.js'

/**
 * Hiring the Sales Director (docs/standards/nessie-recruits.md): an ordinary
 * shared agent of the hirer's selected team, marked with its recruit key, its
 * instructions as written, its skill read at the start of every task, no
 * explicit-grant tool, one per team however often Hire is pressed, and only
 * while its skill is published. The setup list reads each step live.
 */

const KEY = 'sales-director'
const WORK_RECRUITS = [KEY, 'advertising-agent']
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

/**
 * The Sales Director's platform skills in the state a test needs: the index
 * (`sales-director`) and the ten skills holding its pages. Only this file uses
 * the slugs; a row it finds is put back as it was, a row it makes is removed
 * with the category made for it.
 */
const withSalesSkill = async (
  prisma: PrismaClient,
  published: boolean,
  run: () => Promise<void>,
  /** Leave this one page skill unpublished while the rest follow `published`. */
  withoutPages?: string,
) => {
  const categoryId = randomUUID()
  await prisma.platformSkillCategory.create({ data: { id: categoryId, name: `Recruits ${categoryId}`,
    slug: `recruits-${categoryId}` } })
  const undo: Array<() => Promise<void>> = []
  try {
    for (const slug of [KEY, ...SALES_DIRECTOR_PAGE_SKILL_SLUGS]) {
      const existing = await prisma.platformSkill.findUnique({ where: { slug } })
      const skill = existing ?? await prisma.platformSkill.create({ data: {
        categoryId, description: 'Sales method', name: slug, slug,
      } })
      const release = published && slug !== withoutPages ? await prisma.platformSkillRelease.create({ data: {
        category: 'sales', description: 'Sales method', documents: [], name: slug, skillId: skill.id,
      } }) : null
      await prisma.platformSkill.update({ data: { publishedReleaseId: release?.id ?? null }, where: { id: skill.id } })
      undo.push(async () => {
        if (existing) {
          await prisma.platformSkill.update({ data: { publishedReleaseId: existing.publishedReleaseId },
            where: { id: skill.id } })
          if (release) await prisma.platformSkillRelease.delete({ where: { id: release.id } })
        } else {
          await prisma.agentSkillSelection.deleteMany({ where: { skillId: skill.id } })
          await prisma.platformSkill.delete({ where: { id: skill.id } })
        }
      })
    }
    await run()
  } finally {
    for (const step of undo.reverse()) await step()
    await prisma.platformSkillCategory.delete({ where: { id: categoryId } })
  }
}

const withRecruitDeps = async (
  prisma: PrismaClient,
  state: { research?: { available: boolean; done: boolean }; records?: { canConnect: boolean; connected: boolean } },
  run: (deps: NessieRecruitDeps) => Promise<void>,
) => {
  const { cleanup, deps } = agentStoreTestDeps(prisma)
  try {
    await run({
      clientRecords: async () => state.records ?? { canConnect: false, connected: false },
      files: deps.files,
      knowledge: deps.knowledge,
      models: { config: { apiKey: '', baseUrl: '', modelName: 'deepseek-v4-flash', provider: 'deepseek' } },
      research: async () => state.research ?? { available: false, done: false },
    })
  } finally {
    await cleanup()
  }
}

const item = <K extends NessieRecruitSetupItem['kind']>(items: readonly NessieRecruitSetupItem[], kind: K) =>
  items.find((entry): entry is Extract<NessieRecruitSetupItem, { kind: K }> => entry.kind === kind)

dbTest('a hire in a house style copies the recruit\'s stock portrait and draws nothing', async () => {
  await withPublisher('recruit-stock', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      let renders = 0
      deps.avatarGeneration = {
        config: { apiKey: 'lk_portrait_fixture', baseUrl: 'https://ledger.unlikeotherai.com/v1/openai' },
        imageRequest: async () => { renders++; return new Response('unused', { status: 500 }) },
        ledgerIdentity: null,
        writePrompt: async () => { renders++; return { text: 'unused' } },
      }
      await writeScopedSetting(prisma, {
        key: AGENT_AVATAR_STYLE_SETTING_KEY, locked: false, organizationId: seed.organization.id,
        scope: 'team', teamId: seed.teamA.id, updatedByUserId: seed.owner.id, value: { preset: 'woodland-guides' },
      })
      const hired = await hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), KEY)
      const agent = await prisma.agent.findUniqueOrThrow({ where: { id: hired.agentId } })
      assert.ok(agent.avatarAttachmentId)
      assert.equal(agent.avatarOrigin, 'stock')
      assert.deepEqual(agent.avatarStyle, { preset: 'woodland-guides' })
      assert.equal(agent.avatarBackgroundColor, '#D9F0D3')
      const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: agent.avatarAttachmentId } })
      assert.equal(stored.organizationId, seed.organization.id)
      assert.equal(stored.mime, 'image/webp')
      assert.equal(renders, 0, 'a stock portrait costs the team nothing')
    }))
  })
})

for (const succeeds of [true, false]) {
  dbTest(`a fresh hire in the Custom style requests a team-billed portrait; provider success=${succeeds}`, async () => {
    await withPublisher('recruit-portrait', async (prisma, seed) => {
      await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
        await writeScopedSetting(prisma, {
          key: AGENT_AVATAR_STYLE_SETTING_KEY, locked: false, organizationId: seed.organization.id,
          scope: 'team', teamId: seed.teamA.id, updatedByUserId: seed.owner.id,
          value: { custom: 'tiny felt puppets', preset: 'custom' },
        })
        let renders = 0
        const failures: unknown[] = []
        deps.avatarGeneration = {
          config: { apiKey: 'lk_portrait_fixture', baseUrl: 'https://ledger.unlikeotherai.com/v1/openai' },
          imageRequest: async (url, init) => {
            renders++
            assert.equal(url.pathname, '/v1/openai/images/generations')
            assert.match(JSON.parse(String(init.body)).prompt, /cute/)
            return succeeds ? new Response(JSON.stringify({ data: [{
              b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
            }] })) : new Response('provider unavailable', { status: 503 })
          },
          ledgerIdentity: { requestHeaders: async (usage) => {
            assert.equal(usage.organizationId, seed.organization.id)
            assert.equal(usage.teamId, seed.teamA.id)
            assert.equal(usage.userId, seed.owner.id)
            return {}
          } },
          onFailure: (error) => failures.push(error),
          writePrompt: async (messages) => {
            const context = JSON.parse(String(messages[1]?.content))
            assert.equal(context.agentPurpose, SALES_DIRECTOR_INSTRUCTIONS.slice(0, 6_000))
            return { text: 'A cute Sales Director portrait.' }
          },
        }
        const actor = seed.actor(seed.owner.id, 'member', seed.teamA.id)
        const hired = await hireNessieRecruit(prisma, deps, actor, KEY)
        const agent = await prisma.agent.findUniqueOrThrow({ where: { id: hired.agentId } })
        assert.equal(Boolean(agent.avatarAttachmentId), succeeds)
        assert.equal(agent.avatarOrigin, succeeds ? 'generated' : null)
        assert.equal(failures.length, succeeds ? 0 : 1)
        assert.equal((await hireNessieRecruit(prisma, deps, actor, KEY)).created, false)
        assert.equal(renders, 1, 'reopening a hired agent never incurs another image charge')
      }))
    })
  })
}

dbTest('a hire makes an ordinary marked team agent from the definition, and a second hire opens it', async () => {
  await withPublisher('recruit-hire', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const hired = await hireNessieRecruit(prisma, deps, asOwner, KEY)
      assert.equal(hired.created, true)
      assert.equal(hired.name, SALES_DIRECTOR_NAME)

      const agent = await prisma.agent.findUniqueOrThrow({ where: { id: hired.agentId } })
      assert.equal(agent.recruitKey, KEY, 'the hire marks the agent')
      assert.equal(agent.teamId, seed.teamA.id, 'the selected team, from the session')
      assert.equal(agent.organizationId, seed.organization.id)
      assert.equal(agent.ownerUserId, seed.owner.id, 'the hirer owns it')
      assert.equal(agent.visibility, 'team')
      assert.equal(agent.agentKind, 'shared')
      assert.equal(agent.systemManaged, false)
      assert.equal(agent.systemSlug, null, 'not a global agent')
      assert.equal(agent.modelTier, 'medium', 'the default model tier')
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

      // Renamed and with its skill switched off, it is still the team's Sales Director: the key decides.
      await prisma.agent.update({ data: { name: 'Our closer' }, where: { id: agent.id } })
      await prisma.agentSkillSelection.deleteMany({ where: { agentId: agent.id } })
      // Another person who can see the team's agents: an agent in no room yet is visible to its owner and admins.
      const again = await hireNessieRecruit(prisma, deps, seed.actor(seed.admin.id, 'admin', seed.teamA.id), KEY)
      assert.equal(again.created, false)
      assert.equal(again.agentId, hired.agentId, 'the second hire opens the first')
      assert.equal(await prisma.agent.count({ where: { deletedAt: null, recruitKey: KEY, teamId: seed.teamA.id } }), 1)

      const listed = await listNessieRecruits(prisma, asOwner)
      assert.deepEqual(listed.recruits, WORK_RECRUITS.map(key => ({
        access: [],
        agentCount: 1, listing: null,
        available: true, canHire: true, hiredAgentId: key === KEY ? hired.agentId : null,
        key, minimumAge: null, offeredTo: 'adults',
        // The team chose no style, so the shelf shows the default style's stock.
        portrait: {
          backgroundColor: '#D5E8FA',
          url: `/api/v1/agents/recruits/${key}/portrait?style=friendly-professionals`,
        },
        skillReview: null,
      })))
      assert.equal((await listNessieRecruits(prisma, seed.actor(seed.owner.id, 'member', seed.teamB.id)))
        .recruits[0]?.hiredAgentId, null, 'another team has none')
    }))
  }, removeJobs)
})

dbTest('hiring is refused while the sales method is not published, and nothing is made', async () => {
  await withPublisher('recruit-unpublished', async (prisma, seed) => {
    await prisma.user.update({ data: { superAdmin: true }, where: { id: seed.admin.id } })
    await withSalesSkill(prisma, false, () => withRecruitDeps(prisma, {}, async (deps) => {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      await assert.rejects(hireNessieRecruit(prisma, deps, asOwner, KEY), refused('RECRUIT_UNAVAILABLE'))
      assert.equal(await prisma.agent.count({ where: { recruitKey: KEY, organizationId: seed.organization.id } }), 0)
      const listed = (await listNessieRecruits(prisma, asOwner)).recruits[0]
      assert.equal(listed?.available, false)
      assert.equal(listed?.skillReview, null, 'only a platform superuser is pointed at the skill')
      const skill = await prisma.platformSkill.findUniqueOrThrow({ where: { slug: KEY } })
      const forSuperuser = (await listNessieRecruits(prisma, seed.actor(seed.admin.id, 'admin', seed.teamA.id)))
        .recruits[0]
      assert.deepEqual(forSuperuser?.skillReview, { skillId: skill.id })
    }))
  }, removeJobs)
})

dbTest('hiring waits for every skill that holds the index\'s pages, and names the one that is missing', async () => {
  await withPublisher('recruit-pages-unpublished', async (prisma, seed) => {
    await prisma.user.update({ data: { superAdmin: true }, where: { id: seed.admin.id } })
    const missing = SALES_DIRECTOR_PAGE_SKILL_SLUGS[3]
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      await assert.rejects(hireNessieRecruit(prisma, deps, asOwner, KEY), refused('RECRUIT_UNAVAILABLE'))
      assert.equal(await prisma.agent.count({ where: { recruitKey: KEY, organizationId: seed.organization.id } }), 0)
      assert.equal((await listNessieRecruits(prisma, asOwner)).recruits[0]?.available, false)
      const pages = await prisma.platformSkill.findUniqueOrThrow({ where: { slug: missing } })
      const forSuperuser = (await listNessieRecruits(prisma, seed.actor(seed.admin.id, 'admin', seed.teamA.id)))
        .recruits[0]
      assert.deepEqual(forSuperuser?.skillReview, { skillId: pages.id }, 'the superuser is pointed at the missing one')
    }), missing)
  }, removeJobs)
})

dbTest('a hire that stopped after the agent was made finishes its documents on the next press', async () => {
  await withPublisher('recruit-retry', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      // What a crash between the agent's commit and its documents leaves behind.
      const stranded = await prisma.agent.create({ data: {
        name: SALES_DIRECTOR_NAME, organizationId: seed.organization.id, ownerUserId: seed.owner.id,
        recruitKey: KEY, role: SALES_DIRECTOR_ROLE, speakingStyle: SALES_DIRECTOR_PERSONALITY,
        systemPrompt: SALES_DIRECTOR_INSTRUCTIONS, teamId: seed.teamA.id, visibility: 'team',
      } })
      assert.equal(await readCanonicalAgentCore(prisma, deps.files, {
        agentId: stranded.id, organizationId: seed.organization.id,
      }), null, 'no documents yet')
      await assert.rejects(hireNessieRecruit(prisma, deps,
        seed.actor(seed.colleague.id, 'member', seed.teamA.id), KEY), refused('RECRUIT_HIRE_REFUSED'))
      assert.equal(await readCanonicalAgentCore(prisma, deps.files, {
        agentId: stranded.id, organizationId: seed.organization.id,
      }), null, 'an inaccessible agent must not be provisioned by a refused hire')
      const retried = await hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), KEY)
      assert.equal(retried.agentId, stranded.id)
      assert.equal(retried.created, false)
      const core = await readCanonicalAgentCore(prisma, deps.files, {
        agentId: stranded.id, organizationId: seed.organization.id,
      })
      assert.equal(core?.systemPrompt, SALES_DIRECTOR_INSTRUCTIONS)
      assert.equal(core?.speakingStyle, SALES_DIRECTOR_PERSONALITY)
    }))
  }, removeJobs)
})

dbTest('deleting the hired agent frees its key, and the next hire makes a new one', async () => {
  await withPublisher('recruit-delete', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const first = await hireNessieRecruit(prisma, deps, asOwner, KEY)
      // A delete consumes the person's admitted authority, as the route's admitted session carries it.
      const admitted = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma, { uoaConfigured: false }),
        asOwner)
      assert.ok(admitted.actorContext, 'the owner is an active member of the selected team')
      assert.equal((await deleteAgent(prisma, admitted.actorContext, first.agentId)).kind, 'deleted')
      const listed = await listNessieRecruits(prisma, asOwner)
      assert.deepEqual(listed.recruits.map(row => [row.key, row.hiredAgentId]), WORK_RECRUITS.map(key => [key, null]))
      const second = await hireNessieRecruit(prisma, deps, asOwner, KEY)
      assert.equal(second.created, true)
      assert.notEqual(second.agentId, first.agentId)
      const retired = await prisma.agent.findUniqueOrThrow({ where: { id: first.agentId } })
      assert.equal(retired.recruitKey, KEY, 'the retired row keeps its history; the live index ignores it')
    }))
  }, removeJobs)
})

dbTest('a recruit the reader cannot open exposes no agent link and cannot be hired again', async () => {
  await withPublisher('recruit-visibility', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      const owner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const colleague = seed.actor(seed.colleague.id, 'member', seed.teamA.id)
      const hired = await hireNessieRecruit(prisma, deps, owner, KEY)
      const unavailable = async () => {
        await assert.rejects(readNessieRecruitSetup(prisma, deps, colleague, hired.agentId),
          refused('AGENT_NOT_FOUND'))
        const row = (await listNessieRecruits(prisma, colleague)).recruits[0]!
        assert.equal(row.hiredAgentId, null, 'the store must not expose an inaccessible agent target')
        assert.equal(row.canHire, false, 'creating ordinary agents does not authorize opening this existing one')
        assert.equal(row.hireAccessRequired, true)
        await assert.rejects(hireNessieRecruit(prisma, deps, colleague, KEY), refused('RECRUIT_HIRE_REFUSED'))
      }
      await unavailable()
      await prisma.agentBinding.create({ data: { agentId: hired.agentId, channelId: seed.room.id } })
      assert.equal((await listNessieRecruits(prisma, colleague)).recruits[0]?.hiredAgentId, hired.agentId)
      assert.equal((await hireNessieRecruit(prisma, deps, colleague, KEY)).created, false)
      await prisma.agent.update({ data: { visibility: 'private' }, where: { id: hired.agentId } })
      await unavailable()
      assert.equal(await prisma.agent.count({ where: { recruitKey: KEY, teamId: seed.teamA.id } }), 1)
    }))
  }, removeJobs)
})

dbTest('another team gets its own agent and cannot read the first one', async () => {
  await withPublisher('recruit-teams', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      const inA = await hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), KEY)
      const asOwnerInB = seed.actor(seed.owner.id, 'member', seed.teamB.id)
      const inB = await hireNessieRecruit(prisma, deps, asOwnerInB, KEY)
      assert.equal(inB.created, true)
      assert.notEqual(inB.agentId, inA.agentId)
      assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: inB.agentId } })).teamId, seed.teamB.id)
      await assert.rejects(readNessieRecruitSetup(prisma, deps, asOwnerInB, inA.agentId), refused('AGENT_NOT_FOUND'))
      const stranger = seed.actor(seed.stranger.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id)
      await assert.rejects(readNessieRecruitSetup(prisma, deps, stranger, inA.agentId), refused('AGENT_NOT_FOUND'))
    }))
  }, removeJobs)
})

dbTest('a hire is refused without a team to create agents in, and for an unknown recruit', async () => {
  await withPublisher('recruit-refusals', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      const noTeam = seed.actor(seed.owner.id, 'member', NO_SELECTED_TEAM_ID)
      await assert.rejects(hireNessieRecruit(prisma, deps, noTeam, KEY), refused('RECRUIT_HIRE_REFUSED'))
      await assert.rejects(hireNessieRecruit(prisma, deps, noTeam, 'advertising-agent'), refused('RECRUIT_HIRE_REFUSED'))
      const listed = await listNessieRecruits(prisma, noTeam)
      assert.deepEqual(listed.recruits.map(row => [row.key, row.canHire, row.hiredAgentId]),
        WORK_RECRUITS.map(key => [key, false, null]))
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      await assert.rejects(hireNessieRecruit(prisma, deps, asOwner, 'head-of-everything'), refused('RECRUIT_NOT_FOUND'))
      assert.equal(await prisma.agent.count({
        where: { name: SALES_DIRECTOR_NAME, organizationId: seed.organization.id },
      }), 0)
    }))
  }, removeJobs)
})

dbTest('a team agent already using the name refuses the hire instead of being taken over', async () => {
  await withPublisher('recruit-name', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {}, async (deps) => {
      await prisma.agent.create({ data: {
        name: SALES_DIRECTOR_NAME, organizationId: seed.organization.id, ownerUserId: seed.owner.id,
        teamId: seed.teamA.id, visibility: 'team',
      } })
      await assert.rejects(hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), KEY),
        refused('RECRUIT_NAME_TAKEN'))
    }))
  }, removeJobs)
})

dbTest('the setup list reads each step from where it is decided, and who may do it', async () => {
  await withPublisher('recruit-setup', async (prisma, seed) => {
    await withSalesSkill(prisma, true, () => withRecruitDeps(prisma, {
      records: { canConnect: false, connected: false }, research: { available: true, done: true },
    }, async (deps) => {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const hired = await hireNessieRecruit(prisma, deps, asOwner, KEY)
      assert.equal(hired.setup.recruitKey, KEY)
      assert.deepEqual(item(hired.setup.items, 'project_channel'),
        { canAct: false, channelId: null, done: false, kind: 'project_channel' }, 'a member asks an admin')
      assert.deepEqual(item(hired.setup.items, 'clients_role'),
        { canAct: false, done: false, endpointId: null, kind: 'clients_role', needsRenewal: false })
      assert.deepEqual(item(hired.setup.items, 'research'), { available: true, canAct: false, done: true,
        kind: 'research' }, 'research is the research service\'s own answer')
      assert.deepEqual(item(hired.setup.items, 'client_records_connected'),
        { canAct: false, done: false, kind: 'client_records_connected' })
      assert.equal(item(hired.setup.items, 'skill_published'), undefined, 'a published skill needs nothing')

      await prisma.agent.update({ data: { toolPolicy: { clients_crm_read: true } }, where: { id: hired.agentId } })
      const unconnected = await readNessieRecruitSetup(prisma, deps, asOwner, hired.agentId)
      assert.equal(item(unconnected.items, 'client_records')?.done, false,
        'a grant without the team\'s client records connected is not done')
      const connectedDeps = { ...deps, clientRecords: async () => ({ canConnect: true, connected: true }) }
      const asAdmin = seed.actor(seed.admin.id, 'admin', seed.teamA.id)
      const connected = await readNessieRecruitSetup(prisma, connectedDeps, asAdmin, hired.agentId)
      assert.deepEqual(item(connected.items, 'client_records'), { canAct: true, done: true, kind: 'client_records' })
      assert.equal(item(connected.items, 'project_channel')?.canAct, true, 'an admin places agents in rooms')

      await prisma.agentBinding.create({ data: { agentId: hired.agentId, channelId: seed.room.id } })
      const endpoint = await prisma.commsEndpoint.create({ data: {
        address: 'sales@example.test', externalAccountId: `sales-${randomUUID()}@example.test`, label: 'Sales',
        organizationId: seed.organization.id, provider: 'email', status: 'active', teamId: seed.teamA.id,
      } })
      await prisma.commsEndpointAgentAccess.create({ data: {
        agentId: hired.agentId, endpointId: endpoint.id, grantedByUserId: seed.owner.id,
        mode: 'on_request', organizationId: seed.organization.id,
      } })

      const after = await readNessieRecruitSetup(prisma, deps, asOwner, hired.agentId)
      assert.deepEqual(item(after.items, 'project_channel'),
        { canAct: false, channelId: seed.room.id, done: true, kind: 'project_channel' })
      // The role is judged exactly as the channel's own page judges it.
      const onChannel = await listCommsEndpointAgents(prisma, {
        endpointId: endpoint.id, organizationId: seed.organization.id,
      })
      const authorized = onChannel.agents.find((row) => row.agentId === hired.agentId)?.authorized
      assert.deepEqual(item(after.items, 'clients_role'), {
        canAct: false, done: authorized === true, endpointId: endpoint.id, kind: 'clients_role',
        needsRenewal: authorized !== true,
      })

      await prisma.commsEndpoint.update({ data: { status: 'disconnected' }, where: { id: endpoint.id } })
      const disconnected = await readNessieRecruitSetup(prisma, deps, asOwner, hired.agentId)
      assert.deepEqual(item(disconnected.items, 'clients_role'),
        { canAct: false, done: false, endpointId: null, kind: 'clients_role', needsRenewal: false },
        'a disconnected channel is no role')

      const ordinary = await prisma.agent.create({ data: {
        name: `Ordinary ${randomUUID()}`, organizationId: seed.organization.id, ownerUserId: seed.owner.id,
        teamId: seed.teamA.id, visibility: 'team',
      } })
      assert.deepEqual(await readNessieRecruitSetup(prisma, deps, asOwner, ordinary.id),
        { items: [], recruitKey: null }, 'an agent that is not a hired recruit has no list')
    }))
  }, removeJobs)
})
