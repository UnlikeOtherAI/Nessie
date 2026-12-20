import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  createFinanceEntity,
  getFinanceEntity,
  listFinanceEntities,
  updateFinanceEntity,
} from '../src/services/finance-entities/service.js'
import { resolveFinanceEntityKey } from '../src/services/finance-entities/scope.js'
import { createDefaultCountryFinanceRegistry } from '../src/services/finance-country/index.js'
import { issueSessionToken } from '../src/auth/session.js'
import { isAuthSessionRevoked, recordAuthSession } from '../src/services/auth-session-registry.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { issueRefreshToken } from '../src/services/refresh-token-issuance.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { CURRENT_FINANCE_TERMS_VERSION } from '@nessie/schemas/finance-terms'
import { CURRENT_FINANCE_TERMS_SHA256 } from '../src/services/finance-terms/content.js'
import { mapAlertRecord, type AlertWithRelations } from '../src/services/alert-record-mapping.js'
import { registerFinanceCfoSandboxRoutes } from '../src/routes/finance-cfo-sandbox.js'
import { registerFinanceEntityRoutes } from '../src/routes/finance-entities.js'
import { registerFinanceComplianceRoutes } from '../src/routes/finance-compliance.js'
import { registerFinanceCashRoutes } from '../src/routes/finance-cash.js'
import { registerFinanceTermsRoutes } from '../src/routes/finance-terms.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('one team can create, isolate, and calculate taxes for multiple business & personal entities across countries', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())

  const suffix = randomUUID().slice(0, 8)
  const org = await prisma.organization.create({ data: { name: `multi-entity-org-${suffix}` } })
  const projA = await prisma.project.create({ data: { organizationId: org.id, name: `Proj A ${suffix}`, channelRoot: true } })
  const projB = await prisma.project.create({ data: { organizationId: org.id, name: `Proj B ${suffix}`, channelRoot: true } })
  const teamA = await prisma.team.create({ data: { name: `Team A ${suffix}`, projectId: projA.id } })
  const teamB = await prisma.team.create({ data: { name: `Team B ${suffix}`, projectId: projB.id } })
  t.after(async () => {
    await prisma.financeCashBook.deleteMany({ where: { organizationId: org.id } })
    await prisma.financeGeneralLedgerBook.deleteMany({ where: { organizationId: org.id } })
    await prisma.financeNativeLedger.deleteMany({ where: { organizationId: org.id } })
    await prisma.payrollBook.deleteMany({ where: { organizationId: org.id } })
    await prisma.financeEntity.deleteMany({ where: { organizationId: org.id } })
    await prisma.team.deleteMany({ where: { id: { in: [teamA.id, teamB.id] } } })
    await prisma.project.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
  })

  const scopeA = { organizationId: org.id, teamId: teamA.id }
  const scopeB = { organizationId: org.id, teamId: teamB.id }

  // Create 4 distinct business/personal entities in ONE team (Team A)
  const ukLtd = await createFinanceEntity(prisma, scopeA, {
    name: 'Acme Digital UK Ltd',
    countryCode: 'GB',
    currency: 'GBP',
    entityKind: 'company',
    legalForm: 'Private Company Limited by Shares',
    vatRegistered: true,
    vatNumber: 'GB123456789',
    companyRegistrationNumber: '12345678',
    fiscalYearStartMonth: 4,
    fiscalYearStartDay: 1,
    isDefault: true,
  })
  const deGmbh = await createFinanceEntity(prisma, scopeA, {
    name: 'BerlinCloud GmbH',
    countryCode: 'DE',
    currency: 'EUR',
    entityKind: 'company',
    legalForm: 'GmbH',
    vatRegistered: true,
    vatNumber: 'DE123456789',
    companyRegistrationNumber: 'HRB 123456B',
    fiscalYearStartMonth: 1,
    fiscalYearStartDay: 1,
    isDefault: false,
  })
  const czSro = await createFinanceEntity(prisma, scopeA, {
    name: 'PrahaSoft s.r.o.',
    countryCode: 'CZ',
    currency: 'CZK',
    entityKind: 'company',
    legalForm: 's.r.o.',
    vatRegistered: true,
    vatNumber: 'CZ27082440',
    companyRegistrationNumber: '27082440',
    fiscalYearStartMonth: 1,
    fiscalYearStartDay: 1,
    isDefault: false,
  })
  const founderPersonal = await createFinanceEntity(prisma, scopeA, {
    name: 'Founder Personal Tax (UK)',
    countryCode: 'GB',
    currency: 'GBP',
    entityKind: 'personal',
    vatRegistered: false,
    taxId: 'AB123456C',
    fiscalYearStartMonth: 4,
    fiscalYearStartDay: 6,
    isDefault: false,
  })

  // First entity reuses 'default' bookKey for seamless backward compatibility; others get isolated bookKeys
  assert.equal(ukLtd.bookKey, 'default')
  assert.equal(ukLtd.isDefault, true)
  assert.notEqual(deGmbh.bookKey, 'default')
  assert.notEqual(czSro.bookKey, deGmbh.bookKey)
  assert.notEqual(founderPersonal.bookKey, czSro.bookKey)

  const listedA = await listFinanceEntities(prisma, scopeA)
  assert.equal(listedA.entities.length, 4)
  assert.equal(listedA.defaultEntityId, ukLtd.id)

  // Each entity owns its own isolated FinanceCashBook inside Team A
  const cashBooksA = await prisma.financeCashBook.findMany({ where: { organizationId: org.id, teamId: teamA.id } })
  assert.equal(cashBooksA.length, 4)
  assert.equal(new Set(cashBooksA.map(b => b.entityKey)).size, 4)

  // Strict selected-team data boundary: Team B cannot see or load Team A's entities
  const listedB = await listFinanceEntities(prisma, scopeB)
  assert.equal(listedB.entities.length, 0)
  await assert.rejects(
    () => getFinanceEntity(prisma, scopeB, ukLtd.id),
    { message: 'finance_entity_not_found' },
    'cross-team entity lookup must fail closed with finance_entity_not_found',
  )

  // Switching default entity demotes previous default atomically and updates default book resolution (P0.2)
  const promoted = await updateFinanceEntity(prisma, scopeA, deGmbh.id, { isDefault: true })
  assert.equal(promoted?.isDefault, true)
  const reloadedUk = await getFinanceEntity(prisma, scopeA, ukLtd.id)
  assert.equal(reloadedUk?.isDefault, false)
  const defaultResolved = await resolveFinanceEntityKey(prisma, scopeA)
  assert.equal(defaultResolved.entityId, deGmbh.id)
  assert.equal(defaultResolved.entityKey, deGmbh.bookKey)
  const explicitUkResolved = await resolveFinanceEntityKey(prisma, scopeA, ukLtd.id)
  assert.equal(explicitUkResolved.entityId, ukLtd.id)
  assert.equal(explicitUkResolved.entityKey, ukLtd.bookKey)

  // Archiving the default entity demotes it and promotes another active entity (P2.4)
  const archivedDe = await updateFinanceEntity(prisma, scopeA, deGmbh.id, { archived: true })
  assert.equal(archivedDe?.isDefault, false)
  const afterArchiveDefault = await resolveFinanceEntityKey(prisma, scopeA)
  assert.notEqual(afterArchiveDefault.entityId, deGmbh.id)
  await updateFinanceEntity(prisma, scopeA, deGmbh.id, { archived: false })

  // Run distinct country tax calculations & statutory exports for each entity in Team A
  const registry = createDefaultCountryFinanceRegistry()
  const ukCalc = registry.get(ukLtd.countryCode).calculateTaxSuite({
    countryCode: 'GB', taxYear: 2026, entityKind: 'company', entityName: ukLtd.name,
    vatRegistered: true, isSme: true, priorLossesBroughtForward: 0,
    invoices: [{ id: 'i1', date: '2026-06-01', number: 'UK-1', customerName: 'Client', customerCountry: 'GB', netAmount: 120_000, vatRatePercent: 20, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }, { vatNumber: 'GB999999973', companyRegistrationNumber: ukLtd.companyRegistrationNumber })

  const deCalc = registry.get(deGmbh.countryCode).calculateTaxSuite({
    countryCode: 'DE', taxYear: 2026, entityKind: 'company', entityName: deGmbh.name,
    vatRegistered: true, isSme: true, priorLossesBroughtForward: 0,
    invoices: [{ id: 'i2', date: '2026-06-01', number: 'DE-1', customerName: 'Kunde GmbH', customerCountry: 'DE', netAmount: 100_000, vatRatePercent: 19, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }, { vatNumber: 'DE129274202', companyRegistrationNumber: deGmbh.companyRegistrationNumber })

  assert.equal(ukCalc.result.currency, 'GBP')
  assert.equal(ukCalc.result.corporateTax.totalCorporateTax, 28_050)
  assert.equal(ukCalc.artifacts[0]!.format, 'json')

  assert.equal(deCalc.result.currency, 'EUR')
  assert.equal(deCalc.result.corporateTax.totalCorporateTax, 30_175)
  assert.equal(deCalc.artifacts[0]!.format, 'csv')
  assert.ok(deCalc.artifacts[0]!.content.toString('utf8').startsWith('\ufeff"EXTF";700;21;'))
})

dbTest('HTTP transport enforces 201 { data } envelopes, authoritative entity tax, and two-entity cash isolation', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())

  const suffix = randomUUID().slice(0, 8)
  const userId = randomUUID()
  const secret = randomBytes(32).toString('hex')
  const org = await prisma.organization.create({ data: { name: `http-entity-org-${suffix}` } })
  const proj = await prisma.project.create({ data: { organizationId: org.id, name: `Proj ${suffix}`, channelRoot: true } })
  const team = await prisma.team.create({ data: { name: `Team ${suffix}`, projectId: proj.id } })
  const user = await prisma.user.create({
    data: { id: userId, email: `cfo-${suffix}@example.com`, displayName: 'CFO Tester', passwordHash: 'x' },
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId, role: 'owner' } })
  for (const action of ['view', 'create', 'edit'] as const) {
    await createPolicyRule(prisma, {
      organizationId: org.id,
      scope: 'team',
      scopeId: team.id,
      resourceType: 'finance_cash',
      action,
      effect: 'allow',
      createdBy: userId,
      bindings: [{ actorType: 'user', actorId: userId }],
    })
  }
  const session = await issueSessionToken({
    sub: userId,
    org: org.id,
    proj: proj.id,
    team: team.id,
    providerId: 'local-bootstrap',
    providerType: 'local-bootstrap',
    roles: ['owner'],
    tv: user.tokenVersion,
  }, secret, 3600)
  await recordAuthSession(prisma, { sessionId: session.sessionId, userId })
  await issueRefreshToken(prisma, {
    userId,
    organizationId: org.id,
    providerId: 'local-bootstrap',
    providerType: 'local-bootstrap',
    sessionId: session.sessionId,
    ttlSeconds: 3600,
  })
  const authenticate = createRequestAdmission({
    authSecret: secret,
    prisma,
    getAuthorizationToken,
    isSessionRevokedById: id => isAuthSessionRevoked(prisma, id),
    humanAuthority: createUoaHumanAdmission(prisma, {}),
  })
  t.after(async () => {
    await prisma.refreshToken.deleteMany({ where: { userId } })
    await prisma.authSession.deleteMany({ where: { userId } })
    await prisma.financeRegisterChangeEvent.deleteMany({ where: { organizationId: org.id } })
    await prisma.financeRegisterMonitor.deleteMany({ where: { organizationId: org.id } })
    await prisma.financeComplianceObligation.deleteMany({ where: { organizationId: org.id } })
    await prisma.financeCashMutation.deleteMany({ where: { book: { organizationId: org.id } } })
    await prisma.financeCashAccount.deleteMany({ where: { book: { organizationId: org.id } } })
    await prisma.financeCashBook.deleteMany({ where: { organizationId: org.id } })
    await prisma.financeEntity.deleteMany({ where: { organizationId: org.id } })
    await prisma.policyRule.deleteMany({ where: { organizationId: org.id } })
    await prisma.teamMember.deleteMany({ where: { teamId: team.id } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.team.deleteMany({ where: { id: team.id } })
    await prisma.project.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
  })

  const app = Fastify()
  t.after(() => app.close())
  app.addHook('preHandler', async (request, reply) => { await authenticate(request, reply) })
  const deps = {
    prisma,
    requireActorContext: (request: { actorContext?: unknown }) => request.actorContext,
    requireUserActor: (actor: { actor: { actorType: string } }) => actor.actor.actorType === 'user',
    allowedCorsOrigins: new Set(['https://nessie.test']),
    config: { mode: 'local' },
    parseHeaderValue: (v: unknown) => (typeof v === 'string' ? v : null),
    isJsonContentType: () => true,
  } as unknown as RouteDeps
  registerFinanceTermsRoutes(app, deps)
  registerFinanceEntityRoutes(app, deps)
  registerFinanceComplianceRoutes(app, deps)
  registerFinanceCfoSandboxRoutes(app, deps)
  registerFinanceCashRoutes(app, deps)

  const headers = {
    authorization: `Bearer ${session.token}`,
    origin: 'https://nessie.test',
    'content-type': 'application/json',
  }

  // 0) Server-side HTTP enforcement blocks Finance & Compliance routes until terms are accepted (403)
  const blockedEntities = await app.inject({
    method: 'GET',
    url: '/api/v1/finance/entities',
    headers: { authorization: `Bearer ${session.token}` },
  })
  assert.equal(blockedEntities.statusCode, 403, blockedEntities.body)
  assert.equal(blockedEntities.json().error.code, 'FINANCE_TERMS_REQUIRED')

  const blockedCompliance = await app.inject({
    method: 'GET',
    url: '/api/v1/finance/compliance/dashboard',
    headers: { authorization: `Bearer ${session.token}` },
  })
  assert.equal(blockedCompliance.statusCode, 403, blockedCompliance.body)
  assert.equal(blockedCompliance.json().error.code, 'FINANCE_TERMS_REQUIRED')

  const dummyEntityId = randomUUID()
  for (const sandboxPath of [
    `/api/v1/finance/entities/${dummyEntityId}/import-data`,
    `/api/v1/finance/entities/${dummyEntityId}/export-data`,
    `/api/v1/finance/entities/${dummyEntityId}/verify-script`,
    `/api/v1/finance/entities/${dummyEntityId}/adversarial-review`,
    '/api/v1/finance/tax-engine/verify-script',
    '/api/v1/finance/tax-engine/adversarial-review',
  ]) {
    const blockedSandbox = await app.inject({
      method: 'POST',
      url: sandboxPath,
      headers,
      payload: { probe: true },
    })
    assert.equal(blockedSandbox.statusCode, 403, `${sandboxPath}: ${blockedSandbox.body}`)
    assert.equal(blockedSandbox.json().error.code, 'FINANCE_TERMS_REQUIRED')
  }

  const acceptTermsRes = await app.inject({
    method: 'POST',
    url: '/api/v1/finance/terms/accept',
    headers,
    payload: {
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsLanguage: 'en',
      termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
      uiLocale: 'en-GB',
      clientTimezone: 'Europe/London',
      surface: 'web_admin',
      scrolledToEnd: true,
      clientMetadata: { scrolledToEnd: true, termsLanguage: 'en' },
      acknowledgements: {
        notFinancialService: true,
        userResponsibleForVerificationAndFiling: true,
        aiMakesMistakesHumanReviewRequired: true,
        liabilityLimitsAccepted: true,
      },
    },
  })
  assert.equal(acceptTermsRes.statusCode, 201, acceptTermsRes.body)

  // 1) POST /api/v1/finance/entities -> 201 { data } for GB and CZ entities
  const gbRes = await app.inject({
    method: 'POST', url: '/api/v1/finance/entities', headers,
    payload: {
      name: 'UnlikeOtherAI UK Ltd', countryCode: 'GB', currency: 'GBP', entityKind: 'company',
      companyRegistrationNumber: '12345678', vatNumber: 'GB999999973', isDefault: true,
    },
  })
  assert.equal(gbRes.statusCode, 201, gbRes.body)
  const gbEntity = gbRes.json().data
  assert.equal(gbEntity.countryCode, 'GB')

  const czRes = await app.inject({
    method: 'POST', url: '/api/v1/finance/entities', headers,
    payload: {
      name: 'UnlikeOtherAI CZ s.r.o.', countryCode: 'CZ', currency: 'CZK', entityKind: 'company',
      companyRegistrationNumber: '27082440', vatNumber: 'CZ27082440', isDefault: false,
    },
  })
  assert.equal(czRes.statusCode, 201, czRes.body)
  const czEntity = czRes.json().data
  assert.equal(czEntity.countryCode, 'CZ')

  // 2) POST /api/v1/finance/compliance/obligations -> 201 { data }
  const obRes = await app.inject({
    method: 'POST', url: '/api/v1/finance/compliance/obligations', headers,
    payload: {
      entityId: gbEntity.id, obligationCode: 'custom_hmrc',
      title: 'Custom HMRC Check', authority: 'HMRC', category: 'vat',
      cadence: 'quarterly', dueDate: '2026-08-07',
    },
  })
  assert.equal(obRes.statusCode, 201, obRes.body)
  assert.equal(obRes.json().data.obligationCode, 'custom_hmrc')

  // 3) POST /api/v1/finance/registers/monitors -> 201 { data } + rejects auto_api on manual register
  const monRes = await app.inject({
    method: 'POST', url: '/api/v1/finance/registers/monitors', headers,
    payload: {
      entityId: czEntity.id, registerCode: 'cz_ares',
      externalCompanyId: '27082440', monitorMode: 'auto_api',
    },
  })
  assert.equal(monRes.statusCode, 201, monRes.body)
  assert.equal(monRes.json().data.registerCode, 'cz_ares')

  const deRes = await app.inject({
    method: 'POST', url: '/api/v1/finance/entities', headers,
    payload: {
      name: 'BerlinTest GmbH', countryCode: 'DE', currency: 'EUR', entityKind: 'company',
      companyRegistrationNumber: 'HRB 123456', isDefault: false,
    },
  })
  assert.equal(deRes.statusCode, 201, deRes.body)
  const deEntity = deRes.json().data
  const badMonRes = await app.inject({
    method: 'POST', url: '/api/v1/finance/registers/monitors', headers,
    payload: {
      entityId: deEntity.id, registerCode: 'de_handelsregister',
      externalCompanyId: 'HRB 123456', monitorMode: 'auto_api',
    },
  })
  assert.equal(badMonRes.statusCode, 400, badMonRes.body)

  // 4) POST /api/v1/finance/entities/:id/tax-calculate enforces authoritative entity countryCode (P1.28)
  const calcRes = await app.inject({
    method: 'POST', url: `/api/v1/finance/entities/${gbEntity.id}/tax-calculate`, headers,
    payload: {
      countryCode: 'MT', taxYear: 2026, entityKind: 'personal', entityName: 'Spoofed Name',
      invoices: [{
        id: 'i1', date: '2026-06-01', number: 'UK-1', customerName: 'Client',
        customerCountry: 'GB', netAmount: 120_000, vatRatePercent: 20, vatTreatment: 'domestic_standard',
      }],
    },
  })
  assert.equal(calcRes.statusCode, 200, calcRes.body)
  const calc = calcRes.json().data
  assert.equal(calc.countryCode, 'GB')
  assert.equal(calc.corporateTax.totalCorporateTax, 28_050)

  // 5) Two-entity cash-book isolation over real HTTP (P0.2)
  const addGbAcc = await app.inject({
    method: 'POST', url: `/api/v1/finance/cash?entityId=${gbEntity.id}`, headers,
    payload: {
      key: randomUUID(),
      command: { action: 'account', name: 'UK Barclays GBP', date: '2026-01-01', opening: { amount: '10000.00', currency: 'GBP' } },
    },
  })
  assert.equal(addGbAcc.statusCode, 200, addGbAcc.body)

  const addCzAcc = await app.inject({
    method: 'POST', url: `/api/v1/finance/cash?entityId=${czEntity.id}`, headers,
    payload: {
      key: randomUUID(),
      command: { action: 'account', name: 'CZ Fio Banka CZK', date: '2026-01-01', opening: { amount: '250000.00', currency: 'CZK' } },
    },
  })
  assert.equal(addCzAcc.statusCode, 200, addCzAcc.body)

  const gbAccounts = await app.inject({
    method: 'GET',
    url: `/api/v1/finance/cash?area=accounts&entityId=${gbEntity.id}`,
    headers: { authorization: `Bearer ${session.token}` },
  })
  const czAccounts = await app.inject({
    method: 'GET',
    url: `/api/v1/finance/cash?area=accounts&entityId=${czEntity.id}`,
    headers: { authorization: `Bearer ${session.token}` },
  })
  assert.equal(gbAccounts.statusCode, 200, gbAccounts.body)
  assert.equal(czAccounts.statusCode, 200, czAccounts.body)
  assert.deepEqual(gbAccounts.json().data.rows.map((r: { title: string }) => r.title), ['UK Barclays GBP'])
  assert.deepEqual(czAccounts.json().data.rows.map((r: { title: string }) => r.title), ['CZ Fio Banka CZK'])

  // 6) Compliance reminder alert mapping preserves typed financeCompliance metadata (P1.26)
  const complianceAlert = mapAlertRecord({
    id: randomUUID(), organizationId: org.id, userId: user.id, kind: 'task_due',
    messageId: null, threadId: null, channelId: null, projectId: null, taskId: null,
    taskSetId: null, knowledgePageId: null, triggerId: null, automaticMembershipRuleId: null,
    boardSourceId: null, workflowRunId: null, callId: null, localInferenceHostId: null,
    localInferenceBindingId: null, budgetAlertId: null, commsEndpointId: null,
    commsConversationId: null, productTeamEnablementId: null, billingTeamId: null,
    agentListingVersionId: null, executorId: null, executorSessionId: null,
    supervisorConcernId: null, safeguardingCaseId: null, actorUserId: null, actorAgentId: null,
    eventKey: 'finance-compliance-reminder:test', isAnnouncement: false, readAt: null,
    createdAt: new Date('2026-06-01T08:00:00Z'),
    metadata: {
      source: 'finance_compliance',
      obligationId: randomUUID(),
      entityId: gbEntity.id,
      teamId: team.id,
      countryCode: 'GB',
      obligationCode: 'GB_CT600',
      title: 'UK Corporation Tax CT600',
      authority: 'HMRC',
      dueDate: '2027-09-30',
      daysRemaining: 14,
      route: `/finance/live/compliance?entityId=${gbEntity.id}`,
    },
    task: null, message: null, channel: null, actorUser: null, actorAgent: null,
    automaticMembershipRule: null, trigger: null, budgetAlert: null, commsEndpoint: null,
    commsConversation: null, productTeamEnablement: null, agentListingVersion: null,
    executorHostSession: null, supervisorConcern: null, safeguardingCase: null,
  } as unknown as AlertWithRelations, new Map())
  assert.equal(complianceAlert.financeCompliance?.entityId, gbEntity.id)
  assert.equal(complianceAlert.financeCompliance?.countryCode, 'GB')
  assert.equal(complianceAlert.financeCompliance?.route, `/finance/live/compliance?entityId=${gbEntity.id}`)
})
