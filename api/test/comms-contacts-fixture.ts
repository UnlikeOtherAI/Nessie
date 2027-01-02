import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient, type CommsCrmProvider } from '@prisma/client'
import Fastify from 'fastify'
import { createPgSecretStore } from '@nessie/mcp-manage'
import type { AuthorizedActionContext, CommsCustomerSummary } from '@nessie/schemas'
import { createLivePersonDisplayResolver, resolveContactIdentity, type SenderFacts } from '@nessie/team-admin'

import { registerCommsContactRoutes } from '../src/routes/comms/contacts.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import type { RouteDeps } from '../src/routes/types.js'
import {
  CustomerProviderError,
  type CustomerProvider,
  type CustomerRecordMergeOutcome,
  type CustomerRecordUnmergeOutcome,
} from '@nessie/team-admin'
import type { resolveCrmRecordProvider } from '../src/services/comms/crm-records/resolution.js'

/**
 * One unbound organisation for the contact-identities suites
 * (docs/plans/2026-09-28-comms/contact-identities/delivery.md §4): team A
 * holds a manager of all its accounts and a responder on its mailbox; team B
 * is a team the manager cannot see. A stub CRM stands in for HubSpot and
 * DeepCRM alike and records every call; no live CRM is touched.
 */

export const TEST_EMBEDDING_MODEL = 'test-contact-names'
export const ORIGIN = 'https://app.example.test'
export const UOA_IDENTITY = { subject: 'uoa-viewer', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 }

export type StubCrm = {
  /** Records the CRM holds. */
  records: Map<string, CommsCustomerSummary>
  /** Records the caller may not read: `get` answers as DeepCRM's NOT_FOUND does. */
  hidden: Set<string>
  merge: CustomerRecordMergeOutcome | CustomerProviderError
  unmerge: CustomerRecordUnmergeOutcome | null | CustomerProviderError
  calls: Array<{ method: string; args: unknown }>
  provider: CustomerProvider
}

export const stubCrm = (): StubCrm => {
  const crm: Omit<StubCrm, 'provider'> = {
    records: new Map(),
    hidden: new Set(),
    merge: { state: 'done', ref: 'crm-merge-1' },
    unmerge: { state: 'restored' },
    calls: [],
  }
  const visible = () => [...crm.records.values()].filter((row) => !crm.hidden.has(row.key.recordId))
  const provider: CustomerProvider = {
    // A search matches the record's name, as a CRM's own search would find it.
    list: async (input) => {
      crm.calls.push({ method: 'list', args: input })
      const query = input.query?.toLocaleLowerCase()
      return {
        records: visible().filter((row) => !query || row.displayName.toLocaleLowerCase().includes(query)),
        nextCursor: null,
      }
    },
    get: async (recordId) => {
      crm.calls.push({ method: 'get', args: recordId })
      return crm.hidden.has(recordId) ? null : crm.records.get(recordId) ?? null
    },
    create: async () => { throw new Error('not used') },
    lifecycleStages: async () => ({ stages: [] }), lifecycleSummary: async () => ({ stages: [], total: 0 }),
    findByIdentity: async (input) => {
      crm.calls.push({ method: 'findByIdentity', args: input })
      return visible().filter((record) => (input.email && record.emails.includes(input.email))
        || (input.phone && record.phones.includes(input.phone)))
    },
    listByLifecycle: async () => ({ records: visible(), nextCursor: null, total: visible().length }),
    mergeRecords: async (input) => {
      crm.calls.push({ method: 'mergeRecords', args: input })
      if (crm.merge instanceof CustomerProviderError) throw crm.merge
      return crm.merge
    },
    unmergeRecords: async (input) => {
      crm.calls.push({ method: 'unmergeRecords', args: input })
      if (crm.unmerge instanceof CustomerProviderError) throw crm.unmerge
      return crm.unmerge
    },
  }
  return Object.assign(crm, { provider })
}

export const crmRecord = (
  provider: CommsCrmProvider,
  recordId: string,
  input: { displayName: string; emails?: string[]; phones?: string[]; lifecycle?: string },
): CommsCustomerSummary => ({
  key: { provider, orgId: 'crm-org', teamId: 'crm-team', recordId },
  displayName: input.displayName,
  ...(input.lifecycle ? { lifecycle: input.lifecycle } : {}),
  fetchedAt: new Date().toISOString(),
  emails: input.emails ?? [],
  phones: input.phones ?? [],
})

// The team each fixture person stands in — their one team — so an actor built
// from a person selects it (docs/standards/team-model.md).
const fixturePersonTeams = new Map<string, string>()

export const actorFor = (
  organizationId: string,
  userId: string,
  uoaIdentity?: typeof UOA_IDENTITY,
): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: ['member'] },
  tenant: { organizationId, teamId: fixturePersonTeams.get(userId) as never },
  actionContext: { requestId: randomUUID(), ...(uoaIdentity ? { uoaIdentity } : {}) },
})

type Endpoint = { id: string; teamId: string; externalAccountId: string; label: string }

