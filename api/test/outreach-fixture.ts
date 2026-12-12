import { randomUUID } from 'node:crypto'
import type test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createPgSecretStore } from '@nessie/mcp-manage'
import { createUoaHumanAdmission } from '@nessie/runtime'
import {
  OUTREACH_SEND_TOPIC,
  OutreachBatchReviewResultSchema,
  OutreachBatchSchema,
  type OutreachBatch,
  type OutreachBatchReviewResult,
  type CrmField,
  type CrmRecord,
  CrmFieldSchema,
} from '@nessie/schemas'
import {
  createLivePersonDisplayResolver,
  type CustomerRecord,
  type OutreachQuotePort,
  type OutreachTranslatePort,
} from '@nessie/team-admin'

import { registerCommsOutreachRoutes } from '../src/routes/comms/outreach.js'
import { createOutreachServices, type OutreachServiceOptions } from '../src/services/comms/outreach/create-services.js'
import type { RouteDeps } from '../src/routes/types.js'
import { actorFor, crmRecord, ORIGIN, seedContacts, stubCrm } from './comms-contacts-fixture.js'
import { CrmRecordError, type CrmRecordProvider } from '../src/services/comms/crm-records/provider.js'

/**
 * The outreach suites' world (docs/standards/outreach.md), on the contacts
 * fixture: team A's manager manages its mailbox and an SMS number, its
 * responder answers the mailbox, team B holds an outsider. A stub CRM, a
 * translator that writes what it was asked into the text, and an SMS price
 * that is counted, so nothing leaves the process.
 */

export const ROOT = '/api/v1/comms/outreach'

/** "[cs] Ahoj {{first_name}}": the language and the text, fields kept, so a test can see both. */
export const fakeTranslator = (calls: Array<{ sourceText: string; targetLanguage: string }>): OutreachTranslatePort =>
  async (input) => {
    calls.push(input)
    return { translatedText: `[${input.targetLanguage}] ${input.sourceText}` }
  }

