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
  const suffix = randomUUID()
  const personSub = `subject-${suffix}`
  const person = await prisma.user.create({ data: { uoaSub: personSub } })
  const localPerson = await prisma.user.create({
    data: { displayName: 'Local person', email: `local-${suffix}@example.test` },
  })
  const organizations: string[] = []
  const team = async (organizationId: string, externalOrgId: string | null, externalTeamId?: string) => {
    const project = await prisma.project.create({ data: { name: externalOrgId ? null : 'Everyone', organizationId } })
    const row = await prisma.team.create({
      data: { name: externalOrgId ? null : 'Everyone', organizationWide: true, projectId: project.id,
        ...(externalOrgId ? { externalOrgId, externalTeamId } : {}) },
    })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: row.id } })
    return row.id
  }
  try {
    // A UOA-bound organisation: the projected row alone cannot admit Clients.
    const externalOrgId = `uoa-${randomUUID()}`
    const externalTeamId = `uoa-team-${suffix}`
    const uoa = await prisma.organization.create({ data: { externalOrgId, name: null } })
    organizations.push(uoa.id)
    await prisma.organizationPrincipal.create({
      data: { organizationId: uoa.id, userId: person.id, uoaSub: personSub },
    })
    await prisma.productAccountLink.create({ data: {
      organizationId: uoa.id, userId: person.id, productSlug: 'nessie', status: 'linked',
      uoaSub: personSub, uoaTokenVersion: 1, activeOrgId: externalOrgId,
      activeTeamId: externalTeamId,
    } })
    const uoaTeam = await team(uoa.id, externalOrgId, externalTeamId)
    const actor = {
      actionContext: { requestId: randomUUID(), uoaTeamRoles: {}, uoaIdentity: {
        organizationId: externalOrgId, subject: personSub, teamId: externalTeamId, tokenVersion: 1,
      } },
      actor: { actorId: person.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: uoa.id, teamId: uoaTeam },
    } as unknown as AuthorizedActionContext
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [], 'no row, no Clients')
    actor.actionContext.uoaTeamRoles = { [externalTeamId]: 'member' }
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [uoaTeam], 'canonical live membership admits')
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: uoa.id } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: uoaTeam } }), 0)
    actor.actionContext.uoaTeamRoles = {}
    assert.deepEqual(await visibleCommsTeamIds(prisma, actor), [], 'live revocation refuses again')

    // A local organisation: shared mailbox and team browser account.
    const local = await prisma.organization.create({ data: { name: `local ${randomUUID()}` } })
    organizations.push(local.id)
    await prisma.organizationMember.create({
      data: { organizationId: local.id, role: 'member', userId: localPerson.id },
    })
    await prisma.organizationPrincipal.create({
      data: { organizationId: local.id, userId: localPerson.id, uoaSub: null },
    })
    const localTeam = await team(local.id, null)
    await prisma.teamMember.create({ data: { teamId: localTeam, userId: localPerson.id } })
    const mailbox = await prisma.mailboxConnection.create({
      data: {
        address: `shared-${randomUUID().slice(0, 8)}@example.test`, imapHost: 'imap.example.test', imapPort: 993,
        label: 'Everyone', organizationId: local.id, smtpHost: 'smtp.example.test', smtpPort: 587,
        teamId: localTeam, username: 'everyone',
      },
    })
    const listed = await listMailboxConnectionsForUser(prisma, {
      actor: { role: 'member', teamId: localTeam, userId: localPerson.id },
      organizationId: local.id,
    })
    assert.deepEqual(listed.map((row) => row.id), [mailbox.id])
    const browser = await prisma.cloudBrowserConnection.create({
      data: {
        apiKeyRef: `ref-${randomUUID()}`, createdByUserId: localPerson.id, organizationId: local.id,
        scope: 'team', teamId: localTeam,
      },
    })
    const browsers = await listCloudBrowserConnectionMetadata(prisma, {
      organizationId: local.id, teamId: localTeam, userId: localPerson.id,
    })
    assert.deepEqual(browsers.map((row) => row.id), [browser.id])
  } finally {
    for (const id of organizations) {
      await prisma.organization.delete({ where: { id } }).catch(() => undefined)
    }
    await prisma.user.delete({ where: { id: person.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: localPerson.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
