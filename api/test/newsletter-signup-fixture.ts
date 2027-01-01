import { randomInt, randomUUID } from 'node:crypto'
import type test from 'node:test'

import cors from '@fastify/cors'
import { solveChallenge } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'
import multipart from '@fastify/multipart'
import { Prisma, PrismaClient } from '@prisma/client'
import Fastify, { type FastifyServerOptions } from 'fastify'
import { rateLimitKeyHash } from '@nessie/db'
import { createPgSecretStore } from '@nessie/mcp-manage'
import {
  CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC,
  CONTACT_FORM_SUBMITTED_TOPIC,
  NEWSLETTER_CONSENT_WRITE_TOPIC,
  NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC,
  NewsletterSignupFormSchema,
  type CommsCustomerImportProperty,
  type NewsletterConsent,
  type NewsletterConsentState,
  type NewsletterSignupField,
  type NewsletterSignupForm,
} from '@nessie/schemas'
import { CustomerProviderError, issueNewsletterSignupToken, type CustomerProvider } from '@nessie/team-admin'

import { createApiCorsOptions } from '../src/lib/server-origin-policy.js'
import { registerCommsNewsletterRoutes } from '../src/routes/comms/newsletter.js'
import { commsAdminBaseUrl } from '../src/services/comms/oauth-config.js'
import { registerNewsletterPublicRoutes } from '../src/routes/newsletter-public.js'
import type { PublicFormRouteOptions } from '../src/routes/public-form-routes.js'
import type { RouteDeps } from '../src/routes/types.js'
import { issuePublicFormChallenge } from '../src/services/comms/public-forms/challenge.js'
import { createRateLimiter, type RateLimitRule } from '../src/services/rate-limit.js'
import { actorFor, crmRecord, ORIGIN, seedContacts, stubCrm } from './comms-contacts-fixture.js'

/**
 * The signup form suites' world (docs/standards/newsletter-signup-forms.md), on the contacts
 * fixture: team A with a manager and a responder,
 * team B with an outsider, a stub CRM whose properties, records and consent
 * the suite sets, the API's own CORS registration, and the real rate limiter
 * over Postgres. Nothing leaves the process.
 */

export const AUTH_SECRET = 'newsletter-signup-test-auth-secret'
export const API_ORIGIN = 'https://api.example.test'
export const ROOT = '/api/v1/comms/newsletter'
/** Where the hosted pages live: the admin this process would send people to. */
export const ADMIN = commsAdminBaseUrl({ mode: 'local' })
/** A site the snippet is pasted into. */
export const SITE = 'https://www.acme-coffee.test'

const property = (
  key: string, type: CommsCustomerImportProperty['type'], extra: Partial<CommsCustomerImportProperty> = {},
): CommsCustomerImportProperty => ({
  hasDefault: false, identity: null, isName: false, key, label: key[0]!.toUpperCase() + key.slice(1), multi: false,
  options: [], providerType: type, required: false, type, writable: true, ...extra,
})

/** The team's CRM schema as the import reads it: what a form may and may not ask for. */
export const CRM_PROPERTIES: CommsCustomerImportProperty[] = [
  property('emails', 'email', { identity: 'email', label: 'Email' }),
  property('name', 'personal_name', { isName: true, required: true }),
  property('phone', 'phone', { identity: 'phone' }),
  property('company', 'text'),
  property('work_email', 'email', { label: 'Work email' }),
  property('topic', 'enum', { options: [{ label: 'Coffee', value: 'opt-coffee' }, { label: 'Tea', value: 'opt-tea' }] }),
  property('score', 'number'),
  property('computed', 'text', { writable: false }),
]

export type SignupRules = Partial<Record<'newsletterChallengeIp' | 'newsletterSignupAddress' | 'newsletterSignupAddressDay'
  | 'newsletterSubscribeForm' | 'newsletterSubscribeIp' | 'newsletterSubscribePlainIp'
  | 'contactChallengeIp' | 'contactMarketingAddress' | 'contactMarketingAddressDay' | 'contactSubmitForm'
  | 'contactSubmitIp' | 'contactSubmitPlainIp', RateLimitRule>>

/** What the stub Turnstile and hCaptcha answer, and what they were asked. */
export type Siteverify = { answer: Record<string, unknown> | 'down'; asked: Array<{ body: URLSearchParams; url: string }> }

export type SignupWorldInput = {
  locate?: PublicFormRouteOptions['locate']
  rules?: SignupRules
  trustProxy?: FastifyServerOptions['trustProxy']
}