export const outreachWorld = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const authority = await seed.authority(seed.teamA, 'deepcrm')
  const nativeFields: CrmField[] = [CrmFieldSchema.parse({ key: 'name', label: 'Name', type: 'personal_name',
    description: '', multiple: false, required: true, readOnly: false, custom: false, archivable: false,
    hasDefault: false, options: [] })]
  const nativeValues = new Map<string, Pick<CrmRecord, 'values' | 'redactedKeys'>>()
  const nativeCalls: Array<{ method: string; recordId?: string; userId?: string; teamId?: string }> = []
  const unsupportedNative = async (): Promise<never> => { throw new Error('Unexpected native mutation') }
  const nativeProvider: CrmRecordProvider = {
    schema: async () => ({ objectId: 'person', objectType: 'person', nameField: 'name',
      schemaVersion: '1', fields: nativeFields }),
    get: async (id) => {
      nativeCalls.push({ method: 'get', recordId: id })
      const summary = crm.records.get(id)
      if (!summary || crm.hidden.has(id)) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
      return { id, displayName: summary.displayName, version: '1',
        values: { name: { full: summary.displayName }, ...nativeValues.get(id)?.values },
        redactedKeys: nativeValues.get(id)?.redactedKeys ?? [] }
    },
    list: unsupportedNative, create: unsupportedNative, update: unsupportedNative,
    defineField: unsupportedNative, updateField: unsupportedNative, archiveField: unsupportedNative,
  }
  await seed.authority(seed.teamB, 'deepcrm')
  const sms = await prisma.commsEndpoint.create({ data: {
    address: '+420777000111', externalAccountId: `sms-${randomUUID()}`, label: 'Shop number',
    organizationId: seed.organizationId, provider: 'sms', status: 'active', teamId: seed.teamA,
  } })
  // Channels that are sending, as a connected mailbox or WhatsApp number is.
  await prisma.commsEndpoint.updateMany({ where: { organizationId: seed.organizationId }, data: { status: 'active' } })
  await prisma.commsEndpointGrant.createMany({ data: [
    { endpointId: sms.id, grantedByUserId: seed.manager.id, role: 'manager', userId: seed.manager.id },
    { endpointId: sms.id, grantedByUserId: seed.manager.id, role: 'responder', userId: seed.responder.id },
  ] })
  const translations: Array<{ sourceText: string; targetLanguage: string }> = []
  const quotes: Array<Parameters<OutreachQuotePort>[0]> = []
  const world = {
    /** The team's translation; null is a team with none set up. */
    translator: fakeTranslator(translations) as OutreachTranslatePort | null,
    /** The SMS price; null is a server that sends no texts. */
    quote: (async (input) => {
      quotes.push(input)
      const segments = input.recipients.reduce((sum, recipient) => sum + recipient.segments, 0)
      return { byCountry: [{ country: 'CZ', credits: segments * 0.5, recipients: input.recipients.length, segments }],
        credits: segments * 0.5, currency: 'EUR' }
    }) as OutreachQuotePort | null,
  }
  const options: OutreachServiceOptions = {
    audienceLimits: {},
    quoteFor: () => world.quote ?? undefined,
    resolveProvider: async () => crm.provider,
    resolveRecordProvider: async (input) => {
      nativeCalls.push({ method: 'resolve', userId: input.viewer.userId, teamId: input.authority.teamId })
      return nativeProvider
    },
    translatorFor: async () => world.translator ?? undefined,
  }

  const app = Fastify()
  let current = actorFor(seed.organizationId, seed.manager.id)
  const deps = {
    personDisplays: createLivePersonDisplayResolver(),
    prisma,
    humanAuthority: createUoaHumanAdmission(prisma),
    encryptionKeyRing: 'isolated-test-encryption-key',
    requireActorContext: () => current,
    requireUserActor: () => true,
    parseHeaderValue: (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value),
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      /^application\/json/i.test(String(request.headers['content-type'] ?? '')),
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local', model: {}, integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    ledgerIdentity: null,
    sharedModelClient: null,
    mcpSecretStore: createPgSecretStore(prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' }),
  } as unknown as RouteDeps
  registerCommsOutreachRoutes(app, deps, null, options)

  t.after(async () => {
    await app.close()
    const ids = (await prisma.outreachBatch.findMany({ where: { organizationId: seed.organizationId },
      select: { id: true } })).map((row) => row.id)
    // Scoped to this world's own batches: other suites share the queue table.
    if (ids.length > 0) {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs WHERE topic = ${OUTREACH_SEND_TOPIC} AND payload->>'batchId' IN (${Prisma.join(ids)})
      `)
    }
    await prisma.agent.deleteMany({ where: { organizationId: seed.organizationId } })
    await seed.cleanup()
    await prisma.$disconnect()
  })

  const get = (url: string) => app.inject({ method: 'GET', url })
  const send = (method: 'PATCH' | 'POST' | 'PUT', url: string, payload?: unknown) => app.inject({
    method, url, headers: { origin: ORIGIN }, ...(payload === undefined ? {} : { payload: payload as object }),
  })
  let clock = Date.now() - 86_400_000

  const helpers = {
    /** A person in the stub CRM. */
    person: (recordId: string, displayName: string, input: { emails?: string[]; phones?: string[];
      consent?: 'confirmed' | 'declined' | 'not_confirmed'; company?: string } = {}) => {
      const record: CustomerRecord = { ...crmRecord('deepcrm', recordId, { displayName,
        emails: input.emails ?? [`${recordId}@example.test`], phones: input.phones ?? [] }),
      ...(input.company ? { companyLabel: input.company } : {}),
      ...(input.consent ? { marketingConsent: { at: null, source: null, state: input.consent } } : {}) }
      crm.records.set(recordId, record)
    },
    /** A list with these records as members, in this order of joining. */
    list: async (name: string, recordIds: string[], teamId = seed.teamA) => {
      const list = await prisma.commsContactList.create({ data: { organizationId: seed.organizationId, teamId, name } })
      for (const providerRecordId of recordIds) {
        clock += 1000
        await prisma.commsContactListMember.create({ data: { addedAt: new Date(clock), authorityId: authority.id,
          listId: list.id, providerRecordId } })
      }
      return list
    },
    /** A Clients contact on this channel who prefers a language, as the contact page records it. */
    speaks: async (provider: 'email' | 'sms', address: string, language: string) => {
      const contact = await prisma.commsContact.create({ data: { organizationId: seed.organizationId,
        teamId: seed.teamA } })
      await prisma.commsContactIdentity.create({ data: { contactId: contact.id, firstSeenAt: new Date(),
        lastSeenAt: new Date(), organizationId: seed.organizationId, provider, senderKey: address,
        teamId: seed.teamA } })
      await prisma.commsContactLanguagePolicy.create({ data: { contactId: contact.id, languages: [language],
        preferredLanguage: language } })
      return contact
    },
    create: async (input: Record<string, unknown>): Promise<OutreachBatch> => {
      const response = await send('POST', `${ROOT}/batches`, { name: 'Saturday closure', purpose: 'service',
        ...input })
      if (response.statusCode !== 201) throw new Error(`batch not created: ${response.body}`)
      return OutreachBatchSchema.parse(response.json().data)
    },
    /** Asks for the review until the preview is there, as the admin does; every answer on the way is returned. */
    review: async (batchId: string, restart = false): Promise<OutreachBatchReviewResult[]> => {
      const answers: OutreachBatchReviewResult[] = []
      for (let turn = 0; turn < 50; turn += 1) {
        const response = await send('POST', `${ROOT}/batches/${batchId}/review`,
          restart && turn === 0 ? { restart: true } : {})
        if (response.statusCode !== 200) throw new Error(`review refused: ${response.body}`)
        const answer = OutreachBatchReviewResultSchema.parse(response.json().data)
        answers.push(answer)
        if (answer.preview || answer.batch.audienceProgress.state === 'ready') return answers
      }
      throw new Error('the review never finished')
    },
    batch: async (id: string): Promise<OutreachBatch> =>
      OutreachBatchSchema.parse((await get(`${ROOT}/batches/${id}`)).json().data),
    /** An agent of team A, to propose batches. */
    agent: () => prisma.agent.create({ data: { name: `Shop helper ${randomUUID().slice(0, 8)}`, organizationId: seed.organizationId,
      ownerUserId: seed.manager.id, teamId: seed.teamA, visibility: 'team' } as never, select: { id: true } }),
  }

  return {
    ...helpers,
    app,
    as: (userId: string) => { current = actorFor(seed.organizationId, userId) },
    actor: () => current,
    authority,
    crm,
    nativeFields,
    nativeValues,
    nativeCalls,
    nativeProvider,
    deps,
    get,
    options,
    prisma,
    quotes,
    seed,
    send,
    /** The services as the approval routes build them, over the same stub CRM and ports. */
    services: () => createOutreachServices(deps, { logger: { warn: () => undefined }, sms: null }, options),
    sms,
    translations,
    world,
  }
}

export type OutreachWorld = Awaited<ReturnType<typeof outreachWorld>>
