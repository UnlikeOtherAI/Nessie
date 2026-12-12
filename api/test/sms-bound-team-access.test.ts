import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { visibleCommsTeamIds } from '../src/services/comms/access.js'

test('bound Clients visibility uses canonical org/team and live role without project or membership copies',
  { timeout: 30000 }, async () => {
  if (!process.env.DATABASE_URL) throw new Error('Bound SMS access requires dedicated DATABASE_URL')
  const prisma = new PrismaClient(), suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: 'Bound SMS visibility', externalOrgId: suffix } })
  const other = await prisma.organization.create({ data: { name: 'Irrelevant anchor owner' } })
  const project = await prisma.project.create({ data: { organizationId: other.id, name: 'Legacy wrong anchor' } })
  const user = await prisma.user.create({ data: { email: `sms-bound-${suffix}@example.test`, displayName: 'Fixture' } })
  const canonical = await prisma.team.create({ data: { projectId: project.id, externalOrgId: suffix,
    externalTeamId: randomUUID(), name: 'Canonical team' } })
  const copied = await prisma.team.create({ data: { projectId: project.id,
    organizationWide: true, name: 'Pre-existing local copy' } })
  await prisma.teamMember.create({ data: { teamId: copied.id, userId: user.id, role: 'admin' } })
  const actor = { actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: canonical.id },
    actionContext: { requestId: suffix, uoaTeamRoles: { [canonical.externalTeamId!]: 'member' } },
  } as unknown as AuthorizedActionContext
  try {
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [canonical.id],
      'Wrong/irrelevant local project must not hide the canonical live team')
    actor.actionContext.uoaTeamRoles = {}
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [], 'Org owner role cannot substitute for membership')
    actor.tenant.teamId = copied.id
    actor.actionContext.uoaTeamRoles = { [canonical.externalTeamId!]: 'member' }
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [], 'Local org-wide membership cannot admit bound history')
    actor.tenant.teamId = canonical.id
    await prisma.team.update({ where: { id: canonical.id }, data: { externalOrgId: randomUUID() } })
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [], 'Cross-org stable references cannot admit history')
  } finally {
    await prisma.team.deleteMany({ where: { id: { in: [canonical.id, copied.id] } } })
    await prisma.organization.deleteMany({ where: { id: { in: [org.id, other.id] } } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
