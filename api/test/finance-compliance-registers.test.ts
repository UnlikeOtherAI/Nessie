import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { FinanceEntityCreateInputSchema } from '@nessie/schemas/finance-entities'
import {
  CreateComplianceObligationInputSchema, CreateRegisterMonitorInputSchema,
} from '@nessie/schemas/finance-compliance'
import {
  CzAresRegisterAdapter,
  FiYtjRegisterAdapter,
  FrAnnuaireRegisterAdapter,
  GbCompaniesHouseRegisterAdapter,
  NationalRegisterAdapterRegistry,
  acknowledgeRegisterChangeEvent,
  createComplianceObligation,
  generateStatutoryObligationsForYear,
  getComplianceDashboard,
  getCountryComplianceCatalogue,
  listAllCountryComplianceCatalogues,
  seedEntityStatutoryObligations,
  shiftWeekendToMonday,
  syncRegisterMonitor,
  updateComplianceObligation,
  upsertRegisterMonitor,
} from '../src/services/finance-compliance/index.js'
import { createFinanceEntity } from '../src/services/finance-entities/service.js'

const ALL_28_COUNTRIES = [
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GB', 'GR', 'HR',
  'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
] as const

const mockJsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('28-country statutory exports & national registers catalogue', () => {
  it('covers all 28 EU27 + UK countries with >= 5 exports and >= 1 official register each', () => {
    const all = listAllCountryComplianceCatalogues()
    assert.equal(all.length, 28)
    for (const cc of ALL_28_COUNTRIES) {
      const entry = getCountryComplianceCatalogue(cc)
      assert.ok(entry, `Missing catalogue entry for ${cc}`)
      assert.ok(entry.exports.length >= 5, `${cc} has only ${entry.exports.length} exports`)
      assert.ok(entry.registers.length >= 1, `${cc} has no national register`)
      const seeds = generateStatutoryObligationsForYear({
        countryCode: cc,
        taxYear: 2026,
        vatRegistered: true,
        entityKind: 'company',
        fiscalYearStartMonth: 1,
        fiscalYearStartDay: 1,
      })
      assert.ok(seeds.length >= 4, `${cc} generated fewer than 4 calendar obligations for 2026`)
      for (const seed of seeds) {
        assert.match(
          seed.statutoryDueDate,
          /^\d{4}-\d{2}-\d{2}$/,
          `Invalid date ${seed.statutoryDueDate} for ${cc}/${seed.obligationCode}`,
        )
        if (seed.obligationCode === 'gb_vat_mtd') continue
        const day = new Date(`${seed.statutoryDueDate}T00:00:00Z`).getUTCDay()
        assert.notEqual(day, 0, `${cc}/${seed.obligationCode} landed on Sunday (${seed.statutoryDueDate})`)
        assert.notEqual(day, 6, `${cc}/${seed.obligationCode} landed on Saturday (${seed.statutoryDueDate})`)
      }
      // P1.20: non-calendar FY (2025-07-01..2026-06-30) never produces dueDate < fyEnd for annual filings
      const nonCal = generateStatutoryObligationsForYear({
        countryCode: cc,
        taxYear: 2026,
        vatRegistered: true,
        entityKind: 'company',
        fiscalYearStartMonth: 7,
        fiscalYearStartDay: 1,
      })
      for (const seed of nonCal) {
        if (seed.cadence === 'annual' && seed.periodEnd) {
          assert.ok(
            seed.statutoryDueDate >= seed.periodEnd,
            `${cc}/${seed.obligationCode} due ${seed.statutoryDueDate} is before FY end ${seed.periodEnd}`,
          )
        }
      }
    }

    // P1.19 exact statutory date checks: IE VAT3, IE CT1, IT Q2 LIPE, UK sole trader no CT600
    const ieSeeds = generateStatutoryObligationsForYear({
      countryCode: 'IE', taxYear: 2026, vatRegistered: true, entityKind: 'company',
      fiscalYearStartMonth: 1, fiscalYearStartDay: 1,
    })
    assert.equal(ieSeeds.find(s => s.obligationCode === 'ie_vat3' && s.periodKey === '2026-01-02')?.statutoryDueDate, '2026-03-23')
    assert.equal(ieSeeds.find(s => s.obligationCode === 'ie_cit_ct1')?.statutoryDueDate, '2027-09-23')

    const itSeeds = generateStatutoryObligationsForYear({
      countryCode: 'IT', taxYear: 2026, vatRegistered: true, entityKind: 'company',
      fiscalYearStartMonth: 1, fiscalYearStartDay: 1,
    })
    assert.equal(itSeeds.find(s => s.obligationCode === 'it_lipe' && s.periodKey === '2026-Q2')?.statutoryDueDate, '2026-09-30')

    const ukSole = generateStatutoryObligationsForYear({
      countryCode: 'GB', taxYear: 2026, vatRegistered: true, entityKind: 'sole_trader',
      fiscalYearStartMonth: 4, fiscalYearStartDay: 6,
    })
    assert.ok(!ukSole.some(s => s.category === 'cit'), 'Sole trader must not receive CIT obligations')
  })

  it('rolls Saturday and Sunday statutory dates forward to Monday', () => {
    assert.equal(shiftWeekendToMonday('2027-07-31'), '2027-08-02')
    assert.equal(shiftWeekendToMonday('2026-08-02'), '2026-08-03')
    assert.equal(shiftWeekendToMonday('2026-08-07'), '2026-08-07')
    const schedule = (gbVatSchedule: 'jan' | 'feb' | 'monthly') => generateStatutoryObligationsForYear({
      countryCode: 'GB', taxYear: 2028, vatRegistered: true, entityKind: 'company', gbVatSchedule,
      fiscalYearStartMonth: 4, fiscalYearStartDay: 6,
    }).filter(seed => seed.obligationCode === 'gb_vat_mtd')
    const jan = schedule('jan')[0]!
    assert.deepEqual([jan.periodStart, jan.periodEnd, jan.statutoryDueDate],
      ['2027-11-01', '2028-01-31', '2028-03-07'])
    assert.equal(schedule('feb')[0]!.periodStart, '2027-12-01')
    assert.equal(schedule('monthly').length, 12)
    assert.equal(schedule('monthly')[1]!.periodEnd, '2028-02-29')
    assert.equal(schedule('monthly')[1]!.statutoryDueDate, '2028-04-07')
    const ukVat = generateStatutoryObligationsForYear({
      countryCode: 'GB', taxYear: 2026, vatRegistered: true, entityKind: 'company',
      fiscalYearStartMonth: 1, fiscalYearStartDay: 1,
    }).filter(seed => seed.obligationCode === 'gb_vat_mtd')
    assert.deepEqual(ukVat.map(seed => seed.statutoryDueDate),
      ['2026-05-07', '2026-08-07', '2026-11-07', '2027-02-07'])
  })

  it('parses authentic CZ ARES, UK Companies House, FR Annuaire, and FI PRH/YTJ responses', async () => {
    const czAdapter = new CzAresRegisterAdapter()
    const czSnap = await czAdapter.fetchSnapshot('27082440', {
      fetchFn: async () => mockJsonResponse({
        ico: '27082440',
        obchodniJmeno: 'Alza.cz a.s.',
        dic: 'CZ27082440',
        sidlo: { textovaAdresa: 'Jankovcova 1522/53, 170 00 Praha 7' },
        seznamRegistraci: { stavZdrojeVr: 'AKTIVNI', stavZdrojeDph: 'AKTIVNI' },
      }),
    })
    assert.equal(czSnap.legalName, 'Alza.cz a.s.')
    assert.equal(czSnap.vatNumber, 'CZ27082440')
    assert.equal(czSnap.vatStatus, 'registered')

    const gbAdapter = new GbCompaniesHouseRegisterAdapter()
    await assert.rejects(
      () => gbAdapter.fetchSnapshot('12345678', { apiKey: '', fetchFn: async () => mockJsonResponse({}) }),
      /companies_house_api_key_missing/,
    )
    const gbSnap = await gbAdapter.fetchSnapshot('12345678', {
      apiKey: 'test-ch-key',
      fetchFn: async (_url, init) => {
        const headers = init?.headers as Record<string, string> | undefined
        const authHeader = headers?.Authorization ?? headers?.authorization
        assert.ok(authHeader?.startsWith('Basic '))
        return mockJsonResponse({
          company_name: 'ACME DIGITAL LTD',
          company_status: 'active',
          registered_office_address: {
            address_line_1: '10 Bishopsgate',
            locality: 'London',
            postal_code: 'EC2N 4BQ',
          },
          accounts: { next_due: '2027-09-30', next_made_up_to: '2026-12-31' },
          confirmation_statement: { next_due: '2027-01-24' },
        })
      },
    })
    assert.equal(gbSnap.legalName, 'ACME DIGITAL LTD')
    assert.equal(gbSnap.accountsNextDue, '2027-09-30')
    assert.equal(gbSnap.confirmationNextDue, '2027-01-24')

    const frAdapter = new FrAnnuaireRegisterAdapter()
    const frSnap = await frAdapter.fetchSnapshot('552032534', {
      fetchFn: async () => mockJsonResponse({
        results: [{
          siren: '552032534',
          nom_complet: 'DANONE',
          etat_administratif: 'A',
          siege: { adresse: '17 BOULEVARD HAUSSMANN 75009 PARIS' },
        }],
      }),
    })
    assert.equal(frSnap.legalName, 'DANONE')
    assert.equal(frSnap.companyStatus, 'active')

    const fiAdapter = new FiYtjRegisterAdapter()
    const fiSnap = await fiAdapter.fetchSnapshot('0112038-9', {
      fetchFn: async () => mockJsonResponse({
        companies: [{
          businessId: { value: '0112038-9' },
          names: [{ name: 'Nokia Oyj', endDate: null }],
        }],
      }),
    })
    assert.equal(fiSnap.legalName, 'Nokia Oyj')
    assert.equal(fiSnap.companyStatus, 'active')
  })
})

