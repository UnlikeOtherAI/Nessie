import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { readCanonicalAgentCore } from '@nessie/knowledge'
import { BUILTIN_TOOL_DEFINITIONS, writeScopedSetting } from '@nessie/runtime'
import { AGENT_AVATAR_STYLE_SETTING_KEY } from '@nessie/schemas'

import {
  hireNessieRecruit,
  listNessieRecruits,
  NESSIE_RECRUITS,
  NessieRecruitError,
  readNessieRecruitSetup,
  writeTeamInterface,
  type NessieRecruitDeps,
} from '../src/index.js'
import { BASIL_INSTRUCTIONS, BASIL_PERSONALITY } from '../src/recruits/family/basil-instructions.js'
import { agentStoreTestDeps, dbTest, withPublisher, type PublisherSeed } from './agent-store-db-fixture.js'

/**
 * The helpers a family adds (docs/standards/nessie-recruits.md → "Audience"):
 * a team is offered only its own interface's recruits, a hire of another
 * interface's is refused as unknown, a family helper is hired with its texts,
 * its one portrait (never drawn, in any style) and the tools of its job, and
 * its setup list is the access its job needs, which the hire never grants.
 */

const FAMILY_KEYS = ['digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip']
const EXPLICIT = new Set(BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.requiresExplicitGrant).map((tool) => tool.id))

const refused = (code: string) => (error: unknown) => error instanceof NessieRecruitError && error.code === code

/** Every recruit's skill published for the test; rows it finds are put back as they were. */
const withPublishedSkills = async (prisma: PrismaClient, run: () => Promise<void>) => {
  const categoryId = randomUUID()
  await prisma.platformSkillCategory.create({ data: { id: categoryId, name: `Family ${categoryId}`,
    slug: `family-${categoryId}` } })
  const undo: Array<() => Promise<void>> = []
  try {
    for (const slug of NESSIE_RECRUITS.flatMap((recruit) => [recruit.skillSlug, ...recruit.pageSkillSlugs])) {
      const existing = await prisma.platformSkill.findUnique({ where: { slug } })
      const skill = existing ?? await prisma.platformSkill.create({ data: {
        categoryId, description: 'Method', name: slug, slug,
      } })
      const release = await prisma.platformSkillRelease.create({ data: {
        category: 'family', description: 'Method', documents: [], name: slug, skillId: skill.id,
      } })
      await prisma.platformSkill.update({ data: { publishedReleaseId: release.id }, where: { id: skill.id } })
      undo.push(async () => {
        if (existing) {
          await prisma.platformSkill.update({ data: { publishedReleaseId: existing.publishedReleaseId },
            where: { id: skill.id } })
        } else {
          await prisma.agentSkillSelection.deleteMany({ where: { skillId: skill.id } })
          await prisma.platformSkill.update({ data: { publishedReleaseId: null }, where: { id: skill.id } })
        }
        await prisma.platformSkillRelease.delete({ where: { id: release.id } })
        if (!existing) await prisma.platformSkill.delete({ where: { id: skill.id } })
      })
    }
    await run()
  } finally {
    for (const step of undo.reverse()) await step()
    await prisma.platformSkillCategory.delete({ where: { id: categoryId } })
  }
}

/** Team A stays a work team; team B becomes a family. */
const withFamily = (label: string, run: (prisma: PrismaClient, seed: PublisherSeed, deps: NessieRecruitDeps) =>
  Promise<void>) => withPublisher(label, async (prisma, seed) => {
  await writeTeamInterface(prisma, { interface: 'family', teamId: seed.teamB.id, updatedByUserId: seed.owner.id })
  const { cleanup, deps } = agentStoreTestDeps(prisma)
  try {
    await withPublishedSkills(prisma, () => run(prisma, seed, {
      clientRecords: async () => ({ canConnect: false, connected: false }),
      files: deps.files,
      knowledge: deps.knowledge,
      models: { config: { apiKey: '', baseUrl: '', modelName: 'deepseek-v4-flash', provider: 'deepseek' } },
      research: async () => ({ available: false, done: false }),
    }))
  } finally {
    await prisma.queueJob.deleteMany({
      where: { payload: { equals: seed.organization.id, path: ['organizationId'] } },
    })
    await cleanup()
  }
})

dbTest('a work team is offered the work recruits and a family the family helpers, with who each is for', async () => {
  await withFamily('family-shelf', async (prisma, seed) => {
    const work = await listNessieRecruits(prisma, seed.actor(seed.owner.id, 'member', seed.teamA.id))
    assert.deepEqual(work.recruits.map((recruit) => recruit.key), ['sales-director'])
    assert.equal(work.recruits[0]?.offeredTo, 'adults')
    assert.equal(work.recruits[0]?.minimumAge, null)

    const family = await listNessieRecruits(prisma, seed.actor(seed.owner.id, 'member', seed.teamB.id))
    assert.deepEqual(family.recruits.map((recruit) => recruit.key), FAMILY_KEYS)
    const digit = family.recruits.find((recruit) => recruit.key === 'digit')
    assert.deepEqual([digit?.offeredTo, digit?.minimumAge, digit?.available], ['supervised', 8, true])
    const coach = family.recruits.find((recruit) => recruit.key === 'coach')
    assert.deepEqual([coach?.offeredTo, coach?.minimumAge], ['supervised', 10])
    const basil = family.recruits.find((recruit) => recruit.key === 'basil')
    assert.deepEqual([basil?.offeredTo, basil?.minimumAge], ['adults', null])
    // The shelf lists what each job needs before the hire, and what this reader's press would give.
    assert.deepEqual(basil?.access, [
      { access: 'lists', canGrant: true }, { access: 'calendar_read', canGrant: false },
      { access: 'browser', canGrant: false },
    ])
    assert.deepEqual(digit && 'access' in digit ? digit.access : null, [], 'a tutor only talks and reads photos')
    const asAdmin = await listNessieRecruits(prisma, seed.actor(seed.admin.id, 'admin', seed.teamB.id))
    assert.deepEqual(asAdmin.recruits.find((recruit) => recruit.key === 'tick')?.access, [
      { access: 'calendar_read', canGrant: true }, { access: 'calendar_write', canGrant: true },
      { access: 'lists', canGrant: true },
    ])
    assert.deepEqual(work.recruits[0]?.access, [], 'the Sales Director is offered as before')
  })
})

