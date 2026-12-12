import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'
import { seed, cleanup, buildContext, idFrom, idFromLink, refusal } from './designer-team-fixture.js'
import { createProjectForUser } from '@nessie/team-admin'
import { runChannelCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { runProjectCreateTool, runProjectListTool, runTeamCreateTool } from '../../src/run/pa-tools/team-structure.js'

runDatabaseTest('the Designer stands up a project and a channel in its team', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))
  const context = buildContext(prisma, team, team.ownerId)

  const projectResult = await runProjectCreateTool(context, {
    name: 'Marketing',
    teamId: team.teamId,
  })
  const projectId = idFromLink(projectResult.outputPreview, 'projects')

  // Deliberately no `visibility`: what the model omits must not publish a room
  // to the whole organisation.
  const channelResult = await runChannelCreateTool(context, {
    label: 'Launch plan',
    projectId,
    teamId: team.teamId,
  })
  const channelId = idFromLink(channelResult.outputPreview, 'channels')

  const channel = await prisma.channel.findUniqueOrThrow({
    where: { id: channelId },
    select: { organizationId: true, projectId: true, teamId: true, visibility: true },
  })
  assert.equal(channel.projectId, projectId, 'the channel belongs to the new project')
  assert.equal(channel.teamId, team.teamId)
  assert.equal(channel.organizationId, team.organizationId)
  assert.equal(channel.visibility, 'private')

  // One member each — the person who asked, and nobody else.
  assert.deepEqual(
    await prisma.projectMember.findMany({
      where: { projectId },
      select: { role: true, userId: true },
    }),
    [{ role: 'owner', userId: team.ownerId }],
  )
  assert.deepEqual(
    await prisma.channelMember.findMany({
      where: { channelId },
      select: { userId: true },
    }),
    [{ userId: team.ownerId }],
  )

  // The resolving read finds the project and its owning team, so names become
  // the ids the next write takes: the project's from its link, the team's
  // beside its name, since a team has no page to link.
  const listed = await runProjectListTool(context, { query: 'marketing' })
  assert.equal(idFromLink(listed.outputPreview, 'projects'), projectId)
  assert.match(listed.outputPreview, /^- \[Marketing\]\(\/projects\/[0-9a-f-]{36}\) \| teams: /m)
  assert.equal(idFrom(listed.outputPreview, 'teamId'), team.teamId)
  assert.doesNotMatch(listed.outputPreview, /projectId=/)

  // The mirroring claim, asserted: the same input through the function the
  // route calls produces the same row shape.
  const viaRoute = await createProjectForUser(prisma, {
    name: 'Marketing (clicked)',
    organizationId: team.organizationId,
    teamId: team.teamId,
    selectedTeamId: team.teamId,
    userId: team.ownerId,
  })
  const projectShape = {
    channelRoot: true,
    organizationId: true,
    boards: {
      select: {
        isDefault: true,
        name: true,
        columns: { select: { category: true, name: true }, orderBy: { position: 'asc' } },
      },
    },
    _count: { select: { members: true } },
  } as const
  const [viaTool, clicked] = await Promise.all([
    prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: projectShape }),
    prisma.project.findUniqueOrThrow({ where: { id: viaRoute.id }, select: projectShape }),
  ])
  assert.deepEqual(viaTool, clicked)
  // Not just equal to each other — actually the default board with its four
  // lifecycle columns, so the assertion cannot pass by both being empty.
  assert.equal(viaTool.boards.length, 1)
  assert.equal(viaTool.boards[0]?.isDefault, true)
  assert.deepEqual(viaTool.boards[0]?.columns.map((column) => column.category), [
    'todo',
    'in_progress',
    'review',
    'done',
  ])
})

runDatabaseTest('a plain member creates a project and a channel in it; team_create requires an owner or admin', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))
  const context = buildContext(prisma, team, team.memberId)

  const projectsBefore = await prisma.project.count({
    where: { organizationId: team.organizationId },
  })
  const teamsBefore = await prisma.team.count({
    where: { project: { organizationId: team.organizationId } },
  })

  // Any organisation member creates a project in a team they are in, and is its
  // only member (`createProjectForUser`, the same function `POST /api/v1/tasks/projects`
  // calls).
  const projectResult = await runProjectCreateTool(context, { name: 'Marketing', teamId: team.teamId })
  const memberProjectId = idFromLink(projectResult.outputPreview, 'projects')
  assert.deepEqual(
    await prisma.projectMember.findMany({ where: { projectId: memberProjectId }, select: { userId: true } }),
    [{ userId: team.memberId }],
  )
  assert.equal(
    await prisma.project.count({ where: { organizationId: team.organizationId } }),
    projectsBefore + 1,
  )

  // Creating a team is still an organisation-owner action.
  const teamRefusal = await refusal(
    runTeamCreateTool(context, { name: 'Campaigns', projectId: team.projectId }),
  )
  assert.match(teamRefusal, /Only an organisation owner or admin can create a team/)
  assert.equal(
    await prisma.team.count({
      where: { project: { organizationId: team.organizationId } },
    }),
    teamsBefore,
  )

  // `channel_create` mirrors `POST /api/v1/messaging/channels`: standing in the team, and —
  // because adding a room changes the project — membership of the project
  // (`canModifyProject`). The member's own new project satisfies both.
  const channelResult = await runChannelCreateTool(context, {
    label: 'Member room',
    projectId: memberProjectId,
    teamId: team.teamId,
  })
  const channelId = idFromLink(channelResult.outputPreview, 'channels')
  const channel = await prisma.channel.findUniqueOrThrow({
    where: { id: channelId },
    select: { visibility: true },
  })
  assert.equal(channel.visibility, 'private')
})

