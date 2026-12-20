import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import {
  AcceptFinanceTermsResponseSchema,
  CURRENT_FINANCE_TERMS_VERSION,
  FinanceTermsAcceptanceListResponseSchema,
  FinanceTermsStatusSchema,
} from '@nessie/schemas/finance-terms'
import { CFO_SLUG } from '@nessie/team-admin'
import {
  CURRENT_FINANCE_TERMS_SHA256,
  getFinanceTermsDocument,
} from '../src/services/finance-terms/content.js'
import {
  computeAcceptanceDigestSha256,
  computeBrowserSignatureHash,
  FinanceTermsRequiredError,
  getFinanceTermsStatus,
  requireFinanceTermsAccepted,
  verifyFinanceTermsAcceptanceDigest,
} from '../src/services/finance-terms/service.js'
import { registerFinanceTermsRoutes } from '../src/routes/finance-terms.js'
import type { RouteDeps } from '../src/routes/types.js'
import {
  checkUserFinanceTermsGate,
  CURRENT_FINANCE_TERMS_SHA256 as WORKER_FINANCE_TERMS_SHA256,
  FINANCE_TERMS_REQUIRED_MESSAGE,
  financeTermsToolRefusal,
} from '../../worker/src/run/execute/finance-terms-gate.js'

const TEST_ORIGIN = 'http://localhost:5455'

const makeActor = (input: {
  organizationId: string
  teamId?: string
  userId: string
  roles?: Array<'owner' | 'admin' | 'member' | 'viewer'>
}): AuthorizedActionContext => AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: input.userId, roles: input.roles ?? ['member'] },
  tenant: {
    organizationId: input.organizationId,
    ...(input.teamId ? { teamId: input.teamId } : {}),
  },
  actionContext: { requestId: 'req-finance-terms-test' },
})

const makeDeps = (prisma: PrismaClient, getActor: () => AuthorizedActionContext): RouteDeps => ({
  prisma,
  config: { mode: 'local' },
  allowedCorsOrigins: new Set([TEST_ORIGIN]),
  teamHostBaseDomain: undefined,
  requireActorContext: () => getActor(),
  requireUserActor: (actor: AuthorizedActionContext) => actor.actor.actorType === 'user',
  parseHeaderValue: (value: string | string[] | undefined) => {
    const raw = Array.isArray(value) ? value[0] : value
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined
  },
  isJsonContentType: (request: { headers: Record<string, string | string[] | undefined> }) => {
    const raw = request.headers['content-type']
    const ct = Array.isArray(raw) ? raw[0] : raw
    return typeof ct === 'string' && /^application\/([a-z0-9.+-]+\+)?json($|;)/i.test(ct.trim())
  },
}) as unknown as RouteDeps

type StoredAcceptance = {
  id: string
  organizationId: string
  teamId: string | null
  userId: string
  userEmail: string
  userDisplayName: string | null
  uoaSub: string | null
  termsVersion: string
  termsContentSha256: string
  acceptedAt: Date
  ipAddress: string
  forwardedFor: string | null
  userAgent: string
  acceptLanguage: string | null
  uiLocale: string
  clientTimezone: string
  surface: string
  pageUrl: string | null
  browserSignatureHash: string
  clientMetadataJson: unknown
  acknowledgementsJson: unknown
  acceptanceDigestSha256: string
}

const createInMemoryPrisma = (
  users: Map<string, {
    id: string
    email: string | null
    displayName: string | null
    uoaSub: string | null
    superAdmin?: boolean
  }>,
) => {
  const rows: StoredAcceptance[] = []
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null,
    },
    financeTermsAcceptance: {
      create: async ({ data }: { data: StoredAcceptance }) => {
        const stored: StoredAcceptance = { ...data }
        rows.push(stored)
        return stored
      },
      findFirst: async ({ where }: {
        where: {
          organizationId: string
          userId: string
          termsVersion?: string
          termsContentSha256?: string
        }
      }) => rows
        .filter((r) =>
          r.organizationId === where.organizationId
          && r.userId === where.userId
          && (!where.termsVersion || r.termsVersion === where.termsVersion)
          && (!where.termsContentSha256 || r.termsContentSha256 === where.termsContentSha256),
        )
        .sort((a, b) => b.acceptedAt.getTime() - a.acceptedAt.getTime())[0] ?? null,
      findMany: async ({ where, take }: {
        where: { organizationId: string; userId?: string }
        take?: number
      }) => rows
        .filter((r) =>
          r.organizationId === where.organizationId
          && (!where.userId || r.userId === where.userId),
        )
        .sort((a, b) => b.acceptedAt.getTime() - a.acceptedAt.getTime())
        .slice(0, take ?? 100),
    },
  } as unknown as PrismaClient
  return { prisma, rows }
}

