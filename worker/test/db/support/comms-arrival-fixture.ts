import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { clearConnectors, registerConnector, sealSecret, type CommunicationsConnector } from '@nessie/comms-connect'
import { normalizeGmailMessage } from '@nessie/comms-google'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { executeCommsIncrementalSyncJob, executeCommsInitialSyncJob } from '../../../src/control/comms-sync.js'

export const SECRET = 'comms-arrival-fixture-secret'

export const seedCommsArrival = async (t: TestContext) => {
  const savedKeys = process.env.NESSIE_ENCRYPTION_KEY_RING
  const savedVersion = process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION
  const savedSecret = process.env.NESSIE_AUTH_SECRET
  process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify({ 'legacy-inline': SECRET })
  process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = 'legacy-inline'
  process.env.NESSIE_AUTH_SECRET = SECRET
  t.after(() => {
    for (const [key, value] of Object.entries({ NESSIE_ENCRYPTION_KEY_RING: savedKeys,
      NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: savedVersion, NESSIE_AUTH_SECRET: savedSecret })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mail-arrival-${randomUUID()}` } })
  const people = await Promise.all(['owner', 'colleague'].map((name) => prisma.user.create({
    data: { displayName: name, email: `${name}-${org.id}@example.test` },
  })))
  t.after(async () => {
    clearConnectors()
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${org.id}`)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    await prisma.$disconnect()
  })
  const owner = people[0]!
  const colleague = people[1]!
  await prisma.organizationMember.createMany({
    data: people.map((person) => ({ organizationId: org.id, userId: person.id, role: 'member' })),
  })
  const project = await prisma.project.create({ data: { name: 'Mail test', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Mail team', projectId: project.id } })
  await prisma.teamMember.createMany({ data: people.map((person) => ({ teamId: team.id, userId: person.id })) })
  const connection = await prisma.commsConnection.create({
    data: {
      organizationId: org.id,
      teamId: team.id,
      ownerUserId: owner.id,
      provider: 'google',
      initialSyncCompletedAt: new Date(),
      externalTenantId: owner.email,
      externalUserId: owner.email,
      grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      credential: { create: {
        accessTokenCiphertext: sealSecret(SECRET, 'fixture-access', 'comms.credential'),
        scopeHash: 'fixture',
      } },
    },
  })
  // A PA is one system-managed blueprint per organisation; each person's
  // private home and saved launch origin supply its effective user.
  const agent = await prisma.agent.create({
    data: {
      name: 'Mail assistant',
      organizationId: org.id,
      agentKind: 'personal_assistant',
      systemManaged: true,
      delegationMode: 'act_as_requesting_user',
      surfacePolicy: 'dm_only',
    },
  })
  await prisma.commsConnection.update({ where: { id: connection.id }, data: {
    mailAutomationSettings: { version: 1, teams: { [team.id]: { defaultAction: agent.id, folderActions: {},
      routingTriggerIds: {} } } },
  } })
  const createTrigger = async (userId: string, shared = false) => {
    const channel = await prisma.channel.create({
      data: {
        label: shared ? 'Shared' : 'Assistant',
        organizationId: org.id,
        projectId: project.id,
        teamId: team.id,
        type: shared ? 'standard' : 'dm',
        visibility: shared ? 'public' : 'private',
        ...(shared ? { slug: `shared-${randomUUID()}` }
          : { dmKey: `pa:${org.id}:${userId}:${team.id}`, systemChannelType: 'personal_assistant' }),
        members: { create: { userId } },
      },
    })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const config = {
      createdByUserId: userId,
      launchOrigin: { organizationId: org.id, projectId: project.id, teamId: team.id, userId },
      events: ['comms.email.received'],
      mailboxRouting: { accountId: connection.id, source: 'provider', teamId: team.id },
    }
    const trigger = await prisma.agentTrigger.create({
      data: { agentId: agent.id, targetChannelId: channel.id, targetThreadId: thread.id, type: 'event', config },
    })
    if (userId === owner.id && !shared) await prisma.commsConnection.update({ where: { id: connection.id }, data: {
      mailAutomationSettings: { version: 1, teams: { [team.id]: { defaultAction: agent.id, folderActions: {},
        routingTriggerIds: { [agent.id]: trigger.id } } } },
    } })
    return { trigger, agent, config, thread, channel }
  }
  const jobs = async () => {
    const rows = await prisma.$queryRaw<Array<{ payload: unknown }>>(Prisma.sql`
      SELECT payload FROM queue_jobs WHERE topic = 'trigger.event.dispatch'
        AND payload->'payload'->>'connectionId' = ${connection.id} ORDER BY enqueued_at`)
    return rows.map((row) => TriggerEventDispatchJobPayloadSchema.parse(row.payload))
  }
  const mail = (id: string, body: string) => normalizeGmailMessage(owner.email, {
    id,
    threadId: `thread-${id}`,
    internalDate: '1780000000000',
    payload: {
      mimeType: 'text/plain',
      headers: [{ name: 'From', value: 'customer@example.test' }, { name: 'Subject', value: 'Printer question' }],
      body: { data: Buffer.from(body).toString('base64url') },
    },
  })
  let automationEligible = true
  let placementFailure: Error | undefined
  let events = [mail('historic', 'Older mail')]
  const connector: CommunicationsConnector = {
    provider: 'google',
    connect: async () => { throw new Error('No live provider calls in this fixture') },
    refreshCredentials: async () => { throw new Error('No credential refresh in this fixture') },
    discoverResources: async () => [],
    runInitialSync: async () => ({ events, hasMore: false, checkpoint: { cursor: 'history' } }),
    runIncrementalSync: async () => ({ events, hasMore: false, checkpoint: { cursor: 'incremental' } }),
    processWebhook: async () => [],
    readMailAutomationPlacement: async () => {
      if (placementFailure) throw placementFailure
      return { folderIds: [automationEligible ? 'INBOX' : 'SPAM'], automationExcluded: !automationEligible }
    },
    renewSubscriptions: async () => [],
    disconnect: async () => undefined,
  }
  registerConnector('google', () => connector)
  const deps = { prisma, encryptionSecret: SECRET }
  return {
    prisma, org, team, owner, colleague, connection, createTrigger, jobs, mail,
    initial: async () => {
      const resource = await prisma.commsResource.create({ data: {
        connectionId: connection.id, resourceType: 'label', externalId: 'INBOX',
      } })
      return executeCommsInitialSyncJob(deps, { connectionId: connection.id, resourceId: resource.id })
    },
    incremental: () => executeCommsIncrementalSyncJob(deps, { connectionId: connection.id }),
    setAutomationEligibility: (eligible: boolean) => { automationEligible = eligible },
    setPlacementFailure: (failure: Error | undefined) => { placementFailure = failure },
    setEvents: (next: typeof events) => { events = next },
  }
}
