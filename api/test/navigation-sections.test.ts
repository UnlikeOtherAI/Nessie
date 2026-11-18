import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId } from '@nessie/schemas'
import { registerNavigationSectionRoutes } from '../src/routes/auth-navigation-sections.js'
import { patchUserPreferences } from '../src/services/user-preferences.js'
import type { RouteDeps } from '../src/routes/types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('navigation saves isolate users and teams, authorize projects and merge concurrent preferences', async () => {
  const applicationName = `navigation-${randomUUID()}`
  const databaseUrl = new URL(process.env.DATABASE_URL!)
  databaseUrl.searchParams.set('application_name', applicationName)
  databaseUrl.searchParams.set('connection_limit', '6')
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl.toString() } } })
  const organization = await prisma.organization.create({ data: { name: 'Navigation verification' } })
  const people = await Promise.all([0, 1].map(() => prisma.user.create({ data: {} })))
  const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Anchor' } })
  const teams = await Promise.all([0, 1].map(index => prisma.team.create({
    data: { projectId: anchor.id, name: `Team ${index}` },
  })))
  const project = await prisma.project.create({ data: { organizationId: organization.id, teamId: teams[0].id,
    name: 'Launch', visibility: 'protected', members: { create: { userId: people[0].id, role: 'member' } } } })
  let person = 0
  let team = 0
  const app = Fastify()
  registerNavigationSectionRoutes(app, { prisma,
    config: { auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false },
      teamData: { enabled: false } },
    authenticateRequest: async () => {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: people[person].id } })
      return { user, claims: { sub: user.id, org: organization.id, proj: anchor.id, team: teams[team].id,
        roles: ['member'], providerId: 'local', providerType: 'local-bootstrap', sid: randomUUID(),
        iat: 1_700_000_000, exp: 1_900_000_000 },
      actorContext: { actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
        tenant: { organizationId: parseOrganizationId(organization.id), teamId: parseTeamId(teams[team].id) },
        actionContext: { requestId: randomUUID() } } }
    },
  } as unknown as RouteDeps)
  const save = (order: string[], teamId = teams[team].id) => app.inject({
    method: 'PATCH', url: '/api/auth/me/navigation-sections', payload: { teamId, order },
  })
  const read = async (index = person) => (await prisma.user.findUniqueOrThrow({
    where: { id: people[index].id },
  })).preferences as { navigationSections?: Record<string, string[]>; theme?: string; pushEnabled?: boolean }
  try {
    assert.equal((await save(['comms', 'channels', `project:${project.id}`])).statusCode, 200)
    assert.deepEqual((await read()).navigationSections?.[teams[0].id], ['comms', 'channels', `project:${project.id}`])
    assert.deepEqual(await read(1), null)
    team = 1
    assert.equal((await save(['admin', 'channels'])).statusCode, 200)
    assert.equal((await save(['channels'], teams[0].id)).statusCode, 409)
    assert.equal((await save([`project:${project.id}`])).statusCode, 404, 'projects cannot cross teams')
    team = 0; person = 1
    assert.equal((await save([`project:${project.id}`])).statusCode, 404, 'private project membership is required')
    person = 0
    assert.equal((await save(['channels', 'channels'])).statusCode, 400)
    assert.equal((await save(['https://example.com'])).statusCode, 400)
    await prisma.project.update({ where: { id: project.id }, data: { archivedAt: new Date() } })
    assert.equal((await save([`project:${project.id}`])).statusCode, 404, 'archived projects cannot be added')
    let release!: () => void
    let locked!: () => void
    const lockReady = new Promise<void>(resolve => { locked = resolve })
    const releaseLock = new Promise<void>(resolve => { release = resolve })
    const lock = prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${people[0].id}::uuid FOR UPDATE`
      locked()
      await releaseLock
    }, { timeout: 15_000 })
    await lockReady
    const writes = Promise.all([
      save(['knowledge', 'channels']),
      patchUserPreferences(prisma, people[0].id, { theme: 'forest' }),
      patchUserPreferences(prisma, people[0].id, { pushEnabled: false }),
    ])
    try {
      const deadline = Date.now() + 10_000
      let waiting = 0
      while (waiting < 3 && Date.now() < deadline) {
        const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
          SELECT COUNT(*) AS count FROM pg_stat_activity
          WHERE application_name = ${applicationName} AND wait_event_type = 'Lock'
        `
        waiting = Number(rows[0].count)
        if (waiting < 3) await delay(20)
      }
      assert.equal(waiting, 3, 'all writes must overlap at the locked account row')
    } finally { release(); await lock }
    const responses = await writes
    assert.equal(responses[0].statusCode, 200)
    const saved = await read()
    assert.deepEqual(saved.navigationSections, {
      [teams[0].id]: ['knowledge', 'channels'], [teams[1].id]: ['admin', 'channels'],
    })
    assert.equal(saved.theme, 'forest'); assert.equal(saved.pushEnabled, false)
    await patchUserPreferences(prisma, people[0].id, { theme: null })
    assert.equal((await read()).theme, undefined)
    assert.deepEqual((await read()).navigationSections, saved.navigationSections)
  } finally {
    await app.close()
    await prisma.project.update({ where: { id: project.id }, data: { archivedAt: null } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.team.deleteMany({ where: { id: { in: teams.map(value => value.id) } } })
    await prisma.project.delete({ where: { id: anchor.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map(value => value.id) } } })
    await prisma.$disconnect()
  }
})
