import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, privateAgentHomeKey } from '@nessie/schemas'
import { BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'
import { createCanonicalUoaAuthorityFixture } from './canonical-uoa-authority.js'
import { createUoaIdentityDirectory } from '../../src/services/uoa-identity-directory.js'

export const browserSessionAuthorityFixture = async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const people = []
  for (const name of ['Owner', 'Recipient']) {
    const id = randomUUID()
    await prisma.user.create({ data: { id, uoaSub: 'uoa-' + id, email: null, displayName: null } })
    people.push({ id, name, email: id + '@example.test', role: 'member' as const, teamIds: [] as string[] })
  }
  const owner = people[0]!, recipient = people[1]!
  const makeTeam = async () => {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Fixture' } })
    const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
      externalTeamId: randomUUID(), name: null } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const agent = await prisma.agent.create({ data: { name: 'Private agent', organizationId: organization.id,
      projectId: project.id, teamId: team.id, visibility: 'private', ownerUserId: owner.id,
      toolPolicy: { [BROWSER_OPEN_TOOL_ID]: true } } })
    const channel = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
      teamId: team.id, type: 'dm', visibility: 'private', label: 'Private home',
      dmKey: privateAgentHomeKey({ organizationId: organization.id, agentId: agent.id, ownerUserId: owner.id }),
      members: { create: { userId: owner.id } } } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id, principalUserId: null } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const keys = generateKeyPairSync('ed25519')
    const executor = await prisma.executor.create({ data: { organizationId: organization.id, projectId: project.id,
      pairingTeamId: team.externalTeamId, pairingOwnerUserId: owner.id, scopeKind: 'private', label: 'Fixture computer',
      status: 'online', activeConnectionEpoch: 1, lastSeenAt: new Date(),
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
      privateAssignments: { create: { principalKind: 'user', userId: owner.id, role: 'admin' } } } })
    return { ...team, agentId: agent.id, threadId: thread.id, channelId: channel.id, executorId: executor.id, keys }
  }
  const team = await makeTeam(), otherTeam = await makeTeam()
  for (const person of people) person.teamIds.push(team.externalTeamId!, otherTeam.externalTeamId!)
  const authority = await createCanonicalUoaAuthorityFixture(prisma, { externalOrgId: organization.externalOrgId!,
    teams: [team, otherTeam].map(value => ({ externalTeamId: value.externalTeamId!, name: 'Canonical team' })) }, people)
  const actorFor = async (person = owner, selected = team) => {
    const prepared = await authority.prepare(AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: person.id }, tenant: { organizationId: organization.id, teamId: selected.id },
      actionContext: { requestId: 'browser-session-authority',
        uoaIdentity: authority.identityFor(person.id, selected.externalTeamId!) },
    }))
    if (!prepared.actorContext) throw new Error('Fixture authority refused')
    return prepared.actorContext
  }
  await prisma.cloudBrowserConnection.create({ data: { organizationId: organization.id,
    scope: 'user', userId: owner.id, createdByUserId: owner.id, apiKeyRef: 'synthetic-browser-key' } })
  return { prisma, organizationId: organization.id, owner, recipient, team, otherTeam, authority, actorFor,
    directory: createUoaIdentityDirectory({ rosterDeps: authority.deps }),
    close: async () => {
      await authority.close()
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: people.map(person => person.id) } } })
      await prisma.$disconnect()
    },
  }
}
