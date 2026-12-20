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
} from '../src/services/finance-terms/service.js'
import { registerFinanceTermsRoutes } from '../src/routes/finance-terms.js'
import type { RouteDeps } from '../src/routes/types.js'
import {
  checkUserFinanceTermsGate,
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
  actor: {
    actorType: 'user',
    actorId: input.userId,
    roles: input.roles ?? ['member'],
  },
  tenant: {
    organizationId: input.organizationId,
    ...(input.teamId ? { teamId: input.teamId } : {}),
  },
  actionContext: {
    requestId: 'req-finance-terms-test',
  },
})

const makeDeps = (
  prisma: PrismaClient,
  getActor: () => AuthorizedActionContext,
): RouteDeps => ({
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
      }) => {
        const matches = rows
          .filter((row) =>
            row.organizationId === where.organizationId
            && row.userId === where.userId
            && (!where.termsVersion || row.termsVersion === where.termsVersion)
            && (!where.termsContentSha256 || row.termsContentSha256 === where.termsContentSha256),
          )
          .sort((a, b) => b.acceptedAt.getTime() - a.acceptedAt.getTime())
        return matches[0] ?? null
      },
      findMany: async ({ where, take }: {
        where: { organizationId: string; userId?: string }
        take?: number
      }) => rows
        .filter((row) =>
          row.organizationId === where.organizationId
          && (!where.userId || row.userId === where.userId),
        )
        .sort((a, b) => b.acceptedAt.getTime() - a.acceptedAt.getTime())
        .slice(0, take ?? 100),
    },
  } as unknown as PrismaClient
  return { prisma, rows }
}

const VALID_PAYLOAD = {
  termsVersion: CURRENT_FINANCE_TERMS_VERSION,
  uiLocale: 'cs',
  clientTimezone: 'Europe/Prague',
  surface: 'web_admin' as const,
  pageUrl: 'https://team.org.nessie.works/finance',
  clientMetadata: {
    browserLanguage: 'cs-CZ',
    languages: ['cs-CZ', 'en-GB'],
    platform: 'MacIntel',
    screenWidth: 1920,
    screenHeight: 1080,
    viewportWidth: 1440,
    viewportHeight: 900,
    colorDepth: 24,
    devicePixelRatio: 2,
    hardwareConcurrency: 8,
    maxTouchPoints: 0,
    cookiesEnabled: true,
  },
  acknowledgements: {
    notFinancialService: true as const,
    userResponsibleForVerificationAndFiling: true as const,
    aiMakesMistakesHumanReviewRequired: true as const,
    liabilityLimitsAndAuditLogConsent: true as const,
  },
}

