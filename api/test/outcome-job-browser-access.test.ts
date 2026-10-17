import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { browserAccessWaitMet } from '../src/services/outcome-job-access.js'

/**
 * An outcome job's browser access wait names the session by id, and the id is
 * the model's. It is met only by a sign-in to a session the waiting run could
 * open: the team session of the conversation's team, or the person's own
 * personal session there — never a store of another team or another person.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a browser wait counts a sign-in only on a session the run could open', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `wait-${suffix}` } })
  const user = await prisma.user.create({ data: { displayName: 'Asker', email: `asker-${suffix}@example.test` } })
  const colleague = await prisma.user.create({ data: { displayName: 'Colleague', email: `colleague-${suffix}@example.test` } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, colleague.id] } } })
    await prisma.$disconnect()
  })
  for (const person of [user, colleague]) {
    await prisma.organizationPrincipal.create({ data: { organizationId: organization.id, userId: person.id } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: person.id } })
  }
  const teamWithProject = async (label: string) => {
    const project = await prisma.project.create({ data: { name: `${label}-${suffix}`, organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: `${label}-${suffix}`, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    return { project, team }
  }
  const home = await teamWithProject('home')
  const other = await teamWithProject('other')
  const channel = await prisma.channel.create({
    data: {
      label: 'Research', slug: `wait-${suffix.slice(0, 8)}`, organizationId: organization.id,
      projectId: home.project.id, teamId: home.team.id, visibility: 'public',
    },
  })
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix}`, createdByUserId: user.id,
      organizationId: organization.id, projectId: 'test', scope: 'organization',
    },
  })
  const store = async (teamId: string, principalUserId: string | null) => prisma.agentBrowser.create({
    data: {
      browserbaseContextId: `ctx-${randomUUID()}`, connectionId: connection.id,
      kind: principalUserId ? 'personal' : 'team', organizationId: organization.id,
      principalUserId, teamId,
    },
  })
  const signIn = (agentBrowserId: string) => prisma.agentBrowserLogin.create({
    data: {
      agentBrowserId, organizationId: organization.id, serviceHint: 'Example', userId: user.id,
      teamShareConfirmedAt: new Date(),
    },
  })
  const met = (agentBrowserId: string) => browserAccessWaitMet(prisma, {
    agentBrowserId, channelId: channel.id, organizationId: organization.id,
    selectedTeamId: home.team.id, userId: user.id,
  })

  const homeTeam = await store(home.team.id, null)
  const ownPersonal = await store(home.team.id, user.id)
  const colleaguePersonal = await store(home.team.id, colleague.id)
  const otherTeam = await store(other.team.id, null)
  const otherPersonal = await store(other.team.id, user.id)

  // Not signed in yet: the wait stays.
  assert.equal(await met(homeTeam.id), false)

  for (const row of [homeTeam, ownPersonal, colleaguePersonal, otherTeam, otherPersonal]) await signIn(row.id)
  assert.equal(await met(homeTeam.id), true, 'the conversation team’s team session')
  assert.equal(await met(ownPersonal.id), true, 'the person’s own personal session in that team')
  assert.equal(await met(colleaguePersonal.id), false, 'somebody else’s personal session')
  assert.equal(await met(otherTeam.id), false, 'another team’s team session')
  assert.equal(await met(otherPersonal.id), false, 'the person’s personal session in another team')
  assert.equal(await met(randomUUID()), false, 'a session that does not exist')
})
