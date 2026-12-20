import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import {
  createFinanceEntity,
  getFinanceEntity,
  listFinanceEntities,
  updateFinanceEntity,
} from '../src/services/finance-entities/service.js'
import { createDefaultCountryFinanceRegistry } from '../src/services/finance-country/index.js'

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

  // Switching default entity inside Team A demotes previous default atomically
  const promoted = await updateFinanceEntity(prisma, scopeA, deGmbh.id, { isDefault: true })
  assert.equal(promoted?.isDefault, true)
  const reloadedUk = await getFinanceEntity(prisma, scopeA, ukLtd.id)
  assert.equal(reloadedUk?.isDefault, false)

  // Run distinct country tax calculations & statutory exports for each entity in Team A
  const registry = createDefaultCountryFinanceRegistry()
  const ukCalc = registry.get(ukLtd.countryCode).calculateTaxSuite({
    countryCode: 'GB', taxYear: 2026, entityKind: 'company', entityName: ukLtd.name,
    vatRegistered: true, isSme: true, priorLossesBroughtForward: 0,
    invoices: [{ id: 'i1', date: '2026-06-01', number: 'UK-1', customerName: 'Client', customerCountry: 'GB', netAmount: 120_000, vatRatePercent: 20, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }, { vatNumber: ukLtd.vatNumber, companyRegistrationNumber: ukLtd.companyRegistrationNumber })

  const deCalc = registry.get(deGmbh.countryCode).calculateTaxSuite({
    countryCode: 'DE', taxYear: 2026, entityKind: 'company', entityName: deGmbh.name,
    vatRegistered: true, isSme: true, priorLossesBroughtForward: 0,
    invoices: [{ id: 'i2', date: '2026-06-01', number: 'DE-1', customerName: 'Kunde GmbH', customerCountry: 'DE', netAmount: 100_000, vatRatePercent: 19, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }, { vatNumber: deGmbh.vatNumber, companyRegistrationNumber: deGmbh.companyRegistrationNumber })

  assert.equal(ukCalc.result.currency, 'GBP')
  assert.equal(ukCalc.result.corporateTax.totalCorporateTax, 28_050)
  assert.equal(ukCalc.artifacts[0]!.format, 'json')

  assert.equal(deCalc.result.currency, 'EUR')
  assert.equal(deCalc.result.corporateTax.totalCorporateTax, 30_175)
  assert.equal(deCalc.artifacts[0]!.format, 'csv')
  assert.ok(deCalc.artifacts[0]!.content.toString('utf8').startsWith('\ufeff"EXTF";700;21;'))
})