const hasDb = Boolean(process.env.DATABASE_URL)

describe('compliance calendar & same-day national register sync (Postgres)', { skip: !hasDb }, () => {
  const prisma = new PrismaClient()
  const createdOrgIds: string[] = []

  after(async () => {
    for (const orgId of createdOrgIds) {
      await prisma.organization.delete({ where: { id: orgId } }).catch(() => {})
    }
    await prisma.$disconnect()
  })

  it('seeds obligations, adjusts dates/reminders, syncs UK & CZ register changes same day, and isolates teams', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 100_000)}`
    const org = await prisma.organization.create({
      data: { name: `Compliance Org ${suffix}` },
    })
    createdOrgIds.push(org.id)
    const projA = await prisma.project.create({
      data: { organizationId: org.id, name: `Proj A ${suffix}`, channelRoot: true },
    })
    const projB = await prisma.project.create({
      data: { organizationId: org.id, name: `Proj B ${suffix}`, channelRoot: true },
    })
    const teamA = await prisma.team.create({
      data: { name: `Team A ${suffix}`, projectId: projA.id },
    })
    const teamB = await prisma.team.create({
      data: { name: `Team B ${suffix}`, projectId: projB.id },
    })
    const scopeA = { organizationId: org.id, teamId: teamA.id }
    const scopeB = { organizationId: org.id, teamId: teamB.id }

    const ukEntity = await createFinanceEntity(prisma, scopeA, FinanceEntityCreateInputSchema.parse({
      name: 'Acme UK Ltd',
      legalName: 'Acme UK Ltd',
      entityKind: 'company',
      countryCode: 'GB',
      currency: 'GBP',
      companyRegistrationNumber: '12345678',
      vatRegistered: true,
      vatNumber: 'GB123456789',
    }))
    const czEntity = await createFinanceEntity(prisma, scopeA, FinanceEntityCreateInputSchema.parse({
      name: 'Bohemia Soft s.r.o.',
      legalName: 'Bohemia Soft s.r.o.',
      entityKind: 'company',
      countryCode: 'CZ',
      currency: 'CZK',
      companyRegistrationNumber: '27082440',
      vatRegistered: false,
    }))

    const now = new Date('2026-07-14T10:00:00.000Z')
    await assert.rejects(seedEntityStatutoryObligations(prisma, scopeA, ukEntity.id, 2026, now),
      /gb_vat_schedule_required/)
    const ukSeeded = await seedEntityStatutoryObligations(prisma, scopeA, ukEntity.id, 2026, now, 'mar')
    assert.ok(ukSeeded.obligations.length >= 5)
    assert.equal(ukSeeded.monitor.registerCode, 'gb_companies_house')

    const seed = (schedule?: 'monthly' | 'jan' | 'mar' | 'manual') =>
      seedEntityStatutoryObligations(prisma, scopeA, ukEntity.id, 2026, now, schedule)
    const vatCount = async (schedule?: 'monthly' | 'jan' | 'mar' | 'manual') =>
      (await seed(schedule)).obligations.filter(row => row.obligationCode === 'gb_vat_mtd').length
    assert.equal(await vatCount('manual'), 0)
    assert.equal(await vatCount('monthly'), 12)
    assert.equal(await vatCount(), 12)
    assert.equal(await vatCount('jan'), 4)
    assert.equal(await vatCount('mar'), 4)
    const czSeeded = await seedEntityStatutoryObligations(prisma, scopeA, czEntity.id, 2026, now)
    assert.ok(czSeeded.obligations.length >= 5)
    assert.equal(czSeeded.monitor.registerCode, 'cz_ares')

    // Verify countdown calculation ("24 days left" for 2026-08-07 from 2026-07-14)
    const dashBefore = await getComplianceDashboard(prisma, scopeA, { entityId: ukEntity.id }, now)
    const q2Vat = dashBefore.obligations.find(o => o.obligationCode === 'gb_vat_mtd' && o.periodKey === '2026-Q2')
    assert.ok(q2Vat, 'Expected 2026-Q2 UK VAT obligation')
    assert.equal(q2Vat.dueDate, '2026-08-07')
    assert.equal(q2Vat.daysRemaining, 24)

    // Manual adjustment of due date + reminders while preserving statutoryDueDate
    const adjusted = await updateComplianceObligation(prisma, scopeA, q2Vat.id, {
      dueDate: '2026-08-14',
      reminderDaysBefore: [21, 7, 2],
      adjustedBy: 'manual',
      adjustmentReason: 'HMRC time-to-pay arrangement approved',
    }, now)
    assert.equal(adjusted.dueDate, '2026-08-14')
    assert.equal(adjusted.statutoryDueDate, '2026-08-07')
    assert.equal(adjusted.adjustedBy, 'manual')
    assert.deepEqual(adjusted.reminderDaysBefore, [21, 7, 2])
    assert.equal(adjusted.daysRemaining, 31)

    await assert.rejects(seed('monthly'), /gb_vat_schedule_in_use/)
    assert.equal((await seed()).obligations.find(row => row.id === adjusted.id)?.dueDate, adjusted.dueDate)
    const record = (id: string, pending?: boolean) => updateComplianceObligation(prisma, scopeA, id,
      { status: 'submitted', gbVatPaymentPending: pending }, now)
    await assert.rejects(record(q2Vat.id), /invalid_vat_payment_choice/)
    const payments = async () => (await getComplianceDashboard(prisma, scopeA, { entityId: ukEntity.id }, now))
      .obligations.filter(row => row.obligationCode === 'gb_vat_payment')
    const nil = dashBefore.obligations.find(o => o.obligationCode === 'gb_vat_mtd' && o.periodKey === '2026-Q1')!
    await record(nil.id, false)
    assert.equal((await payments()).length, 0)
    // A filing marked submitted by mistake opens again, with its reminders.
    const filed = await updateComplianceObligation(prisma, scopeA, q2Vat.id,
      { status: 'submitted', submissionReference: 'receipt-1', gbVatPaymentPending: true }, now)
    assert.equal(filed.status, 'submitted')
    assert.equal(filed.nextReminderAt, null)
    await record(q2Vat.id, true)
    const outstanding = await payments()
    assert.equal(outstanding.length, 1)
    const payment = outstanding[0]!
    assert.equal(payment.dueDate, adjusted.dueDate)
    assert.equal(payment.nextReminderAt, adjusted.nextReminderAt)
    await record(q2Vat.id, false)
    assert.equal((await payments())[0]!.status, 'dismissed')
    assert.equal((await payments())[0]!.submittedAt, null)
    await record(q2Vat.id, true)
    assert.equal((await payments())[0]!.nextReminderAt, adjusted.nextReminderAt)
    await assert.rejects(updateComplianceObligation(prisma, scopeB, payment.id, { status: 'submitted' }, now))
    await updateComplianceObligation(prisma, scopeA, payment.id, { status: 'submitted' }, now)
    await record(q2Vat.id, true)
    assert.equal((await payments())[0]!.nextReminderAt, null)
    const reopened = await updateComplianceObligation(prisma, scopeA, q2Vat.id, { status: 'upcoming' }, now)
    assert.deepEqual([reopened.status, reopened.submittedAt, reopened.submissionReference],
      [adjusted.status, null, null])
    assert.equal(reopened.nextReminderAt, adjusted.nextReminderAt)

    // Custom deadline creation
    const custom = await createComplianceObligation(prisma, scopeA, CreateComplianceObligationInputSchema.parse({
      entityId: ukEntity.id,
      obligationCode: 'gb_custom_rd_claim',
      periodKey: '2026',
      title: 'R&D Additional Information Form',
      category: 'other',
      authority: 'HMRC',
      dueDate: '2026-09-15',
      reminderDaysBefore: [30, 10, 1],
    }), now)
    assert.equal(custom.source, 'manual')

    // Same-day UK Companies House sync updates entity legalName + both statutory obligations in place
    const registry = new NationalRegisterAdapterRegistry()
    registry.register(new GbCompaniesHouseRegisterAdapter())
    registry.register(new CzAresRegisterAdapter())

    const ukSync = await syncRegisterMonitor(prisma, scopeA, ukSeeded.monitor!.id, { applyChanges: true }, {
      now,
      registry,
      apiKey: 'ch-test-key',
      fetchFn: async () => mockJsonResponse({
        company_name: 'ACME UK HOLDINGS LTD',
        company_status: 'active',
        accounts: { next_due: '2027-09-28' },
        confirmation_statement: { next_due: '2027-02-14' },
      }),
    })
    assert.equal(ukSync.monitor.lastStatus, 'changed')
    assert.ok(ukSync.changeEvent)
    assert.equal(ukSync.updatedObligations.length, 2)
    assert.ok(ukSync.updatedObligations.some(o => o.obligationCode === 'gb_annual_accounts' && o.dueDate === '2027-09-28'))
    assert.ok(
      ukSync.updatedObligations.some(o => o.obligationCode === 'gb_confirmation_stmt' && o.dueDate === '2027-02-14'),
    )
    const ukEntityAfter = await prisma.financeEntity.findUniqueOrThrow({ where: { id: ukEntity.id } })
    assert.equal(ukEntityAfter.legalName, 'ACME UK HOLDINGS LTD')

    // Same-day Czech ARES sync detects new VAT registration and updates FinanceEntity immediately
    const czSync = await syncRegisterMonitor(prisma, scopeA, czSeeded.monitor!.id, { applyChanges: true }, {
      now,
      registry,
      fetchFn: async () => mockJsonResponse({
        obchodniJmeno: 'Bohemia Soft s.r.o.',
        dic: 'CZ27082440',
        seznamRegistraci: { stavZdrojeVr: 'AKTIVNI', stavZdrojeDph: 'AKTIVNI' },
      }),
    })
    assert.equal(czSync.monitor.lastStatus, 'changed')
    assert.ok(czSync.changeEvent)
    const czEntityAfter = await prisma.financeEntity.findUniqueOrThrow({ where: { id: czEntity.id } })
    assert.equal(czEntityAfter.vatRegistered, true)
    assert.equal(czEntityAfter.vatNumber, 'CZ27082440')

    // Acknowledge change event
    const acked = await acknowledgeRegisterChangeEvent(prisma, scopeA, czSync.changeEvent!.id, now)
    assert.ok(acked.acknowledgedAt)

    // P2.7: auto_api rejected for manual-only register (DE Handelsregister)
    const deEntity = await createFinanceEntity(prisma, scopeA, FinanceEntityCreateInputSchema.parse({
      name: 'Berlin GmbH',
      entityKind: 'company',
      countryCode: 'DE',
      currency: 'EUR',
      companyRegistrationNumber: 'HRB 12345 B',
    }))
    await assert.rejects(
      () => upsertRegisterMonitor(prisma, scopeA, CreateRegisterMonitorInputSchema.parse({
        entityId: deEntity.id,
        registerCode: 'de_handelsregister',
        externalCompanyId: 'HRB 12345 B',
        monitorMode: 'auto_api',
      })),
      /auto_api_not_supported/,
    )
    // No agent checks a register, so a monitor cannot say that one does.
    await assert.rejects(() => upsertRegisterMonitor(prisma, scopeA, {
      entityId: deEntity.id,
      externalCompanyId: 'HRB 12345 B',
      monitorMode: 'agent_check',
    } as never), { name: 'ZodError' })
    const deMonitor = await upsertRegisterMonitor(prisma, scopeA, CreateRegisterMonitorInputSchema.parse({
      entityId: deEntity.id,
      registerCode: 'de_handelsregister',
      externalCompanyId: 'HRB 12345 B',
      monitorMode: 'manual_portal',
    }))
    // P1.22: observe-only (applyChanges: false) does not consume pending diff for subsequent applyChanges: true
    const deObserve = await syncRegisterMonitor(prisma, scopeA, deMonitor.id, {
      manualSnapshot: { legalName: 'Berlin Tech GmbH', accountsNextDue: '2027-12-31' },
      applyChanges: false,
    }, { now })
    assert.equal(deObserve.monitor.lastStatus, 'changed')
    const deBeforeApply = await prisma.financeEntity.findUniqueOrThrow({ where: { id: deEntity.id } })
    assert.equal(deBeforeApply.legalName, 'Berlin GmbH')

    const deSync = await syncRegisterMonitor(prisma, scopeA, deMonitor.id, {
      manualSnapshot: { legalName: 'Berlin Tech GmbH', accountsNextDue: '2027-12-31' },
      applyChanges: true,
    }, { now })
    assert.equal(deSync.monitor.lastStatus, 'changed')
    assert.ok(deSync.changeEvent)
    const deEntityAfter = await prisma.financeEntity.findUniqueOrThrow({ where: { id: deEntity.id } })
    assert.equal(deEntityAfter.legalName, 'Berlin Tech GmbH')

    // Cross-team isolation: Team B sees zero obligations and cannot mutate Team A
    const dashB = await getComplianceDashboard(prisma, scopeB, {}, now)
    assert.equal(dashB.obligations.length, 0)
    assert.equal(dashB.monitors.length, 0)
    await assert.rejects(
      () => updateComplianceObligation(prisma, scopeB, q2Vat.id, { status: 'submitted' }, now),
      /obligation_not_found/,
    )
  })
})