describe('Finance & CFO Terms & Disclaimer legal document and HTTP/worker gate', () => {
  it('publishes canonical UK & CZ legal clauses with deterministic SHA-256 digest', () => {
    const doc = getFinanceTermsDocument()
    assert.equal(doc.version, CURRENT_FINANCE_TERMS_VERSION)
    assert.equal(doc.contentSha256, CURRENT_FINANCE_TERMS_SHA256)
    assert.match(doc.contentSha256, /^[0-9a-f]{64}$/)

    const fullText = doc.clauses.map((c) => `${c.heading}\n${c.body}`).join('\n\n')
    assert.ok(fullText.includes('Financial Conduct Authority (FCA)'))
    assert.ok(fullText.includes('FSMA 2000, s.19'))
    assert.ok(fullText.includes('UCTA 1977 s.2'))
    assert.ok(fullText.includes('523/1992 Sb.'))
    assert.ok(fullText.includes('93/2009 Sb.'))
    assert.ok(fullText.includes('455/1991 Sb.'))
    assert.ok(fullText.includes('ČNB'))
    assert.ok(fullText.includes('Section 2898'))
    assert.ok(fullText.includes('89/2012 Sb.'))
    assert.ok(fullText.includes('AI agents, although highly capable, can and do make mistakes'))
    assert.ok(fullText.includes('If you do not agree with these terms'))
  })

  it('enforces gate, rejects missing checkbox with 400, accepts with 201 { data }, and unlocks worker', async (t) => {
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
    const { prisma } = createInMemoryPrisma(users)
    let activeActor = makeActor({ organizationId: orgId, teamId, userId, roles: ['member'] })

    const app = Fastify()
    t.after(() => app.close())
    registerFinanceTermsRoutes(app, makeDeps(prisma, () => activeActor))

    // 1. Unaccepted user gets accepted: false and worker blocks CFO & finance tools
    const beforeRes = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/status' })
    assert.equal(beforeRes.statusCode, 200)
    const beforeStatus = FinanceTermsStatusSchema.parse(beforeRes.json().data)
    assert.equal(beforeStatus.accepted, false)
    assert.equal(beforeStatus.currentVersion, CURRENT_FINANCE_TERMS_VERSION)

    const workerBefore = await checkUserFinanceTermsGate(prisma, { organizationId: orgId, userId })
    assert.equal(workerBefore.allowed, false)
    if (!workerBefore.allowed) {
      assert.equal(workerBefore.message, FINANCE_TERMS_REQUIRED_MESSAGE)
      assert.ok(workerBefore.message.includes('/finance'))
    }

    const toolRefusalBefore = await financeTermsToolRefusal(prisma, {
      context: { agent: { systemSlug: CFO_SLUG }, channel: { organizationId: orgId } },
      actorContext: activeActor,
      toolName: 'finance_invoice_lookup',
    })
    assert.equal(toolRefusalBefore, FINANCE_TERMS_REQUIRED_MESSAGE)

    // Non-finance tool on non-CFO agent is unaffected
    const unrelatedAllowed = await financeTermsToolRefusal(prisma, {
      context: { agent: { systemSlug: null }, channel: { organizationId: orgId } },
      actorContext: activeActor,
      toolName: 'message_history',
    })
    assert.equal(unrelatedAllowed, null)

    // 2. Missing/false checkbox fails with HTTP 400
    const badCheckbox = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/terms/accept',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
      },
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

    // 3. Stale terms version fails with HTTP 400
    const staleVersion = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/terms/accept',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
      },
      payload: {
        ...VALID_PAYLOAD,
        termsVersion: '2025-01-01.v0',
      },
    })
    assert.equal(staleVersion.statusCode, 400)
    assert.equal(staleVersion.json().error.code, 'FINANCE_TERMS_VERSION_MISMATCH')

    // 4. Accepting with all 4 checkboxes returns HTTP 201 { data } with cryptographic proof
    const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36'
    const acceptLanguage = 'cs-CZ,cs;q=0.9,en-GB;q=0.8'
    const beforeAcceptMs = Date.now()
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
    const afterAcceptMs = Date.now()
    assert.equal(acceptRes.statusCode, 201)
    const accepted = AcceptFinanceTermsResponseSchema.parse(acceptRes.json().data)
    assert.equal(accepted.accepted, true)
    assert.equal(accepted.acceptedVersion, CURRENT_FINANCE_TERMS_VERSION)
    assert.equal(accepted.receipt.userId, userId)
    assert.equal(accepted.receipt.userEmail, 'jana.novakova@example.cz')
    assert.equal(accepted.receipt.userDisplayName, 'Jana Nováková')
    assert.equal(accepted.receipt.uoaSub, 'uoa-sub-jana')
    assert.equal(accepted.receipt.ipAddress, '198.51.100.42')
    assert.equal(accepted.receipt.forwardedFor, '198.51.100.42, 10.0.0.1')
    assert.equal(accepted.receipt.userAgent, userAgent)
    assert.equal(accepted.receipt.acceptLanguage, acceptLanguage)
    assert.equal(accepted.receipt.uiLocale, 'cs')
    assert.equal(accepted.receipt.clientTimezone, 'Europe/Prague')

    const acceptedMs = Date.parse(accepted.acceptedAt)
    assert.ok(acceptedMs >= beforeAcceptMs - 1000 && acceptedMs <= afterAcceptMs + 1000)

    const expectedSig = computeBrowserSignatureHash({
      clientMetadata: VALID_PAYLOAD.clientMetadata,
      userAgent,
      acceptLanguage,
    })
    assert.equal(accepted.receipt.browserSignatureHash, expectedSig)

    const expectedDigest = computeAcceptanceDigestSha256({
      userId,
      userEmail: 'jana.novakova@example.cz',
      organizationId: orgId,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
      acceptedAtIso: accepted.acceptedAt,
      ipAddress: '198.51.100.42',
      userAgent,
      browserSignatureHash: expectedSig,
    })
    assert.equal(accepted.acceptanceDigestSha256, expectedDigest)
    assert.equal(accepted.receipt.acceptanceDigestSha256, expectedDigest)

    // 5. Status and worker gate now unlock
    const afterRes = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/status' })
    assert.equal(afterRes.statusCode, 200)
    const afterStatus = FinanceTermsStatusSchema.parse(afterRes.json().data)
    assert.equal(afterStatus.accepted, true)
    assert.equal(afterStatus.acceptanceId, accepted.acceptanceId)
    assert.equal(afterStatus.acceptanceDigestSha256, expectedDigest)

    const workerAfter = await checkUserFinanceTermsGate(prisma, { organizationId: orgId, userId })
    assert.equal(workerAfter.allowed, true)
    const toolRefusalAfter = await financeTermsToolRefusal(prisma, {
      context: { agent: { systemSlug: CFO_SLUG }, channel: { organizationId: orgId } },
      actorContext: activeActor,
      toolName: 'finance_invoice_lookup',
    })
    assert.equal(toolRefusalAfter, null)

    // 6. Audit list denies non-admin member and allows org owner
    const deniedAudit = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/acceptances' })
    assert.equal(deniedAudit.statusCode, 403)

    activeActor = makeActor({ organizationId: orgId, teamId, userId: adminId, roles: ['owner'] })
    const allowedAudit = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/acceptances' })
    assert.equal(allowedAudit.statusCode, 200)
    const auditList = FinanceTermsAcceptanceListResponseSchema.parse(allowedAudit.json().data)
    assert.equal(auditList.acceptances.length, 1)
    assert.equal(auditList.acceptances[0]?.id, accepted.acceptanceId)
  })
})