const VALID_PAYLOAD = {
  termsVersion: CURRENT_FINANCE_TERMS_VERSION,
  termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
  uiLocale: 'cs',
  clientTimezone: 'Europe/Prague',
  surface: 'web_admin' as const,
  pageUrl: 'https://team.org.nessie.works/finance',
  clientMetadata: {
    browserLanguage: 'cs-CZ', languages: ['cs-CZ', 'en-GB'], platform: 'MacIntel',
    screenWidth: 1920, screenHeight: 1080, viewportWidth: 1440, viewportHeight: 900,
    colorDepth: 24, devicePixelRatio: 2, hardwareConcurrency: 8, maxTouchPoints: 0, cookiesEnabled: true,
  },
  acknowledgements: {
    notFinancialService: true as const,
    userResponsibleForVerificationAndFiling: true as const,
    aiMakesMistakesHumanReviewRequired: true as const,
    liabilityLimitsAndAuditLogConsent: true as const,
  },
}

describe('Finance & CFO Terms & Disclaimer legal document and HTTP/worker gate', () => {
  it('publishes shared UK, CZ, and GDPR legal clauses with identical API & worker SHA-256', () => {
    const doc = getFinanceTermsDocument()
    assert.equal(doc.version, CURRENT_FINANCE_TERMS_VERSION)
    assert.equal(doc.contentSha256, CURRENT_FINANCE_TERMS_SHA256)
    assert.equal(WORKER_FINANCE_TERMS_SHA256, CURRENT_FINANCE_TERMS_SHA256)
    assert.match(doc.contentSha256, /^[0-9a-f]{64}$/)

    const fullText = doc.clauses.map((c) => `${c.heading}\n${c.body}`).join('\n\n')
    for (const phrase of [
      'Financial Conduct Authority (FCA)', 'FSMA 2000, s.19', 'UCTA 1977 s.2',
      'UCTA 1977 s.2(2)', 'Consumer Rights Act 2015', 's.57', 'Scots law',
      '523/1992 Sb.', '93/2009 Sb.', '455/1991 Sb.', 'ČNB',
      'Section 2898', '89/2012 Sb.', 'slabší strana',
      'GDPR', 'UK GDPR', 'Art. 6(1)(c)', 'Art. 6(1)(f)', 'Art. 13', 'append-only',
      'AI agents, although highly capable, can and do make mistakes',
      'If you do not agree with these terms, do not use Finance or the CFO agent.',
    ]) {
      assert.ok(fullText.includes(phrase), `Missing required legal phrase: ${phrase}`)
    }
  })

  it('requires exact matching termsVersion AND termsContentSha256 in both API and worker', async () => {
    const orgId = randomUUID()
    const userId = randomUUID()
    const { prisma, rows } = createInMemoryPrisma(new Map())
    rows.push({
      id: randomUUID(), organizationId: orgId, teamId: null, userId,
      userEmail: 'stale@example.co.uk', userDisplayName: 'Stale Hash User', uoaSub: null,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION, termsContentSha256: '0'.repeat(64),
      acceptedAt: new Date(), ipAddress: '198.51.100.1', forwardedFor: null,
      userAgent: 'TestAgent/1.0', acceptLanguage: null, uiLocale: 'en-GB',
      clientTimezone: 'UTC', surface: 'web_admin', pageUrl: null,
      browserSignatureHash: 'a'.repeat(64), clientMetadataJson: {},
      acknowledgementsJson: VALID_PAYLOAD.acknowledgements, acceptanceDigestSha256: 'b'.repeat(64),
    })

    const apiStatus = await getFinanceTermsStatus(prisma, { organizationId: orgId, userId })
    assert.equal(apiStatus.accepted, false)
    await assert.rejects(
      () => requireFinanceTermsAccepted(prisma, { organizationId: orgId, userId }),
      FinanceTermsRequiredError,
    )
    const workerGate = await checkUserFinanceTermsGate(prisma, { organizationId: orgId, userId })
    assert.equal(workerGate.allowed, false)
  })

  it('enforces gate, verifies full-field tamper-evident receipt digest, and unlocks worker', async (t) => {
    const orgId = randomUUID()
    const teamId = randomUUID()
    const userId = randomUUID()
    const adminId = randomUUID()
    const users = new Map([
      [userId, {
        id: userId,
        email: 'jana.novakova@example.cz',
        displayName: 'Jana Nováková',
        uoaSub: 'uoa-sub-jana',
        superAdmin: false,
      }],
      [adminId, {
        id: adminId,
        email: 'owner@example.co.uk',
        displayName: 'Org Owner',
        uoaSub: 'uoa-sub-owner',
        superAdmin: false,
      }],
    ])
    const { prisma, rows } = createInMemoryPrisma(users)
    let activeActor = makeActor({ organizationId: orgId, teamId, userId, roles: ['member'] })
    const app = Fastify()
    t.after(() => app.close())
    registerFinanceTermsRoutes(app, makeDeps(prisma, () => activeActor))

    const beforeRes = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/status' })
    assert.equal(beforeRes.statusCode, 200)
    const beforeStatus = FinanceTermsStatusSchema.parse(beforeRes.json().data)
    assert.equal(beforeStatus.accepted, false)
    assert.equal(beforeStatus.currentVersion, CURRENT_FINANCE_TERMS_VERSION)
    assert.equal(beforeStatus.document.contentSha256, CURRENT_FINANCE_TERMS_SHA256)
    assert.ok(beforeStatus.document.clauses.length >= 7)

    const workerBefore = await checkUserFinanceTermsGate(prisma, { organizationId: orgId, userId })
    assert.equal(workerBefore.allowed, false)
    if (!workerBefore.allowed) {
      assert.equal(workerBefore.message, FINANCE_TERMS_REQUIRED_MESSAGE)
      assert.ok(workerBefore.message.includes('/finance'))
    }
    const refusalBefore = await financeTermsToolRefusal(prisma, {
      context: { agent: { systemSlug: CFO_SLUG }, channel: { organizationId: orgId } },
      actorContext: activeActor,
      toolName: 'finance_invoice_lookup',
    })
    assert.equal(refusalBefore, FINANCE_TERMS_REQUIRED_MESSAGE)
    assert.equal(
      await financeTermsToolRefusal(prisma, {
        context: { agent: { systemSlug: null }, channel: { organizationId: orgId } },
        actorContext: activeActor,
        toolName: 'message_history',
      }),
      null,
    )

    const badCheckbox = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/terms/accept',
      headers: { origin: TEST_ORIGIN, 'content-type': 'application/json' },
      payload: {
        ...VALID_PAYLOAD,
        acknowledgements: {
          ...VALID_PAYLOAD.acknowledgements,
          aiMakesMistakesHumanReviewRequired: false,
        },
      },
    })
    assert.equal(badCheckbox.statusCode, 400)
    assert.equal(badCheckbox.json().error.code, 'VALIDATION_ERROR')

    const staleVersion = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/terms/accept',
      headers: { origin: TEST_ORIGIN, 'content-type': 'application/json' },
      payload: { ...VALID_PAYLOAD, termsVersion: '2025-01-01.v0' },
    })
    assert.equal(staleVersion.statusCode, 400)
    assert.equal(staleVersion.json().error.code, 'FINANCE_TERMS_VERSION_MISMATCH')

    const staleDigest = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/terms/accept',
      headers: { origin: TEST_ORIGIN, 'content-type': 'application/json' },
      payload: { ...VALID_PAYLOAD, termsContentSha256: 'f'.repeat(64) },
    })
    assert.equal(staleDigest.statusCode, 400)
    assert.equal(staleDigest.json().error.code, 'FINANCE_TERMS_CONTENT_MISMATCH')

    const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36'
    const acceptLanguage = 'cs-CZ,cs;q=0.9,en-GB;q=0.8'
    const beforeMs = Date.now()
    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/terms/accept',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        'user-agent': userAgent,
        'accept-language': acceptLanguage,
        'x-forwarded-for': '198.51.100.42, 10.0.0.1',
      },
      remoteAddress: '198.51.100.42',
      payload: VALID_PAYLOAD,
    })
    const afterMs = Date.now()
    assert.equal(acceptRes.statusCode, 201)
    const accepted = AcceptFinanceTermsResponseSchema.parse(acceptRes.json().data)
    assert.equal(accepted.accepted, true)
    assert.equal(accepted.receipt.userEmail, 'jana.novakova@example.cz')
    assert.equal(accepted.receipt.ipAddress, '198.51.100.42')
    assert.equal(accepted.receipt.forwardedFor, '198.51.100.42, 10.0.0.1')
    const acceptedMs = Date.parse(accepted.acceptedAt)
    assert.ok(acceptedMs >= beforeMs - 1000 && acceptedMs <= afterMs + 1000)

    const expectedSig = computeBrowserSignatureHash({
      clientMetadata: VALID_PAYLOAD.clientMetadata,
      userAgent,
      acceptLanguage,
    })
    assert.equal(accepted.receipt.browserSignatureHash, expectedSig)

    const stored = rows[0]!
    const expectedDigest = computeAcceptanceDigestSha256({
      userId,
      userEmail: 'jana.novakova@example.cz',
      userDisplayName: 'Jana Nováková',
      uoaSub: 'uoa-sub-jana',
      organizationId: orgId,
      teamId,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
      acceptedAt: accepted.acceptedAt,
      ipAddress: '198.51.100.42',
      forwardedFor: '198.51.100.42, 10.0.0.1',
      userAgent,
      acceptLanguage,
      uiLocale: 'cs',
      clientTimezone: 'Europe/Prague',
      surface: 'web_admin',
      pageUrl: VALID_PAYLOAD.pageUrl,
      browserSignatureHash: expectedSig,
      clientMetadataJson: VALID_PAYLOAD.clientMetadata,
      acknowledgementsJson: VALID_PAYLOAD.acknowledgements,
    })
    assert.equal(accepted.acceptanceDigestSha256, expectedDigest)
    assert.equal(verifyFinanceTermsAcceptanceDigest(accepted.receipt), true)
    assert.equal(verifyFinanceTermsAcceptanceDigest(stored), true)

    const badAck = { ...VALID_PAYLOAD.acknowledgements, notFinancialService: false }
    const mutations: Array<[string, Partial<StoredAcceptance>]> = [
      ['userId', { userId: randomUUID() }],
      ['userEmail', { userEmail: 'tampered@example.cz' }],
      ['userDisplayName', { userDisplayName: 'Tampered Name' }],
      ['uoaSub', { uoaSub: 'uoa-tampered' }],
      ['organizationId', { organizationId: randomUUID() }],
      ['teamId', { teamId: randomUUID() }],
      ['termsVersion', { termsVersion: '2026-12-20.v2' }],
      ['termsContentSha256', { termsContentSha256: 'f'.repeat(64) }],
      ['acceptedAt', { acceptedAt: new Date(stored.acceptedAt.getTime() + 1000) }],
      ['ipAddress', { ipAddress: '198.51.100.99' }],
      ['forwardedFor', { forwardedFor: '198.51.100.99' }],
      ['userAgent', { userAgent: 'TamperedAgent/2.0' }],
      ['acceptLanguage', { acceptLanguage: 'en-US' }],
      ['uiLocale', { uiLocale: 'en-GB' }],
      ['clientTimezone', { clientTimezone: 'UTC' }],
      ['surface', { surface: 'api' }],
      ['pageUrl', { pageUrl: 'https://evil.example/finance' }],
      ['browserSignatureHash', { browserSignatureHash: 'e'.repeat(64) }],
      ['clientMetadataJson', { clientMetadataJson: { platform: 'Linux' } }],
      ['acknowledgementsJson', { acknowledgementsJson: badAck }],
      ['acceptanceDigestSha256', { acceptanceDigestSha256: 'd'.repeat(64) }],
    ]
    for (const [field, patch] of mutations) {
      assert.equal(
        verifyFinanceTermsAcceptanceDigest({ ...stored, ...patch }),
        false,
        `Digest verification must fail when ${field} is tampered`,
      )
    }

    const afterRes = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/status' })
    assert.equal(afterRes.statusCode, 200)
    const afterStatus = FinanceTermsStatusSchema.parse(afterRes.json().data)
    assert.equal(afterStatus.accepted, true)
    assert.equal(afterStatus.acceptanceDigestSha256, expectedDigest)
    await requireFinanceTermsAccepted(prisma, { organizationId: orgId, userId })
    assert.equal((await checkUserFinanceTermsGate(prisma, { organizationId: orgId, userId })).allowed, true)
    assert.equal(
      await financeTermsToolRefusal(prisma, {
        context: { agent: { systemSlug: CFO_SLUG }, channel: { organizationId: orgId } },
        actorContext: activeActor,
        toolName: 'finance_invoice_lookup',
      }),
      null,
    )

    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/finance/terms/acceptances' })).statusCode, 403)
    activeActor = makeActor({ organizationId: orgId, teamId, userId: adminId, roles: ['owner'] })
    const allowedAudit = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/acceptances' })
    assert.equal(allowedAudit.statusCode, 200)
    const auditList = FinanceTermsAcceptanceListResponseSchema.parse(allowedAudit.json().data)
    assert.equal(auditList.acceptances.length, 1)
    assert.equal(auditList.acceptances[0]?.id, accepted.acceptanceId)
  })
})

