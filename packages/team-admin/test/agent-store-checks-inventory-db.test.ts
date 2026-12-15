import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { buildPrivateIdentifierInventory, matchIdentifiers } from '../src/index.js'
import { createMember, createOrganization, createTeam, dbTest, removeTenants } from './agent-store-db-fixture.js'

/**
 * The private-identifier inventory read from Postgres
 * (docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md → "2 — The
 * private-identifier inventory"): every structured source the plan names, one
 * organisation's only, with the agent being published and Nessie's built-in
 * agents left out. Everything here is this suite's own rows.
 */

const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

dbTest('the inventory reads every source the plan names, for its organisation alone', async () => {
  const suffix = randomUUID().slice(0, 8)
  const organization = await createOrganization(prisma, 'inventory')
  const other = await createOrganization(prisma, 'inventory-other')
  const userIds: string[] = []
  try {
    const team = await createTeam(prisma, organization.id, `Platform Crew ${suffix}`)
    const member = await createMember(prisma, organization.id, 'member', [team.id])
    userIds.push(member.id)
    const stranger = await createMember(prisma, other.id, 'member', [])
    userIds.push(stranger.id)
    await prisma.user.update({ where: { id: member.id }, data: { displayName: `Zdeňka Horáková${suffix}` } })
    const project = await prisma.project.create({ data: { name: `Atlas${suffix}`, organizationId: organization.id, teamId: team.id } })
    const channel = await prisma.channel.create({
      data: { label: `Escalations${suffix}`, slug: `escalations-${suffix}`,
        organizationId: organization.id, projectId: project.id, teamId: team.id },
    })
    const agent = (name: string, extra: Record<string, unknown> = {}) => prisma.agent.create({
      data: { name, organizationId: organization.id, teamId: team.id, visibility: 'team', ...extra },
    })
    const source = await agent(`Published Desk ${suffix}`)
    const sibling = await agent(`Orbit${suffix}`)
    await agent(`Built In Helper ${suffix}`, { systemManaged: true })
    await prisma.agentMailbox.create({
      data: { address: `orbit-${suffix}@agents.example.test`, agentId: sibling.id, channelId: channel.id,
        organizationId: organization.id, teamId: team.id },
    })
    await prisma.mailboxConnection.create({
      data: {
        address: `sales-${suffix}@crew-${suffix}.example`, imapHost: 'imap.example.test', imapPort: 993, label: 'Sales',
        organizationId: organization.id, smtpHost: 'smtp.example.test', smtpPort: 465, teamId: team.id, username: 'sales',
      },
    })
    await prisma.commsEndpoint.create({
      data: {
        address: `hello-${suffix}@bakery.example`, externalAccountId: `endpoint-${suffix}`, label: `Corner Bakery ${suffix}`,
        organizationId: organization.id, provider: 'email', teamId: team.id,
      },
    })

    const asked: Array<string | null> = []
    const inventory = await buildPrivateIdentifierInventory(
      prisma,
      { organizationId: organization.id, sourceAgentId: source.id },
      {
        readOrganizationHostLabel: async ({ externalOrgId }) => {
          asked.push(externalOrgId)
          return `crew-${suffix}`
        },
      },
    )
    const classOf = (text: string) => inventory.entries.find((entry) => entry.text === text)?.class
    assert.deepEqual(asked, [null])
    assert.equal(classOf(organization.name), 'exact')
    assert.equal(classOf(`crew-${suffix}`), 'exact', 'the tenant host label')
    assert.equal(classOf(`Zdeňka Horáková${suffix}`), 'exact')
    assert.equal(classOf(member.email.toLowerCase()), 'exact')
    assert.equal(classOf('Zdeňka'), 'possible')
    assert.equal(classOf(`Platform Crew ${suffix}`), 'exact')
    assert.equal(classOf(`Atlas${suffix}`), 'possible')
    assert.equal(classOf(`Escalations${suffix}`), 'possible')
    assert.equal(classOf(`orbit-${suffix}@agents.example.test`), 'exact')
    assert.equal(classOf(`sales-${suffix}@crew-${suffix}.example`), 'exact')
    assert.equal(classOf(`crew-${suffix}.example`), 'exact')
    assert.equal(classOf(`Corner Bakery ${suffix}`), 'exact')
    assert.equal(classOf(`hello-${suffix}@bakery.example`), 'exact')
    assert.equal(classOf(`Orbit${suffix}`), 'possible')
    assert.equal(classOf(`Published Desk ${suffix}`), undefined, 'the agent being published is not its own leak')
    assert.equal(classOf(`Built In Helper ${suffix}`), undefined, 'a built-in agent\'s name is Nessie\'s')
    assert.equal(classOf(stranger.email.toLowerCase()), undefined, 'another organisation\'s people are not this one\'s')

    const text = `Ask Zdeňka Horáková${suffix} in Escalations${suffix}; Orbit${suffix} files it.`
    assert.deepEqual(matchIdentifiers(text, inventory).map((match) => match.identifier.class), ['exact', 'possible', 'possible'])
  } finally {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: organization.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: organization.id } })
    await prisma.mailboxConnection.deleteMany({ where: { organizationId: organization.id } })
    await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
    await removeTenants(prisma, [organization.id, other.id], userIds)
  }
})
