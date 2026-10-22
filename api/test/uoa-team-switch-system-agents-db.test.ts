import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { globalAgentHomeKey } from '@nessie/schemas'
import {
  listAgentsForUser,
  listGlobalAgentBlueprints,
} from '@nessie/team-admin'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'
import { materializeUoaTeam } from '../src/services/uoa-team-switch.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A person's first entry into an organisation is not always a login.
 *
 * A team switch, a brand-new team or organisation created in-app, an accepted
 * invitation and an adopted refresh drift all land through `materializeUoaTeam`,
 * and none of them is followed by the login that provisions Nessie's own
 * agents. A person who created a new team found it with no Personal Assistant
 * and no Agent Designer: the rows are per organisation, and nothing had ever
 * written them for the organisation they had just entered. Real rows, because
 * the ensures are three tables deep and a cast fake cannot see the CHECKs
 * that keep a system DM to exactly its member.
 *
 * Cleanup is scoped to this test's own user and organisation.
 */
dbTest('materializing a team in a fresh organisation provisions its system agents', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const userId = randomUUID()
  const uoaSub = `uoa-${userId}`
  const email = `switcher-${suffix}@example.test`
  const externalOrgId = `uoa-org-${suffix}`
  const externalTeamId = `ws-${suffix}`
  const user = await prisma.user.create({
    data: {
      id: userId, displayName: null, email: null,
      uoaSub,
    },
  })
  const bootstrapErrors: unknown[] = []
  let authority: Awaited<ReturnType<typeof createCanonicalUoaAuthorityFixture>> | undefined

  try {
    await materializeUoaTeam(prisma, {
      identity: {
        displayName: 'Switcher',
        email,
        externalSubject: uoaSub,
        team: {
          activeOrgId: externalOrgId,
          activeTeamId: externalTeamId,
          teamIds: [externalTeamId],
          orgRole: 'owner',
          teamRoles: { [externalTeamId]: 'admin' },
        },
        uoaTokenVersion: 1,
      },
      onSystemAgentsBootstrapError: (error) => bootstrapErrors.push(error),
      userId: user.id,
    })

    const organization = await prisma.organization.findUniqueOrThrow({
      where: { externalOrgId },
      select: { id: true },
    })
    assert.deepEqual(bootstrapErrors, [])

    // The organisation the switch landed in already holds the Personal
    // Assistant and every registered global agent — the same list the Agents
    // page's Global tab and the DM address book read.
    const team = await prisma.team.findFirstOrThrow({ where: { externalTeamId }, select: { id: true } })
    authority = await createCanonicalUoaAuthorityFixture(prisma, {
      externalOrgId, teams: [{ externalTeamId, name: 'Workspace' }],
    }, [{ id: user.id, name: 'Switcher', role: 'owner' }])
    const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
      tenant: { organizationId: organization.id, teamId: team.id },
      actionContext: { requestId: randomUUID(), uoaIdentity: authority.identityFor(user.id, externalTeamId) } }
    const prepared = await authority.prepare(actor)
    assert.equal(prepared.decision.status, 'allowed')
    assert.ok(prepared.actorContext)
    const agents = await listAgentsForUser(
      prisma, user.id, organization.id, team.id, false, true, prepared.actorContext)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)

    assert.ok(
      agents.some((agent) => agent.agentKind === 'personal_assistant' && agent.systemManaged),
      'the Personal Assistant exists in the new organisation',
    )
    for (const blueprint of listGlobalAgentBlueprints()) {
      assert.ok(
        agents.some((agent) => agent.systemSlug === blueprint.slug),
        `${blueprint.slug} exists in the new organisation`,
      )
    }

    // And each one is reachable by this person: their own home DM in this
    // team, with them as its only member.
    const paHome = await prisma.channel.findFirst({
      where: { dmKey: `pa:${organization.id}:${user.id}:${team.id}` },
      select: { members: { select: { userId: true } } },
    })
    assert.deepEqual(paHome?.members.map((member) => member.userId), [user.id])
    for (const blueprint of listGlobalAgentBlueprints()) {
      const home = await prisma.channel.findFirst({
        where: {
          dmKey: globalAgentHomeKey({
            organizationId: organization.id,
            slug: blueprint.slug,
            teamId: team.id,
            userId: user.id,
          }),
        },
        select: { members: { select: { userId: true } } },
      })
      assert.deepEqual(home?.members.map((member) => member.userId), [user.id], blueprint.slug)
    }

    // Idempotent: entering the same organisation again writes nothing new.
    await materializeUoaTeam(prisma, {
      identity: {
        displayName: 'Switcher',
        email,
        externalSubject: uoaSub,
        team: {
          activeOrgId: externalOrgId,
          activeTeamId: externalTeamId,
          teamIds: [externalTeamId],
          orgRole: 'owner',
          teamRoles: { [externalTeamId]: 'admin' },
        },
        uoaTokenVersion: 2,
      },
      onSystemAgentsBootstrapError: (error) => bootstrapErrors.push(error),
      userId: user.id,
    })
    assert.deepEqual(bootstrapErrors, [])
    const systemAgentCount = await prisma.agent.count({
      where: { organizationId: organization.id, systemManaged: true },
    })
    assert.equal(systemAgentCount, 1 + listGlobalAgentBlueprints().length)
  } finally {
    await authority?.close()
    await prisma.organization.deleteMany({ where: { externalOrgId } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