export const signupWorld = async (t: test.TestContext, input: SignupWorldInput = {}) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const authority = await seed.authority(seed.teamA, 'deepcrm')
  await seed.authority(seed.teamB, 'deepcrm')
  const consent = new Map<string, NewsletterConsent>()
  type ConsentWrite = { email: string; reason: string | null; recordId: string; state: NewsletterConsentState }
  const consentWrites: ConsentWrite[] = []
  const world = { crmDown: false, properties: CRM_PROPERTIES }
  const siteverify: Siteverify = { answer: { success: true }, asked: [] }
  const plain = crm.provider
  const provider: CustomerProvider = {
    ...plain,
    get: async (recordId) => {
      if (world.crmDown) throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM is unavailable.')
      const record = await plain.get(recordId)
      const held = consent.get(recordId)
      return record && held ? { ...record, marketingConsent: held } : record
    },
    import: {
      createRecord: async () => { throw new Error('a signup is never written by a request') },
      defineTextProperty: async () => ({ state: 'done' }),
      properties: async () => {
        if (world.crmDown) throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM is unavailable.')
        return { properties: world.properties, schemaHash: 'schema-1' }
      },
    },
    setConsent: async (write) => {
      consentWrites.push({ email: write.email, reason: write.reason, recordId: write.recordId, state: write.state })
      consent.set(write.recordId, { at: write.at, source: 'manual', state: write.state })
    },
  }

  const app = Fastify({ trustProxy: input.trustProxy ?? false })
  // As the API is built: one CORS registration, which a route may answer over with its own.
  await app.register(cors, createApiCorsOptions({ allowedOrigins: new Set([ORIGIN]), mode: 'hosted' }))
  await app.register(multipart, { limits: { files: 1 } })
  let current = actorFor(seed.organizationId, seed.manager.id)
  const minute = { max: 1_000, windowMs: 60_000 }
  const deps = {
    prisma,
    authSecret: AUTH_SECRET,
    encryptionKeyRing: 'isolated-test-encryption-key',
    requireActorContext: () => current,
    requireUserActor: () => true,
    parseHeaderValue: (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value),
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      /^application\/json/i.test(String(request.headers['content-type'] ?? '')),
    allowedCorsOrigins: new Set([ORIGIN]),
    config: {
      mode: 'local',
      api: {
        publicUrl: API_ORIGIN,
        rateLimit: {
          newsletterSignupAddress: { max: 1, windowMs: 5 * 60_000 },
          newsletterChallengeIp: minute,
          newsletterSignupAddressDay: { max: 5, windowMs: 86_400_000 },
          newsletterSubscribeForm: minute,
          newsletterSubscribeIp: minute,
          newsletterSubscribePlainIp: minute,
          contactChallengeIp: minute,
          contactMarketingAddress: { max: 1, windowMs: 5 * 60_000 },
          contactMarketingAddressDay: { max: 5, windowMs: 86_400_000 },
          contactSubmitForm: minute,
          contactSubmitIp: minute,
          contactSubmitPlainIp: minute,
          ...input.rules,
        },
      },
      integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' },
    },
    rateLimiter: createRateLimiter(prisma),
    sharedModelClient: null,
    mcpSecretStore: createPgSecretStore(prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' }),
  } as unknown as RouteDeps
  registerCommsNewsletterRoutes(app, deps, { resolveProvider: async () => provider })
  registerNewsletterPublicRoutes(app, deps, {
    ...(input.locate ? { locate: input.locate } : {}),
    challengeFetch: async (url, init) => {
      siteverify.asked.push({ body: new URLSearchParams(String(init?.body)), url: String(url) })
      if (siteverify.answer === 'down') throw new Error('no answer')
      return Response.json(siteverify.answer)
    },
  })

  const signupIds = async () => (await prisma.newsletterSignup.findMany({
    where: { organizationId: seed.organizationId }, select: { id: true },
  })).map((row) => row.id)
  t.after(async () => {
    await app.close()
    const ids = await signupIds()
    // Scoped to this world's own rows: other suites share the queue table.
    if (ids.length > 0) {
      await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'signupId' IN (${Prisma.join(ids)})`)
    }
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs WHERE topic IN (${NEWSLETTER_CONSENT_WRITE_TOPIC}, ${CONTACT_FORM_SUBMITTED_TOPIC},
             ${CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC})
         AND payload->>'teamId' IN (${seed.teamA}, ${seed.teamB})
    `)
    await seed.cleanup()
    await prisma.$disconnect()
  })

  /** Each request comes from a place of its own unless a suite says otherwise, so limits are the suite's. */
  const place = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`
  const get = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers })
  const send = (method: 'DELETE' | 'PATCH' | 'POST' | 'PUT', url: string, payload?: unknown) => app.inject({
    method, url, headers: { origin: ORIGIN }, ...(payload === undefined ? {} : { payload: payload as object }),
  })

  const helpers = {
    list: (name = `Regulars ${randomUUID().slice(0, 8)}`, teamId = seed.teamA) =>
      prisma.commsContactList.create({ data: { organizationId: seed.organizationId, teamId, name } }),
    mailbox: (label = 'News', teamId = seed.teamA) => prisma.mailboxConnection.create({ data: {
      organizationId: seed.organizationId, teamId, label,
      address: `${label.toLowerCase()}-${randomUUID().slice(0, 8)}@acme.test`,
      imapHost: 'imap.acme.test', imapPort: 993, smtpHost: 'smtp.acme.test', smtpPort: 587,
      username: 'news', status: 'active',
    } }),
    /** A form through the routes, then the settings a suite names. */
    form: async (
      patch: Record<string, unknown> = {},
      input: { language?: string; listId?: string | null; name?: string } = {},
    ) => {
      const listId = input.listId === undefined ? (await helpers.list()).id : input.listId
      const created = await send('POST', `${ROOT}/forms`, {
        language: input.language ?? 'en-GB', listId, name: input.name ?? 'Footer',
      })
      if (created.statusCode !== 201) throw new Error(`form not created: ${created.body}`)
      const form = NewsletterSignupFormSchema.parse(created.json().data)
      if (Object.keys(patch).length === 0) return form
      const patched = await send('PATCH', `${ROOT}/forms/${form.id}`, patch)
      if (patched.statusCode !== 200) throw new Error(`form not set up: ${patched.body}`)
      return NewsletterSignupFormSchema.parse(patched.json().data)
    },
    /** A form people can sign up to: a list, a mailbox and the fields given. */
    openForm: async (fields?: NewsletterSignupField[], extra: Record<string, unknown> = {}) => {
      const sender = await helpers.mailbox()
      return helpers.form({ senderConnectionId: sender.id, ...(fields ? { fields } : {}), ...extra })
    },
    submit: (form: Pick<NewsletterSignupForm, 'id'>, body: Record<string, string>, input: {
      headers?: Record<string, string>; ip?: string; kind?: 'form' | 'json'
    } = {}) => app.inject({
      method: 'POST',
      url: `/api/newsletter/subscribe/post-json?f=${form.id}`,
      remoteAddress: input.ip ?? place(),
      headers: { origin: SITE, ...input.headers },
      ...(input.kind === 'json'
        ? { payload: body }
        : {
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, ...input.headers },
          payload: new URLSearchParams(body).toString(),
        }),
    }),
    signup: (formId: string, email: string) =>
      prisma.newsletterSignup.findUnique({ where: { formId_email: { email, formId } } }),
    jobs: (topic: string, where: { signupId?: string; teamId?: string; email?: string }) =>
      prisma.queueJob.findMany({
        where: {
          topic, AND: Object.entries(where).map(([key, value]) => ({ payload: { path: [key], equals: value } })),
        },
        orderBy: { enqueuedAt: 'asc' },
      }),
    confirmations: (signupId: string) => helpers.jobs(NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC, { signupId }),
    consentJobs: (email: string, teamId = seed.teamA) =>
      helpers.jobs(NEWSLETTER_CONSENT_WRITE_TOPIC, { email, teamId }),
    token: (signupId: string) => issueNewsletterSignupToken(signupId, AUTH_SECRET),
    /**
     * A solved proof of work for the form, as the embed script posts it,
     * issued `issuedAgoMs` ago (a quick one: the work is the test's, not a bot's).
     */
    altcha: async (formId: string, issuedAgoMs = 6_000) => {
      const challenge = await issuePublicFormChallenge(AUTH_SECRET, formId, Date.now() - issuedAgoMs,
        { cost: 1, counter: 3 })
      const solution = await solveChallenge({ challenge, deriveKey })
      if (!solution) throw new Error('the test challenge was not solved')
      return Buffer.from(JSON.stringify({ challenge, solution })).toString('base64')
    },
    /** As if the address's confirmation-email window had passed. */
    forgetAddress: async (email: string) => {
      const bucket = 'newsletter.signup.address'
      await prisma.$executeRaw`DELETE FROM rate_limit_buckets
        WHERE bucket = ${bucket} AND key_hash = ${rateLimitKeyHash(bucket, `address:${email}`)}`
    },
    person: (recordId: string, displayName: string, emails: string[] = [`${recordId}@example.test`]) => {
      crm.records.set(recordId, crmRecord('deepcrm', recordId, { displayName, emails }))
    },
  }

  return {
    ...helpers,
    app,
    as: (userId: string) => { current = actorFor(seed.organizationId, userId) },
    authority,
    consent,
    consentWrites,
    siteverify,
    crm,
    deps,
    get,
    place,
    prisma,
    provider,
    seed,
    send,
    world,
  }
}

export type SignupWorld = Awaited<ReturnType<typeof signupWorld>>

/** A form's fields as the setup screen writes them: email, a given and a family name, and a choice. */
export const FIELDS: NewsletterSignupField[] = [
  { help: '', kind: 'email', label: 'Email', options: [], propertyKey: 'emails', required: true, tag: 'EMAIL' },
  { help: '', kind: 'text', label: 'First name', options: [], propertyKey: 'name', required: true, tag: 'FNAME' },
  { help: '', kind: 'text', label: 'Last name', options: [], propertyKey: 'name', required: false, tag: 'LNAME' },
  {
    help: 'What to hear about', kind: 'choice', label: 'Topic', options: [{ label: 'Coffee', value: 'opt-coffee' }],
    propertyKey: 'topic', required: false, tag: 'TOPIC',
  },
]

export const address = (name = 'jana') => `${name}-${randomUUID().slice(0, 8)}@example.test`
