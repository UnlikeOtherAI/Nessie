import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { listCloudBrowserConnectionMetadata } from '@nessie/browser-cloud'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listMailboxConnectionsForUser } from '@nessie/team-admin'

import { visibleCommsTeamIds } from '../src/services/comms/access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Bound Clients require canonical UOA org/team bindings and fresh request roles;
 * projected local membership cannot substitute. Unbound local mailbox/browser
 * reach continues to use actual local membership (docs/standards/team-model.md).
 */
dbTest('bound Clients require live UOA membership while local mailboxes and browsers retain their scope', async () => {
  const prisma = new PrismaClient()
  const person = await prisma.user.create({
    data: { displayName: 'Everyone', email: `org-wide-${randomUUID()}@example.test` },
  })
  const organizations: string[] = []
  const team = async (organizationId: string, externalOrgId: string | null, externalTeamId?: string) => {
    const project = await prisma.project.create({ data: { name: 'Everyone', organizationId } })
    return (await prisma.team.create({
      data: { name: 'Everyone', organizationWide: true, projectId: project.id,
        ...(externalOrgId ? { externalOrgId, externalTeamId } : {}) },
    })).id
  }
  try {
    // A UOA-bound organisation: the projected row alone cannot admit Clients.
    const externalOrgId = `uoa-${randomUUID()}`
    const uoa = await prisma.organization.create({ data: { externalOrgId, name: `uoa ${randomUUID()}` } })
    organizations.push(uoa.id)
    await prisma.organizationMember.create({ data: { organizationId: uoa.id, role: 'member', userId: person.id } })
    const externalTeamId = randomUUID()
    const uoaTeam = await team(uoa.id, externalOrgId, externalTeamId)
    const actor = {
      actionContext: { requestId: randomUUID(), uoaTeamRoles: {} },
      actor: { actorId: person.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: uoa.id, teamId: uoaTeam },
    } as unknown as AuthorizedActionContext
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [], 'no row, no Clients')
    await prisma.teamMember.create({ data: { teamId: uoaTeam, userId: person.id } })
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [], 'a projected row without live role still refuses')
    actor.actionContext.uoaTeamRoles = { [externalTeamId]: 'member' }
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [uoaTeam], 'canonical live membership admits')
    await prisma.teamMember.deleteMany({ where: { teamId: uoaTeam, userId: person.id } })
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [uoaTeam], 'bound access does not need a local copy')
    actor.actionContext.uoaTeamRoles = {}
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [], 'live revocation refuses again')

    // A local organisation: shared mailbox and team browser account.
    const local = await prisma.organization.create({ data: { name: `local ${randomUUID()}` } })
    organizations.push(local.id)
    await prisma.organizationMember.create({ data: { organizationId: local.id, role: 'member', userId: person.id } })
    const localTeam = await team(local.id, null)
    await prisma.teamMember.create({ data: { teamId: localTeam, userId: person.id } })
    const mailbox = await prisma.mailboxConnection.create({
      data: {
        address: `shared-${randomUUID().slice(0, 8)}@example.test`, imapHost: 'imap.example.test', imapPort: 993,
        label: 'Everyone', organizationId: local.id, smtpHost: 'smtp.example.test', smtpPort: 587,
        teamId: localTeam, username: 'everyone',
      },
    })
    const listed = await listMailboxConnectionsForUser(prisma, {
      actor: { role: 'member', teamId: localTeam, userId: person.id },
      organizationId: local.id,
    })
    assert.deepEqual(listed.map((row) => row.id), [mailbox.id])
    const browser = await prisma.cloudBrowserConnection.create({
      data: {
        apiKeyRef: `ref-${randomUUID()}`, createdByUserId: person.id, organizationId: local.id,
        scope: 'team', teamId: localTeam,
      },
    })
    const browsers = await listCloudBrowserConnectionMetadata(prisma, {
      organizationId: local.id, teamId: localTeam, userId: person.id,
    })
    assert.equal(browsers.some(row => row.id === browser.id), false, 'legacy team browser keys are retired')
    assert.ok(browsers.every(row => row.scope === 'platform'), 'only central browser availability is disclosed')
  } finally {
    for (const id of organizations) {
      await prisma.organization.delete({ where: { id } }).catch(() => undefined)
    }
    await prisma.user.delete({ where: { id: person.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