const hasDb = Boolean(process.env.DATABASE_URL)

describe('Finance & CFO Terms immutable persistence (Postgres + HTTP 201)', { skip: !hasDb }, () => {
  const prisma = new PrismaClient()
  const createdOrgIds: string[] = []
  const createdUserIds: string[] = []

  after(async () => {
    for (const orgId of createdOrgIds) {
      await prisma.financeTermsAcceptance.deleteMany({ where: { organizationId: orgId } }).catch(() => {})
      await prisma.organization.delete({ where: { id: orgId } }).catch(() => {})
    }
    for (const userId of createdUserIds) {
      await prisma.user.delete({ where: { id: userId } }).catch(() => {})
    }
    await prisma.$disconnect()
  })

  it('persists immutable Postgres evidentiary row via POST /accept (201) and unlocks worker gate', async (t) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 100_000)}`
    const org = await prisma.organization.create({
      data: { name: `Finance Terms Org ${suffix}` },
    })
    createdOrgIds.push(org.id)
    const user = await prisma.user.create({
      data: {
        email: `finance-terms-${suffix}@example.co.uk`,
        displayName: 'Arthur Pendelton',
      },
    })
    createdUserIds.push(user.id)

    const actor = makeActor({ organizationId: org.id, userId: user.id, roles: ['owner'] })
    const app = Fastify()
    t.after(() => app.close())
    registerFinanceTermsRoutes(app, makeDeps(prisma, () => actor))

    const gateBefore = await checkUserFinanceTermsGate(prisma, {
      organizationId: org.id,
      userId: user.id,
    })
    assert.equal(gateBefore.allowed, false)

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
      payload: {
        ...VALID_PAYLOAD,
        uiLocale: 'en-GB',
        clientTimezone: 'Europe/London',
      },
    })
    assert.equal(acceptRes.statusCode, 201)
    const accepted = AcceptFinanceTermsResponseSchema.parse(acceptRes.json().data)

    const row = await prisma.financeTermsAcceptance.findUniqueOrThrow({
      where: { id: accepted.acceptanceId },
    })
    assert.equal(row.organizationId, org.id)
    assert.equal(row.userId, user.id)
    assert.equal(row.userEmail, user.email)
    assert.equal(row.userDisplayName, 'Arthur Pendelton')
    assert.equal(row.ipAddress, '203.0.113.17')
    assert.equal(row.userAgent, 'NessieTestBrowser/1.0')
    assert.equal(row.uiLocale, 'en-GB')
    assert.equal(row.clientTimezone, 'Europe/London')
    assert.equal(row.browserSignatureHash, accepted.receipt.browserSignatureHash)
    assert.equal(row.acceptanceDigestSha256, accepted.acceptanceDigestSha256)

    const statusRes = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/status' })
    assert.equal(statusRes.statusCode, 200)
    assert.equal(FinanceTermsStatusSchema.parse(statusRes.json().data).accepted, true)

    const gateAfter = await checkUserFinanceTermsGate(prisma, {
      organizationId: org.id,
      userId: user.id,
    })
    assert.equal(gateAfter.allowed, true)

    const auditRes = await app.inject({ method: 'GET', url: '/api/v1/finance/terms/acceptances' })
    assert.equal(auditRes.statusCode, 200)
    const list = FinanceTermsAcceptanceListResponseSchema.parse(auditRes.json().data)
    assert.equal(list.acceptances.length, 1)
    assert.equal(list.acceptances[0]?.acceptanceDigestSha256, row.acceptanceDigestSha256)
  })
})