const hasDb = Boolean(process.env.DATABASE_URL)

describe('Finance & CFO Terms immutable persistence (Postgres + trigger)', { skip: !hasDb }, () => {
  const prisma = new PrismaClient()
  const createdOrgIds: string[] = []
  const createdUserIds: string[] = []

  after(async () => {
    // finance_terms_acceptances is append-only (no FK RESTRICT); delete only test org & user.
    for (const orgId of createdOrgIds) {
      await prisma.organization.delete({ where: { id: orgId } }).catch(() => {})
    }
    for (const userId of createdUserIds) {
      await prisma.user.delete({ where: { id: userId } }).catch(() => {})
    }
    await prisma.$disconnect()
  })

  it('persists append-only Postgres row, verifies digest, and rejects UPDATE and DELETE', async (t) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 100_000)}`
    const org = await prisma.organization.create({ data: { name: `Finance Terms Org ${suffix}` } })
    createdOrgIds.push(org.id)
    const user = await prisma.user.create({
      data: { email: `finance-terms-${suffix}@example.co.uk`, displayName: 'Arthur Pendelton' },
    })
    createdUserIds.push(user.id)

    const actor = makeActor({ organizationId: org.id, userId: user.id, roles: ['owner'] })
    const app = Fastify()
    t.after(() => app.close())
    registerFinanceTermsRoutes(app, makeDeps(prisma, () => actor))

    assert.equal((await checkUserFinanceTermsGate(prisma, { organizationId: org.id, userId: user.id })).allowed, false)
    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/terms/accept',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        'user-agent': 'NessieTestBrowser/1.0',
        'accept-language': 'en-GB,en;q=0.9',
      },
      remoteAddress: '203.0.113.17',
      payload: { ...VALID_PAYLOAD, uiLocale: 'en-GB', clientTimezone: 'Europe/London' },
    })
    assert.equal(acceptRes.statusCode, 201)
    const accepted = AcceptFinanceTermsResponseSchema.parse(acceptRes.json().data)

    const row = await prisma.financeTermsAcceptance.findUniqueOrThrow({ where: { id: accepted.acceptanceId } })
    assert.equal(row.acceptanceDigestSha256, accepted.acceptanceDigestSha256)
    assert.equal(verifyFinanceTermsAcceptanceDigest(row), true)
    assert.equal(verifyFinanceTermsAcceptanceDigest({ ...row, uiLocale: 'de' }), false)

    await assert.rejects(
      () => prisma.financeTermsAcceptance.update({ where: { id: row.id }, data: { uiLocale: 'de' } }),
      /finance_terms_acceptances is append-only and cannot be modified or deleted/,
    )
    await assert.rejects(
      () => prisma.financeTermsAcceptance.delete({ where: { id: row.id } }),
      /finance_terms_acceptances is append-only and cannot be modified or deleted/,
    )

    assert.equal(
      FinanceTermsStatusSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/v1/finance/terms/status' })).json().data,
      ).accepted,
      true,
    )
    assert.equal((await checkUserFinanceTermsGate(prisma, { organizationId: org.id, userId: user.id })).allowed, true)
    const auditRes = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/acceptances' })
    assert.equal(auditRes.statusCode, 200)
    const list = FinanceTermsAcceptanceListResponseSchema.parse(auditRes.json().data)
    assert.equal(list.acceptances.length, 1)
    assert.equal(list.acceptances[0]?.acceptanceDigestSha256, row.acceptanceDigestSha256)
  })
})