dbTest('a hire of a recruit offered in the other interface is refused as unknown and makes nothing', async () => {
  await withFamily('family-refusal', async (prisma, seed, deps) => {
    await assert.rejects(hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), 'digit'),
      refused('RECRUIT_NOT_FOUND'))
    await assert.rejects(
      hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamB.id), 'sales-director'),
      refused('RECRUIT_NOT_FOUND'))
    assert.equal(await prisma.agent.count({
      where: { organizationId: seed.organization.id, recruitKey: { in: ['digit', 'sales-director'] } },
    }), 0)
  })
})

dbTest('a family helper is hired with its texts, its one portrait undrawn even in Custom, and its job\'s tools',
  async () => {
    await withFamily('family-hire', async (prisma, seed, deps) => {
      let renders = 0
      deps.avatarGeneration = {
        config: { apiKey: 'lk_portrait_fixture', baseUrl: 'https://ledger.unlikeotherai.com/v1/openai' },
        imageRequest: async () => { renders++; return new Response('unused', { status: 500 }) },
        ledgerIdentity: null,
        writePrompt: async () => { renders++; return { text: 'unused' } },
      }
      await writeScopedSetting(prisma, {
        key: AGENT_AVATAR_STYLE_SETTING_KEY, locked: false, organizationId: seed.organization.id, scope: 'team',
        teamId: seed.teamB.id, updatedByUserId: seed.owner.id, value: { custom: 'tiny felt puppets', preset: 'custom' },
      })
      const actor = seed.actor(seed.owner.id, 'member', seed.teamB.id)
      const hired = await hireNessieRecruit(prisma, deps, actor, 'basil')
      assert.equal(hired.created, true)
      // Its setup list is the access its job needs, nothing granted by the hire itself: a member who
      // adds it may give its lists (it is theirs), and a calendar or the browser only an admin may give.
      assert.deepEqual(hired.setup, { items: [
        { access: 'lists', canAct: true, done: false, kind: 'access' },
        { access: 'calendar_read', canAct: false, done: false, kind: 'access' },
        { access: 'browser', canAct: false, done: false, kind: 'access' },
      ], recruitKey: 'basil' }, 'the access a helper needs is on its setup list, not granted by the hire')
      const agent = await prisma.agent.findUniqueOrThrow({ where: { id: hired.agentId } })
      assert.deepEqual([agent.name, agent.recruitKey, agent.teamId, agent.visibility],
        ['Basil', 'basil', seed.teamB.id, 'team'])
      // Its package declares it, so every member of the family may start their own chat with it.
      assert.equal(agent.membersMayStartChat, true)
      const core = await readCanonicalAgentCore(prisma, deps.files, {
        agentId: agent.id, organizationId: seed.organization.id,
      })
      assert.equal(core?.systemPrompt, BASIL_INSTRUCTIONS, 'AGENTS.md is the instructions as written')
      assert.equal(core?.speakingStyle, BASIL_PERSONALITY, 'personality.md is the personality as written')

      assert.equal(renders, 0, 'no portrait is drawn or billed for a family helper, Custom style included')
      assert.equal(agent.avatarOrigin, 'stock')
      assert.deepEqual(agent.avatarStyle, { preset: 'little-nessies' })
      assert.ok(agent.avatarAttachmentId)
      // Its source is the family's own picture (nessie-recruits-registry.test.ts); the file
      // chokepoint stores a metadata-stripped copy in this team.
      const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: agent.avatarAttachmentId } })
      assert.deepEqual([stored.mime, stored.organizationId], ['image/webp', seed.organization.id])

      const policy = agent.toolPolicy as Record<string, boolean>
      assert.equal(Object.keys(policy).some((key) => EXPLICIT.has(key) || key.includes(':')), false,
        'a hire grants no explicit-grant tool')
      assert.equal(policy.dashboard_create, false, 'a tool outside its job is switched off')
      assert.equal(policy.attachment_read, undefined, 'reading a photo keeps its default')
      assert.equal(policy.web_search, undefined)
      assert.equal(policy.skill_read, undefined, 'the skill readers stay')

      assert.equal(policy.kb_search, undefined, 'its Meals note: the knowledge tools stay')
      const setup = await readNessieRecruitSetup(prisma, deps, actor, agent.id)
      assert.deepEqual(setup.items, hired.setup.items, 'the list reads the same afterwards')
    })
  })

dbTest('the Sales Director still lists its setup rows and writes no tool policy', async () => {
  await withFamily('family-work-unchanged', async (prisma, seed, deps) => {
    const hired = await hireNessieRecruit(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id),
      'sales-director')
    assert.deepEqual(hired.setup.items.map((item) => item.kind),
      ['project_channel', 'clients_role', 'research', 'client_records_connected', 'client_records'])
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: hired.agentId } })
    assert.equal(agent.toolPolicy, null)
    assert.equal(agent.membersMayStartChat, false, 'a work recruit does not declare members may start a chat')
  })
})