export const seedContacts = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const user = (name: string) => prisma.user.create({
    data: { email: `contacts-${name}-${suffix}@example.test`, displayName: name },
  })
  const [manager, responder, outsider] = await Promise.all([user('Manager'), user('Responder'), user('Outsider')])
  const organization = await prisma.organization.create({ data: { name: `Contacts ${suffix}` } })
  await prisma.organizationMember.createMany({ data: [manager, responder, outsider].map((row) => ({
    organizationId: organization.id, userId: row.id, role: 'member' as const,
  })) })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Clients' } })
  const teamA = await prisma.team.create({ data: { projectId: project.id, name: 'Customer service' } })
  const teamB = await prisma.team.create({ data: { projectId: project.id, name: 'Sales' } })
  await prisma.teamMember.createMany({ data: [
    { teamId: teamA.id, userId: manager.id },
    { teamId: teamA.id, userId: responder.id },
    { teamId: teamB.id, userId: outsider.id },
  ] })
  for (const [userId, teamId] of [[manager.id, teamA.id], [responder.id, teamA.id], [outsider.id, teamB.id]]) {
    fixturePersonTeams.set(userId!, teamId!)
  }
  const endpoint = async (teamId: string, provider: 'email' | 'whatsapp' | 'instagram', label: string) => {
    const created = await prisma.commsEndpoint.create({ data: {
      organizationId: organization.id, teamId, provider, label,
      externalAccountId: `${label.replace(/\s/g, '-')}-${suffix}`, address: `${label.replace(/\s/g, '')}@example.test`,
    } })
    return { id: created.id, teamId, externalAccountId: created.externalAccountId, label }
  }
  const endpoints = {
    mail: await endpoint(teamA.id, 'email', 'Support mailbox'),
    chat: await endpoint(teamA.id, 'whatsapp', 'Support WhatsApp'),
    brandOne: await endpoint(teamA.id, 'instagram', 'Brand One Instagram'),
    brandTwo: await endpoint(teamA.id, 'instagram', 'Brand Two Instagram'),
    sales: await endpoint(teamB.id, 'email', 'Sales mailbox'),
  }
  await prisma.commsEndpointGrant.createMany({ data: [
    ...[endpoints.mail, endpoints.chat, endpoints.brandOne, endpoints.brandTwo].map((row) => ({
      endpointId: row.id, userId: manager.id, role: 'manager' as const, grantedByUserId: manager.id,
    })),
    { endpointId: endpoints.mail.id, userId: responder.id, role: 'responder' as const, grantedByUserId: manager.id },
    { endpointId: endpoints.sales.id, userId: outsider.id, role: 'manager' as const, grantedByUserId: manager.id },
  ] })
  let seenAt = Date.now() - 3_600_000

  /** One identity heard through an endpoint, with an open conversation that reached it. */
  const hear = async (at: Endpoint, facts: SenderFacts, names?: Parameters<typeof resolveContactIdentity>[4]) => {
    seenAt += 1000
    const identity = await prisma.$transaction((tx) => resolveContactIdentity(tx, {
      id: at.id, organizationId: organization.id, teamId: at.teamId, externalAccountId: at.externalAccountId,
    }, facts, new Date(seenAt), names ?? { embeddingModel: TEST_EMBEDDING_MODEL }))
    assert.ok(identity, 'the facts carry a key')
    const conversation = await prisma.commsConversation.create({ data: {
      organizationId: organization.id, topic: 'A question', state: 'needs_reply',
      oldestNeedsReplyAt: new Date(seenAt),
    } })
    await prisma.commsStream.create({ data: {
      endpointId: at.id, externalStreamId: randomUUID(), customerAddress: 'customer',
      identityId: identity.id, conversations: { create: { conversationId: conversation.id } },
    } })
    return { ...identity, conversationId: conversation.id }
  }

  const authority = (teamId: string, provider: CommsCrmProvider) => prisma.commsCrmAuthority.create({ data: {
    organizationId: organization.id, teamId, provider, connectionRef: `opaque-${provider}`,
    ...(provider === 'deepcrm' ? { objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails' } : {}),
  } })

  const link = (contactId: string, authorityId: string, providerRecordId: string) =>
    prisma.commsContactRecordLink.create({ data: {
      contactId, authorityId, providerRecordId, recordType: 'contacts', source: 'manual',
    } })

  return {
    organizationId: organization.id,
    teamA: teamA.id,
    teamB: teamB.id,
    manager, responder, outsider,
    endpoints,
    hear,
    authority,
    link,
    cleanup: async () => {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs WHERE payload->>'organizationId' = ${organization.id}
      `)
      await prisma.salesRelationship.deleteMany({ where: { team: { project: { organizationId: organization.id } } } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [manager.id, responder.id, outsider.id] } } })
    },
  }
}

export type ContactsSeed = Awaited<ReturnType<typeof seedContacts>>

/** The contact and conversation routes over one stub CRM, acting as whoever `as` names. */
export const contactsApp = (prisma: PrismaClient, seed: ContactsSeed, crm: StubCrm = stubCrm(),
  resolveRecordProvider?: typeof resolveCrmRecordProvider) => {
  const app = Fastify()
  let current = actorFor(seed.organizationId, seed.manager.id)
  const deps = {
    personDisplays: createLivePersonDisplayResolver(),
    prisma,
    encryptionKeyRing: 'isolated-test-encryption-key',
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => current,
    requireUserActor: () => true,
    parseHeaderValue: (value: string | undefined) => value,
    isJsonContentType: () => true,
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    sharedModelClient: { embeddingModel: TEST_EMBEDDING_MODEL },
    mcpSecretStore: createPgSecretStore(prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' }),
  } as unknown as RouteDeps
  registerCommsContactRoutes(app, deps, { resolveProvider: async () => crm.provider,
    ...(resolveRecordProvider ? { resolveRecordProvider } : {}) })
  registerCustomerCommsConversationRoutes(app, deps)
  return {
    app,
    crm,
    as: (userId: string, uoaIdentity?: typeof UOA_IDENTITY) => {
      current = actorFor(seed.organizationId, userId, uoaIdentity)
    },
    get: (url: string) => app.inject({ method: 'GET', url }),
    send: (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => app.inject({
      method, url, headers: { origin: ORIGIN }, ...(payload === undefined ? {} : { payload }),
    }),
  }
}
