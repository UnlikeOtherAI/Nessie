import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { NESSIE_RECRUIT_ACCESS_TOOLS, type AuthorizedActionContext } from '@nessie/schemas'
import { NessieRecruitError, readNessieRecruitSetup, type NessieRecruitSetupDeps } from '@nessie/team-admin'

import { grantConfirmedRecruitAccess, setNessieRecruitAccess } from '../src/services/nessie-recruit-access.js'

/**
 * The access a hired recruit's job needs (docs/standards/nessie-recruits.md →
 * "Access"), granted and taken away through the writers the hand path uses,
 * as the person pressing: an organisation admin gives everything Basil's job
 * needs; the member who added it gives its lists and nothing an admin alone
 * may give; another member gives nothing; an access the job does not need and
 * an agent of another team are refused as absent. Every change is audited.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const NO_DEPS: NessieRecruitSetupDeps = {
  clientRecords: async () => ({ canConnect: false, connected: false }),
  research: async () => ({ available: false, done: false }),
}

const refusedAs = (code: string) => (error: unknown) => error instanceof NessieRecruitError && error.code === code

dbTest('a recruit’s access is granted only by someone who could grant it by hand, and audited', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `recruit-access-${randomUUID()}` } })
  const organizationId = organization.id
  const userIds: string[] = []
  try {
    const makeTeam = async (name: string) => {
      const project = await prisma.project.create({ data: { name, organizationId } })
      const team = await prisma.team.create({ data: { name, projectId: project.id } })
      await prisma.project.update({ data: { teamId: team.id }, where: { id: project.id } })
      return team
    }
    const home = await makeTeam('Carters')
    const other = await makeTeam('Elsewhere')
    const person = async (role: 'admin' | 'member', teamIds: string[]) => {
      const user = await prisma.user.create({ data: { displayName: role, email: `${randomUUID()}@example.test` } })
      userIds.push(user.id)
      await prisma.organizationMember.create({ data: { organizationId, role, userId: user.id } })
      await prisma.teamMember.createMany({ data: teamIds.map((teamId) => ({ role, teamId, userId: user.id })) })
      return user
    }
    const parent = await person('admin', [home.id, other.id])
    const adder = await person('member', [home.id])
    const grandad = await person('member', [home.id])
    const basil = await prisma.agent.create({ data: {
      name: 'Basil', organizationId, ownerUserId: adder.id, recruitKey: 'basil', teamId: home.id,
      toolPolicy: {}, visibility: 'team',
    } })
    // In the family chat, so every member of the team can reach it.
    const familyChat = await prisma.channel.create({ data: {
      label: 'Family', organizationId, projectId: home.projectId, slug: `family-${randomUUID()}`, teamId: home.id,
      type: 'standard', visibility: 'public',
    } })
    await prisma.agentBinding.create({ data: { agentId: basil.id, channelId: familyChat.id } })
    const elsewhere = await prisma.agent.create({ data: {
      name: 'Basil', organizationId, ownerUserId: parent.id, recruitKey: 'basil', teamId: other.id,
      toolPolicy: {}, visibility: 'team',
    } })

    const admission = createUoaHumanAdmission(prisma)
    const actorFor = async (userId: string, role: string, teamId = home.id): Promise<AuthorizedActionContext> => {
      const actor: AuthorizedActionContext = {
        actionContext: { requestId: randomUUID() },
        actor: { actorId: userId, actorType: 'user', roles: [role] },
        tenant: { organizationId, projectId: null, teamId },
      } as AuthorizedActionContext
      const prepared = await prepareActorHumanAuthority(admission, actor)
      assert.equal(prepared.decision.status, 'allowed')
      return prepared.actorContext ?? actor
    }
    const deps = { humanAuthority: undefined, prisma }
    const policy = async () => (await prisma.agent.findUniqueOrThrow({ where: { id: basil.id } })).toolPolicy as
      Record<string, boolean>
    const held = (current: Record<string, boolean>, access: keyof typeof NESSIE_RECRUIT_ACCESS_TOOLS) =>
      NESSIE_RECRUIT_ACCESS_TOOLS[access].every((toolId) => current[toolId] === true)

    // The member who added Basil confirms everything it lists: only the lists are theirs to give.
    const adderActor = await actorFor(adder.id, 'member')
    await grantConfirmedRecruitAccess(deps, adderActor,
      { access: ['lists', 'calendar_read', 'browser'], agentId: basil.id })
    let current = await policy()
    assert.equal(held(current, 'lists'), true, 'the adder may give the lists, as the Access tab would let them')
    assert.equal(current.calendar_events_list, undefined, 'a calendar is an admin’s to give')
    assert.equal(current.browser_open, undefined, 'the browser is an admin’s to give')
    const asAdder = await readNessieRecruitSetup(prisma, NO_DEPS, adderActor, basil.id)
    assert.deepEqual(asAdder.items.filter((item) => item.kind === 'access'), [
      { access: 'lists', canAct: true, done: true, kind: 'access' },
      { access: 'calendar_read', canAct: false, done: false, kind: 'access' },
      { access: 'browser', canAct: false, done: false, kind: 'access' },
    ])
    await assert.rejects(setNessieRecruitAccess(deps, adderActor, { access: 'browser', agentId: basil.id,
      enabled: true }), refusedAs('RECRUIT_ACCESS_REFUSED'))

    // Another member, who neither owns it nor administers the team, gives nothing.
    const grandadActor = await actorFor(grandad.id, 'member')
    await assert.rejects(setNessieRecruitAccess(deps, grandadActor, { access: 'lists', agentId: basil.id,
      enabled: false }), refusedAs('RECRUIT_ACCESS_REFUSED'))
    assert.equal(held(await policy(), 'lists'), true, 'a refused change writes nothing')

    // A parent (an organisation admin) gives the rest, and may take one away and give it back.
    const parentActor = await actorFor(parent.id, 'admin')
    await setNessieRecruitAccess(deps, parentActor, { access: 'calendar_read', agentId: basil.id, enabled: true })
    await setNessieRecruitAccess(deps, parentActor, { access: 'browser', agentId: basil.id, enabled: true })
    current = await policy()
    assert.equal(held(current, 'calendar_read') && held(current, 'browser') && held(current, 'lists'), true)
    await setNessieRecruitAccess(deps, parentActor, { access: 'browser', agentId: basil.id, enabled: false })
    assert.notEqual((await policy()).browser_open, true, 'taken away: an explicit grant off is no allow at all')
    await setNessieRecruitAccess(deps, parentActor, { access: 'browser', agentId: basil.id, enabled: true })
    assert.equal((await policy()).browser_open, true, 'given back')

    // An access Basil's job does not need has no row to grant.
    await assert.rejects(setNessieRecruitAccess(deps, parentActor, { access: 'email_read', agentId: basil.id,
      enabled: true }), refusedAs('RECRUIT_ACCESS_NOT_DECLARED'))
    assert.equal((await policy()).gmail_search, undefined)
    // Another team's Basil is not reachable from this team, even for an admin of both.
    await assert.rejects(setNessieRecruitAccess(deps, parentActor, { access: 'lists', agentId: elsewhere.id,
      enabled: true }), refusedAs('AGENT_NOT_FOUND'))

    const audit = await prisma.auditLog.findMany({
      orderBy: { createdAt: 'asc' },
      select: { action: true, actorId: true, metadata: true },
      where: { organizationId, resourceId: basil.id },
    })
    assert.deepEqual(audit.map((row) => [row.action, row.actorId, (row.metadata as { recruitAccess?: string })
      .recruitAccess, (row.metadata as { enabled?: boolean }).enabled]), [
      ['agent.tool_policy.batch_set', adder.id, 'lists', true],
      ['agent.tool_policy.batch_set', parent.id, 'calendar_read', true],
      ['agent.tool_policy.batch_set', parent.id, 'browser', true],
      ['agent.tool_policy.batch_set', parent.id, 'browser', false],
      ['agent.tool_policy.batch_set', parent.id, 'browser', true],
    ], 'one entry per change, naming the person who made it')
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
