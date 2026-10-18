import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import { AGENT_DESIGNER_BLUEPRINT, ensureGlobalAgentBootstrap } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

export type Seed = {
  authorities: Map<string, AuthorizedActionContext>
  agentId: string
  homeChannelId: string
  memberId: string
  organizationId: string
  otherOrganizationId: string
  otherProjectId: string
  ownerId: string
  projectId: string
  teamId: string
}

export const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `designer-owner-${suffix}@example.test` },
  })
  const member = await prisma.user.create({
    data: { displayName: 'Member', email: `designer-member-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({
    data: { name: `designer-structure-${suffix}` },
  })
  const otherOrganization = await prisma.organization.create({
    data: { name: `designer-foreign-${suffix}` },
  })
  const otherProject = await prisma.project.create({
    data: { name: 'Foreign', organizationId: otherOrganization.id },
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'owner', userId: owner.id },
      { organizationId: organization.id, role: 'member', userId: member.id },
    ],
  })
  const project = await prisma.project.create({
    data: { name: `designer-home-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `designer-home-team-${suffix}`, projectId: project.id },
  })
  // `canPlaceChannelInTeam` (packages/team-admin/src/channel-create.ts) now
  // requires a `TeamMember`/`ProjectMember` row (or org owner/admin) before a
  // channel can land in a team — `member` needs standing here for the
  // "channel_create mirrors its route" case below to still exercise a success.
  await prisma.teamMember.createMany({
    data: [
      { role: 'owner', teamId: team.id, userId: owner.id },
      { role: 'member', teamId: team.id, userId: member.id },
    ],
  })

  // The real home DM: `system_agent`, the `gagent:` dmKey, the blueprint's own
  // agent row — the surface every identity-delegated tool call arrives on.
  const bootstrap = await ensureGlobalAgentBootstrap(prisma, {
    blueprint: AGENT_DESIGNER_BLUEPRINT,
    organizationId: organization.id,
    teamId: team.id,
    userId: owner.id,
  })

  const authorities = new Map<string, AuthorizedActionContext>()
  for (const person of [owner, member]) {
    authorities.set(person.id, await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
      actor: { actorId: person.id, actorType: 'user', roles: [] },
      tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
      actionContext: { requestId: randomUUID(), effectiveUserId: person.id, teamId: team.id },
    })))
  }
  return {
    authorities,
    agentId: bootstrap.agentId,
    homeChannelId: bootstrap.channelId,
    memberId: member.id,
    organizationId: organization.id,
    otherOrganizationId: otherOrganization.id,
    otherProjectId: otherProject.id,
    ownerId: owner.id,
    projectId: project.id,
    teamId: team.id,
  }
}

export const cleanup = async (prisma: PrismaClient, team: Seed): Promise<void> => {
  await prisma.organization.deleteMany({
    where: { id: { in: [team.organizationId, team.otherOrganizationId] } },
  })
  await prisma.user.deleteMany({
    where: { id: { in: [team.memberId, team.ownerId] } },
  })
}

export const buildContext = (
  prisma: PrismaClient,
  team: Seed,
  actingUserId: string,
): BuiltinToolRuntimeContext =>
  ({
    actorContext: team.authorities.get(actingUserId),
    agentId: team.agentId,
    agentKind: 'shared',
    channel: {
      id: team.homeChannelId,
      organizationId: team.organizationId,
      systemChannelType: 'system_agent',
    },
    ledgerIdentity: null,
    prisma,
    realtimeTransport: {} as BuiltinToolRuntimeContext['realtimeTransport'],
    run: {
      id: randomUUID(),
      interactive: true,
      messageId: randomUUID(),
      threadId: randomUUID(),
    },
    toolCallId: randomUUID(),
  }) as unknown as BuiltinToolRuntimeContext

export const idFrom = (output: string, key: string): string => {
  const match = new RegExp(`${key}=([0-9a-f-]{36})`).exec(output)
  assert.ok(match, `expected a ${key} in:\n${output}`)
  return match[1] as string
}

// Where the Designer is told to read an id: the last path segment of a
// markdown link its tool returned, e.g. `[Marketing](/projects/<id>)`.
export const idFromLink = (output: string, path: string): string => {
  const match = new RegExp(`\\]\\(/${path}/([0-9a-f-]{36})\\)`).exec(output)
  assert.ok(match, `expected a /${path}/… link in:\n${output}`)
  return match[1] as string
}

export const refusal = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected the tool to refuse')
}
