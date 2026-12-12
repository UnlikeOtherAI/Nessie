import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { searchEntitledAgents } from '../src/agent-list.js'
import { createLivePersonDisplayResolver } from '../src/live-person-display.js'
import { listProjectDirectory, searchAdmittedProjects } from '../src/project-directory.js'
import { readTeamRoster, searchTeamPeople } from '../src/team-people-search.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('name-search callers rank by coverage for agents and keep all-words for the project picker', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const viewer = await prisma.user.create({ data: { displayName: `Viewer ${suffix}`, email: `viewer-${suffix}@test.local` } })
  const otherUser = await prisma.user.create({ data: { displayName: `Other ${suffix}`, email: `other-${suffix}@test.local` } })
  const lanternPerson = await prisma.user.create({
    data: { displayName: 'Harbor Lantern', email: `lantern-${suffix}@test.local` },
  })
  const foreignPerson = await prisma.user.create({
    data: { displayName: 'Harbor Lantern readiness recovery brief', email: `foreign-${suffix}@test.local` },
  })
  const org = await prisma.organization.create({ data: { name: `names-${suffix}` } })
  for (const user of [viewer, otherUser, lanternPerson, foreignPerson]) {
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id } })
  }
  const home = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
  const team = await prisma.team.create({ data: { name: `Team ${suffix}`, projectId: home.id } })
  const otherTeam = await prisma.team.create({ data: { name: `Other ${suffix}`, projectId: home.id } })
  await prisma.teamMember.createMany({ data: [
    { teamId: team.id, userId: viewer.id },
    { teamId: team.id, userId: otherUser.id },
    { teamId: team.id, userId: lanternPerson.id },
    { teamId: otherTeam.id, userId: foreignPerson.id },
  ] })

  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    for (const user of [viewer, otherUser, lanternPerson, foreignPerson]) {
      await prisma.user.delete({ where: { id: user.id } })
    }
    await prisma.$disconnect()
  })

  const harborProject = await prisma.project.create({
    data: { organizationId: org.id, teamId: team.id, name: 'Harbor Lantern', visibility: 'public' },
  })
  const lanternProject = await prisma.project.create({
    data: { organizationId: org.id, teamId: team.id, name: 'Lantern', visibility: 'public' },
  })
  await prisma.project.create({
    data: { organizationId: org.id, teamId: otherTeam.id, name: 'Harbor Lantern readiness recovery brief', visibility: 'public' },
  })
  await prisma.projectMember.createMany({ data: [
    { projectId: harborProject.id, userId: viewer.id },
    { projectId: lanternProject.id, userId: viewer.id },
  ] })

  const makeAgent = (teamId: string, name: string, ownerUserId: string | null, visibility: 'team' | 'private') =>
    prisma.agent.create({ data: { organizationId: org.id, teamId, name, ownerUserId, visibility } })
      .then((row) => row.id)
  const harborAgent = await makeAgent(team.id, 'Harbor Lantern', viewer.id, 'team')
  const lanternAgent = await makeAgent(team.id, 'Lantern', viewer.id, 'team')
  await makeAgent(team.id, 'Harbor Lantern readiness recovery brief', otherUser.id, 'private')
  await makeAgent(otherTeam.id, 'Harbor Lantern readiness recovery brief', foreignPerson.id, 'team')

  const actor = { organizationId: org.id, teamId: team.id, userId: viewer.id }
  const query = { text: 'Harbor Lantern readiness recovery brief', exactIds: [] }

  await t.test('the project generator finds partial matches, fullest first, and never leaks the other team', async () => {
    const matches = await searchAdmittedProjects(prisma, { ...actor, isOrganizationAdmin: true }, query, 10)
    assert.deepEqual(matches.map((match) => match.row.id), [harborProject.id, lanternProject.id])
  })

  await t.test('the /api/v1/tasks/projects/search picker keeps every word required', async () => {
    const entries = await listProjectDirectory(prisma, { ...actor, isOrganizationAdmin: false }, {
      query: query.text, personDisplays: createLivePersonDisplayResolver(),
    })
    assert.deepEqual(entries, [])
    const twoWords = await listProjectDirectory(prisma, { ...actor, isOrganizationAdmin: false }, {
      query: 'Harbor Lantern', personDisplays: createLivePersonDisplayResolver(),
    })
    assert.deepEqual(twoWords.map((entry) => entry.id), [harborProject.id])
  })

  await t.test('the agent generator finds partial matches, fullest first, and never leaks a private or foreign agent', async () => {
    const matches = await searchEntitledAgents(prisma, actor, { includeUnbound: false }, query, 10)
    assert.deepEqual(matches.map((match) => match.row.id), [harborAgent, lanternAgent])
  })

  await t.test('the people generator finds a partial roster match and never leaks the other team', async () => {
    const matches = await searchTeamPeople(prisma, actor, {
      roster: (rosterViewer) => readTeamRoster(prisma, rosterViewer),
    }, query, 10)
    assert.deepEqual(matches.map((match) => match.person.userId), [lanternPerson.id])
  })
})
