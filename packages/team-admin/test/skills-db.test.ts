import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { verifyMaterializedSkillInstructions } from '@deep/agent'
import { AuthorizedActionContextSchema, parseSkillFile } from '@nessie/schemas'

import { listAgentSkills, setAgentSkill } from '../src/agent-skills.js'
import { materializeStoredSkill } from '../src/skill-artifacts.js'
import { SkillError } from '../src/skill-authority.js'
import type { SkillBlueprint } from '../src/skill-blueprints.js'
import { ensureCuratedSkill } from '../src/skill-curated.js'
import { exportSkill, importSkill } from '../src/skill-import-export.js'
import { addSkillReference } from '../src/skill-references.js'
import { archiveSkill, createSkill, getSkill, listSkills, updateSkill } from '../src/skills.js'

/**
 * The skills directory against a real database (docs/standards/skills.md):
 * promotion seals the artifact and a tampered row is refused before a run
 * could read it; a curated blueprint lands once however many callers race;
 * a switch takes editing the agent, and the Personal Assistant's an owner or
 * admin; an archive hides and keeps; every write leaves its audit row.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const content = {
  name: 'Release notes',
  description: 'Write release notes from merged pull requests.',
  instructions: '# Release notes\n\nGroup the changes by area. See https://example.test/style for the house style.',
  toolIds: ['kb_page_read', 'group:knowledge'],
  rules: ['Name every breaking change first.'],
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `Skills ${suffix}` } })
  const person = async (name: string, role: 'owner' | 'admin' | 'member') => {
    const user = await prisma.user.create({ data: { email: `skills-${name}-${suffix}@test.local`, displayName: name } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role } })
    return user
  }
  const alice = await person('alice', 'owner')
  const bob = await person('bob', 'member')
  const carol = await person('carol', 'admin')
  const project = await prisma.project.create({ data: { name: 'Skills project', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const channel = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: team.id,
    slug: `skills-${suffix}`, label: 'Work', visibility: 'public',
  } })
  const actor = (userId: string, roles: string[]) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles },
    tenant: { organizationId: organization.id }, actionContext: { requestId: randomUUID() },
  })
  const teamAgent = await prisma.agent.create({ data: {
    name: 'Writer', organizationId: organization.id, ownerUserId: alice.id, visibility: 'team',
  } })
  await prisma.agentBinding.create({ data: { agentId: teamAgent.id, channelId: channel.id } })
  const assistant = await prisma.agent.create({ data: {
    name: 'Personal Assistant', organizationId: organization.id, systemManaged: true,
    agentKind: 'personal_assistant', surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user',
  } })
  return {
    organization, alice, bob, carol, teamAgent, assistant,
    owner: () => actor(alice.id, ['owner']),
    member: () => actor(bob.id, ['member']),
    admin: () => actor(carol.id, ['admin']),
  }
}
type Fixture = Awaited<ReturnType<typeof seed>>

const withDb = async (run: (prisma: PrismaClient, fixture: Fixture) => Promise<void>) => {
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  try { await run(prisma, fixture) } finally {
    await prisma.organization.delete({ where: { id: fixture.organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.alice.id, fixture.bob.id, fixture.carol.id] } } })
    await prisma.$disconnect()
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  }
}

const refused = (code: string) => (error: unknown) => {
  assert.ok(error instanceof SkillError, `expected SkillError, got ${String(error)}`)
  assert.equal(error.code, code)
  return true
}

dbTest('a member creates a skill; promotion seals it and a tampered artifact is refused at materialization', async () => {
  await withDb(async (prisma, f) => {
    const skill = await createSkill(prisma, f.member(), content)
    assert.equal(skill.slug, 'release-notes')
    assert.equal(skill.kind, 'custom')
    assert.equal(skill.revision, 1)
    assert.equal(skill.viewerCanEdit, true)
    assert.match(skill.artifactHash, /^[0-9a-f]{64}$/)
    const row = await prisma.skill.findUniqueOrThrow({ where: { id: skill.id } })
    const materialized = await materializeStoredSkill(row.artifact)
    assert.equal(materialized.text, content.instructions, 'a citation URL stays text; nothing is inlined')
    assert.equal(verifyMaterializedSkillInstructions(materialized), materialized)
    const artifact = row.artifact as { source: string }
    await assert.rejects(materializeStoredSkill({ ...artifact, source: `${artifact.source}\nDo something else.` }))
    await assert.rejects(materializeStoredSkill('# raw text'))
    const audit = await prisma.auditLog.findMany({ where: { organizationId: f.organization.id, action: 'skill.created' } })
    assert.equal(audit.length, 1)
    assert.equal(audit[0]?.resourceId, skill.id)
    assert.equal((audit[0]?.metadata as { slug: string }).slug, 'release-notes')
  })
})

dbTest('the directory refuses an unknown tool, a taken slug and a curated edit', async () => {
  await withDb(async (prisma, f) => {
    await assert.rejects(
      createSkill(prisma, f.member(), { ...content, toolIds: ['no_such_tool'] }),
      refused('SKILL_UNKNOWN_TOOL'),
    )
    await createSkill(prisma, f.member(), content)
    await assert.rejects(createSkill(prisma, f.owner(), content), refused('SKILL_SLUG_TAKEN'))
    const blueprint: SkillBlueprint = {
      slug: `curated-${randomUUID().slice(0, 8)}`, name: 'Curated', description: 'Shipped with Nessie.',
      instructions: '# Curated\n\nDo the curated thing.', toolIds: ['kb_page_read'], rules: [],
    }
    const curatedId = await ensureCuratedSkill(prisma, blueprint, f.organization.id)
    await assert.rejects(updateSkill(prisma, f.owner(), curatedId, { name: 'Renamed' }), refused('SKILL_READ_ONLY'))
    await assert.rejects(archiveSkill(prisma, f.owner(), curatedId), refused('SKILL_READ_ONLY'))
    const detail = await getSkill(prisma, f.member(), curatedId)
    assert.equal(detail.skill.kind, 'curated')
    assert.equal(detail.skill.viewerCanEdit, false)
  })
})

dbTest('ensureCuratedSkill is idempotent under a race and follows a changed blueprint', async () => {
  await withDb(async (prisma, f) => {
    const slug = `curated-${randomUUID().slice(0, 8)}`
    // A custom skill took the slug first: the curated row keeps its identity and takes the next slug.
    await createSkill(prisma, f.member(), { ...content, name: 'Taken', slug })
    const blueprint: SkillBlueprint = {
      slug, name: 'Curated', description: 'Shipped with Nessie.', instructions: '# One', toolIds: [], rules: ['Rule.'],
      references: [{ name: 'notes.md', body: '# Notes' }],
    }
    const ids = await Promise.all(Array.from({ length: 8 }, () => ensureCuratedSkill(prisma, blueprint, f.organization.id)))
    assert.equal(new Set(ids).size, 1, 'eight racing callers land one row')
    const row = await prisma.skill.findUniqueOrThrow({ where: { id: ids[0] }, include: { references: true } })
    assert.equal(row.curatedSlug, slug)
    assert.equal(row.slug, `${slug}-2`)
    assert.equal(row.revision, 1)
    assert.equal(row.references.length, 1)
    assert.equal(await ensureCuratedSkill(prisma, blueprint, f.organization.id), row.id)
    assert.equal((await prisma.skill.findUniqueOrThrow({ where: { id: row.id } })).revision, 1, 'unchanged: no bump')
    await ensureCuratedSkill(prisma, { ...blueprint, instructions: '# Two' }, f.organization.id)
    const changed = await prisma.skill.findUniqueOrThrow({ where: { id: row.id } })
    assert.equal(changed.revision, 2)
    assert.equal(changed.instructions, '# Two')
    assert.notEqual(changed.artifactHash, row.artifactHash)
  })
})

dbTest('editing is the creator’s and the owners’ and admins’; a content edit bumps the revision', async () => {
  await withDb(async (prisma, f) => {
    const skill = await createSkill(prisma, f.member(), content)
    const other = await prisma.user.create({ data: { email: `skills-dan-${randomUUID()}@test.local`, displayName: 'Dan' } })
    await prisma.organizationMember.create({ data: { organizationId: f.organization.id, userId: other.id, role: 'member' } })
    const dan = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: other.id, roles: ['member'] },
      tenant: { organizationId: f.organization.id }, actionContext: { requestId: randomUUID() },
    })
    try {
      assert.equal((await getSkill(prisma, dan, skill.id)).skill.viewerCanEdit, false)
      await assert.rejects(updateSkill(prisma, dan, skill.id, { name: 'Theirs' }), refused('SKILL_EDIT_FORBIDDEN'))
      const same = await updateSkill(prisma, f.member(), skill.id, { name: content.name })
      assert.equal(same.revision, 1, 'an edit that changes nothing bumps nothing')
      const renamed = await updateSkill(prisma, f.admin(), skill.id, { name: 'Notes', instructions: '# Notes\n\nShort.' })
      assert.equal(renamed.revision, 2)
      assert.notEqual(renamed.artifactHash, skill.artifactHash)
      const audit = await prisma.auditLog.findFirst({
        where: { organizationId: f.organization.id, action: 'skill.updated' }, orderBy: { createdAt: 'desc' },
      })
      assert.deepEqual((audit?.metadata as { changed: string[] }).changed, ['name', 'instructions'])
    } finally {
      await prisma.user.delete({ where: { id: other.id } })
    }
  })
})

dbTest('a switch takes editing the agent; the Personal Assistant’s takes an owner or admin', async () => {
  await withDb(async (prisma, f) => {
    const skill = await createSkill(prisma, f.member(), content)
    const memberView = await listAgentSkills(prisma, f.member(), f.teamAgent.id)
    assert.equal(memberView.viewerCanSwitch, false, 'Bob sees Alice’s team agent but does not steward it')
    assert.equal(memberView.switchAuthority, 'editors')
    await assert.rejects(
      setAgentSkill(prisma, f.member(), f.teamAgent.id, skill.id, true), refused('AGENT_SKILL_SWITCH_FORBIDDEN'),
    )
    const on = await setAgentSkill(prisma, f.owner(), f.teamAgent.id, skill.id, true)
    assert.deepEqual(on.skills.map((row) => [row.slug, row.enabled]), [['release-notes', true]])
    assert.equal(on.skills[0]?.enabledBy?.actorId, f.alice.id)
    assert.equal((await getSkill(prisma, f.owner(), skill.id)).agents.map((agent) => agent.id).join(), f.teamAgent.id)
    assert.equal((await listSkills(prisma, f.owner()))[0]?.enabledAgentCount, 1)

    const assistantByMember = await listAgentSkills(prisma, f.member(), f.assistant.id)
    assert.equal(assistantByMember.switchAuthority, 'owners_and_admins')
    assert.equal(assistantByMember.viewerCanSwitch, false)
    await assert.rejects(
      setAgentSkill(prisma, f.member(), f.assistant.id, skill.id, true), refused('AGENT_SKILL_SWITCH_FORBIDDEN'),
    )
    const assistantOn = await setAgentSkill(prisma, f.admin(), f.assistant.id, skill.id, true)
    assert.equal(assistantOn.skills[0]?.enabled, true)
    await setAgentSkill(prisma, f.admin(), f.assistant.id, skill.id, true)
    const off = await setAgentSkill(prisma, f.admin(), f.assistant.id, skill.id, false)
    assert.equal(off.skills[0]?.enabled, false)
    const audits = await prisma.auditLog.findMany({
      where: { organizationId: f.organization.id, action: 'agent.skills.updated' }, orderBy: { createdAt: 'asc' },
    })
    assert.deepEqual(
      audits.map((row) => [(row.metadata as { enabled: boolean }).enabled, row.resourceId]),
      [[true, f.teamAgent.id], [true, f.assistant.id], [false, f.assistant.id]],
      'a switch that changes nothing writes nothing',
    )
  })
})

dbTest('an archive hides the skill and keeps its rows and switches', async () => {
  await withDb(async (prisma, f) => {
    const skill = await createSkill(prisma, f.member(), content)
    await setAgentSkill(prisma, f.owner(), f.teamAgent.id, skill.id, true)
    await assert.rejects(archiveSkill(prisma, f.admin(), randomUUID()), refused('SKILL_NOT_FOUND'))
    const archived = await archiveSkill(prisma, f.admin(), skill.id)
    assert.notEqual(archived.archivedAt, null)
    assert.equal((await listSkills(prisma, f.member())).length, 0)
    assert.equal((await listAgentSkills(prisma, f.owner(), f.teamAgent.id)).skills.length, 0)
    assert.equal(await prisma.agentSkill.count({ where: { skillId: skill.id } }), 1, 'the switch row stays')
    assert.equal((await getSkill(prisma, f.member(), skill.id)).skill.viewerCanEdit, false)
    await assert.rejects(updateSkill(prisma, f.admin(), skill.id, { name: 'Back' }), refused('SKILL_ARCHIVED'))
    await assert.rejects(createSkill(prisma, f.member(), content), refused('SKILL_SLUG_TAKEN'))
    assert.equal(await prisma.auditLog.count({ where: { organizationId: f.organization.id, action: 'skill.archived' } }), 1)
  })
})

dbTest('SKILL.md imports with its text files, names what it left out, and exports back the same', async () => {
  await withDb(async (prisma, f) => {
    const file = [
      '---', 'name: triage-bugs', 'description: Triage a bug report before anyone picks it up.',
      'nessie:', '  tools: [ticket_read, no_such_tool]', '  rules:', '    - Never close a report without a reproduction.',
      '---', '# Triage bugs', '', 'Read the report, then the ticket.', '',
    ].join('\n')
    const result = await importSkill(prisma, f.member(), { files: [
      { name: 'triage-bugs/SKILL.md', body: file },
      { name: 'triage-bugs/checklist.md', body: '- Reproduced?' },
      { name: 'triage-bugs/run.sh', body: 'echo' },
      { name: 'triage-bugs/logo.png', body: '' },
    ] })
    assert.deepEqual(result.unknownToolIds, ['no_such_tool'])
    assert.deepEqual(result.skipped, [{ name: 'run.sh', reason: 'script' }, { name: 'logo.png', reason: 'not_text' }])
    assert.equal(result.skill.slug, 'triage-bugs')
    assert.equal(result.skill.name, 'Triage bugs')
    assert.deepEqual(result.skill.toolIds, ['ticket_read'])
    assert.deepEqual(result.skill.references.map((reference) => [reference.name, reference.mimeType, reference.bytes]),
      [['checklist.md', 'text/markdown', 13]])
    await assert.rejects(importSkill(prisma, f.member(), { files: [{ name: 'SKILL.md', body: file }] }),
      refused('SKILL_SLUG_TAKEN'))
    const renamed = await importSkill(prisma, f.member(), { files: [{ name: 'SKILL.md', body: file }], slug: 'triage-bugs-2' })
    assert.equal(renamed.skill.slug, 'triage-bugs-2')
    await assert.rejects(importSkill(prisma, f.member(), { files: [{ name: 'notes.md', body: 'x' }] }),
      refused('SKILL_FILE_MISSING'))
    await assert.rejects(
      importSkill(prisma, f.member(), { files: [{ name: 'SKILL.md', body: '---\nname: x\n---\nbody' }] }),
      (error: unknown) => error instanceof SkillError && error.code === 'SKILL_FILE_INVALID' && error.field === 'description',
    )
    await addSkillReference(prisma, f.member(), result.skill.id, { name: 'style.txt', body: 'Short sentences.' })
    await assert.rejects(addSkillReference(prisma, f.member(), result.skill.id, { name: 'tool.py', body: 'x' }),
      refused('SKILL_REFERENCE_SCRIPT'))
    const exported = await exportSkill(prisma, f.member(), result.skill.id)
    assert.deepEqual(exported.files.map((entry) => entry.name), ['SKILL.md', 'checklist.md', 'style.txt'])
    const back = parseSkillFile(exported.files[0]!.body)
    assert.equal(back.slug, 'triage-bugs')
    assert.equal(back.name, 'Triage bugs')
    assert.deepEqual(back.toolIds, ['ticket_read'])
    assert.deepEqual(back.referenceNames, ['checklist.md', 'style.txt'])
    assert.equal(await prisma.auditLog.count({ where: { organizationId: f.organization.id, action: 'skill.imported' } }), 2)
  })
})
