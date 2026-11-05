import Fastify from 'fastify'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { createUoaHumanAdmission, prepareActorHumanAuthority, type FileService } from '@nessie/runtime'
import { createLivePersonDisplayResolver, prepareClientsOutbox, OUTBOX_INCLUDE,
  type ConnectedMailDeps } from '@nessie/team-admin'
import { registerClientsOutboxRoutes } from '../src/routes/clients-outbox.js'
import type { RouteDeps } from '../src/routes/types.js'
import { actor, enableCommsMonitor, withFixture, type CommsFixture } from './comms-fixture.js'
import { createOutboxSmsFixture } from './outbox-sms-fixture.js'

export const OUTBOX_ORIGIN = 'http://localhost:5467'
const encryption = 'outbox-isolated-fixture-key'

export const createOutboxFixture = async (f: CommsFixture, withSms = false) => {
  const sms = withSms ? await createOutboxSmsFixture(f) : null
  await enableCommsMonitor(f)
  await f.prisma.commsEndpoint.update({ where: { id: f.endpointId }, data: { status: 'active' } })
  await f.prisma.mailboxConnectionCredential.create({ data: { connectionId: f.mailboxId,
    secretCiphertext: sealSecret(encryption, 'synthetic-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } })
  const team = await f.prisma.team.findUniqueOrThrow({ where: { id: f.teamId } })
  const channel = await f.prisma.channel.create({ data: { organizationId: f.organizationId,
    projectId: team.projectId, teamId: f.teamId, label: 'Sales', slug: 'sales', visibility: 'private', type: 'standard' } })
  await f.prisma.channelMember.create({ data: { channelId: channel.id, userId: f.memberId } })
  const agent = await f.prisma.agent.create({ data: { organizationId: f.organizationId, teamId: f.teamId,
    name: 'Rush Sales', agentKind: 'shared', visibility: 'team' } })
  await f.prisma.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id, agentId: agent.id,
    title: 'Introductions' } })
  const admission = createUoaHumanAdmission(f.prisma)
  const admit = async (userId: string, teamId = f.teamId) => {
    const prepared = await prepareActorHumanAuthority(admission, actor(f.organizationId, userId, teamId))
    if (!prepared.actorContext) throw new Error('The fixture person could not be admitted')
    return prepared.actorContext
  }
  let current = await admit(f.memberId)
  const sent: Parameters<NonNullable<ConnectedMailDeps['sendMailbox']>>[1][] = []
  const transport = { send: (async (_endpoint,
    mail) => { sent.push(mail) }) as NonNullable<ConnectedMailDeps['sendMailbox']> }
  const deps = { prisma: f.prisma, personDisplays: createLivePersonDisplayResolver(), humanAuthority: admission,
    requireActorContext: () => current, requireUserActor: () => true, encryptionKeyRing: encryption,
    authSecret: 'outbox-test-thread-signing', fileService: {} as FileService,
    sendMailbox: (...args: Parameters<NonNullable<ConnectedMailDeps['sendMailbox']>>) => transport.send(...args),
    ...(sms ? { smsPrepaidAuthority: async () => sms.prepaid } : {}),
    parseHeaderValue: (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value,
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      String(request.headers['content-type'] ?? '').startsWith('application/json'),
    allowedCorsOrigins: new Set([OUTBOX_ORIGIN, OUTBOX_ORIGIN.replace('localhost', '127.0.0.1')]),
    config: { mode: 'local' },
  } as unknown as RouteDeps & { sendMailbox: NonNullable<ConnectedMailDeps['sendMailbox']> }
  const app = Fastify()
  registerClientsOutboxRoutes(app, deps, sms?.runtime ?? null)
  const scope = { organizationId: f.organizationId, teamId: f.teamId, userId: f.memberId }
  const input = (key: string) => ({ key, endpointId: f.endpointId, recipient: {
    name: 'Sarah Mills', business: key === 'crown' ? 'The Crown & Anchor' : 'The Plough',
      address: `${key}@example.test`,
  }, message: { subject: 'An invitation to a tasting', body: 'Hello Sarah, would you like to try our local ale?' },
  reason: 'They serve guest beers and asked about local suppliers.', findings: [], evidence: [] })
  const prepare = (keys = ['crown', 'plough'], requestId?: string) => prepareClientsOutbox(f.prisma, scope, {
    agentId: agent.id, threadId: thread.id, originKey: `outbox:${thread.id}`, title: 'Local pubs', requestId,
    endpointIds: [f.endpointId], items: keys.map(input),
  })
  const prepareSms = (keys = ['text'], requestId?: string) => {
    if (!sms) throw new Error('Enable the synthetic SMS fixture explicitly.')
    return prepareClientsOutbox(f.prisma, scope, { agentId: agent.id, threadId: thread.id,
      originKey: `outbox-sms:${thread.id}`, title: 'Tasting invitations by text', requestId,
      endpointIds: [sms.endpoint.id], items: keys.map(key => ({ key, endpointId: sms.endpoint.id,
        recipient: { name: 'Tom Hale', business: 'The Plough', address: '+447700900456' },
        message: { body: 'Would you like to join our tasting?' }, reason: 'They asked about local suppliers.',
        findings: [], evidence: [] })) })
  }
  const get = (path: string) => app.inject({ method: 'GET', url: '/api/comms/outbox' + path })
  const post = (id: string, action: string, body: object) => app.inject({ method: 'POST',
    url: `/api/comms/outbox/${id}/${action}`, payload: body, headers: { origin: OUTBOX_ORIGIN } })
  return { ...f, app, deps, agent, thread, channel, sms, current: () => current,
    sent, transport, prepare, prepareSms, input,
    get, post, as: async (userId: string, teamId?: string) => { current = await admit(userId, teamId) },
    items: (requestId: string) => f.prisma.clientsOutboxItem.findMany({ where: { requestId }, include: OUTBOX_INCLUDE,
      orderBy: { id: 'asc' } }),
    close: async () => {
      await app.close()
      const runs = await f.prisma.run.findMany({ where: { threadId: thread.id }, select: { id: true } })
      for (const run of runs) await f.prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'runId' = ${run.id}`
      await f.prisma.agent.delete({ where: { id: agent.id } })
      await sms?.cleanup()
    },
  }
}
export const withOutboxFixture = async (run: (f: Awaited<ReturnType<typeof createOutboxFixture>>) => Promise<void>,
  withSms = false) => {
  await withFixture(async base => {
    const f = await createOutboxFixture(base, withSms)
    try { await run(f) } finally { await f.close() }
  })
}