runDatabaseTest('channel_create refuses a team the caller has no standing in', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))
  const context = buildContext(prisma, team, team.memberId)

  // A second team in the same organisation and project that `member` was
  // never added to — no `TeamMember` row, no `ProjectMember` row, and `member`
  // is not an organisation owner/admin, so `canPlaceChannelInTeam` has nothing
  // to grant standing on.
  const strangeTeam = await prisma.team.create({
    data: { name: 'Someone else\'s team', projectId: team.projectId },
  })

  const channelsBefore = await prisma.channel.count({ where: { teamId: strangeTeam.id } })

  const message = await refusal(
    runChannelCreateTool(context, {
      label: 'Trespassing room',
      projectId: team.projectId,
      teamId: strangeTeam.id,
    }),
  )
  // It is not the run's team, so it answers exactly as a missing team does
  // (docs/standards/team-model.md → "The team is the data boundary").
  assert.equal(message, 'That team does not belong to this organisation.')

  assert.equal(
    await prisma.channel.count({ where: { teamId: strangeTeam.id } }),
    channelsBefore,
  )
})

// A team has no page to link, so it keeps its teamId beside its name; the
// project it lands in is a link, and nothing tells the model what to do next.
runDatabaseTest('team_create names the team and links the project it is in', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))
  const context = buildContext(prisma, team, team.ownerId)

  const result = await runTeamCreateTool(context, { name: 'Campaigns', projectId: team.projectId })
  const created = await prisma.team.findFirstOrThrow({
    where: { name: 'Campaigns', projectId: team.projectId },
    select: { id: true },
  })
  const { name: projectName } = await prisma.project.findUniqueOrThrow({
    where: { id: team.projectId },
    select: { name: true },
  })
  assert.equal(
    result.outputPreview,
    `Created team "Campaigns" (teamId=${created.id}) in [${projectName}](/projects/${team.projectId})\n`
    + 'You are its only member and its owner — nobody else was added.',
  )
})

// An organisation-wide team needs no project: it is built with its own, and
// everyone in the organisation is in it (docs/standards/team-model.md).
runDatabaseTest('team_create makes an organisation-wide team with everyone in the organisation in it', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))
  const context = buildContext(prisma, team, team.ownerId)

  const result = await runTeamCreateTool(context, { name: 'Everyone', organizationWide: true })
  const created = await prisma.team.findFirstOrThrow({
    where: { name: 'Everyone', organizationWide: true, projects: { some: { organizationId: team.organizationId } } },
    select: { id: true, members: { select: { role: true, userId: true } } },
  })
  assert.deepEqual(
    new Map(created.members.map((member) => [member.userId, member.role])),
    new Map([[team.ownerId, 'owner'], [team.memberId, 'member']]),
  )
  assert.match(result.outputPreview, /^Created organisation-wide team "Everyone"/)
  assert.match(result.outputPreview, /Everyone in the organisation is in it/)
})

runDatabaseTest('team_create refuses a cross-organisation projectId', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))
  const context = buildContext(prisma, team, team.ownerId)

  const message = await refusal(
    runTeamCreateTool(context, {
      name: 'Campaigns',
      projectId: team.otherProjectId,
    }),
  )
  assert.match(message, /Project not found/)
  assert.equal(
    await prisma.team.count({ where: { projectId: team.otherProjectId } }),
    0,
  )
})

runDatabaseTest('project_list is scoped to the caller and their organisation', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))

  const ownerContext = buildContext(prisma, team, team.ownerId)
  const ownerProject = idFromLink(
    (await runProjectCreateTool(ownerContext, {
      name: 'Owner only',
      teamId: team.teamId,
    })).outputPreview,
    'projects',
  )

  // A project is created `public`, and a public project is readable by every
  // member of the organisation — the deliberate disclosure widening in
  // `docs/plans/2026-09-16-project-and-channel-visibility.md`. Membership is
  // what a PROTECTED project takes, so both halves are pinned here: the same
  // project is listed while public and gone once it is protected.
  const memberContext = buildContext(prisma, team, team.memberId)
  const asMemberWhilePublic = await runProjectListTool(memberContext, {})
  assert.ok(
    asMemberWhilePublic.outputPreview.includes(ownerProject),
    'a public project is listed for every member of the organisation',
  )

  await prisma.project.update({
    where: { id: ownerProject },
    data: { visibility: 'protected' },
  })
  const asMember = await runProjectListTool(memberContext, {})
  assert.ok(
    !asMember.outputPreview.includes(ownerProject),
    'a member never sees a PROTECTED project they do not belong to',
  )

  const asOwner = await runProjectListTool(ownerContext, {})
  assert.match(asOwner.outputPreview, new RegExp(`\\(/projects/${ownerProject}\\)`))
  assert.ok(
    !asOwner.outputPreview.includes(team.otherProjectId),
    'never another organisation',
  )
})
