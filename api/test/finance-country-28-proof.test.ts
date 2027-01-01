import assert from 'node:assert/strict'
import test from 'node:test'
import { buffer } from 'node:stream/consumers'
import AdmZip from 'adm-zip'
import { EU_UK_COUNTRY_CODES, type EuUkCountryCode } from '@nessie/schemas/finance-entities'
import {
  CountryTaxCalculationRequestSchema,
  CountryTaxCalculationResultSchema,
  type CountryTaxCalculationRequest,
} from '@nessie/schemas/finance-country-tax'
import { AccountantPackageModelSchema, accountantPeriod, internalAccountantPackage } from '@nessie/schemas/finance-cash-reports'
import {
  createDefaultCountryFinanceRegistry,
  DeCountryFinanceHandler,
  type CountryExportArtifact,
  type CountryIdentifierInput,
} from '../src/services/finance-country/index.js'
import { emptyEvidence } from '../src/services/finance-accountant-package/evidence.js'
import { renderAccountantPackage } from '../src/services/finance-accountant-package/archive.js'
import { withAccountantArchive } from '../src/services/finance-accountant-package/spool.js'

type CountryDemoFixture = {
  entityName: string
  currency: string
  vatRate: number
  scale: number
  identifiers: CountryIdentifierInput
  invalidVat: string
  expectedExportContains: string
  expectDistributedModel?: 'accrual' | 'distributed_profit' | 'full_imputation'
}

const DEMO_FIXTURES: Record<EuUkCountryCode, CountryDemoFixture> = {
  AT: { entityName: 'AlpenSoft GmbH', currency: 'EUR', vatRate: 20, scale: 1, identifiers: { vatNumber: 'ATU12345678', companyRegistrationNumber: 'FN 123456a', personalTin: '1234567890' }, invalidVat: 'AT1234', expectedExportContains: 'NessieCountryTaxExport' },
  BE: { entityName: 'BrusselCloud BV', currency: 'EUR', vatRate: 21, scale: 1, identifiers: { vatNumber: 'BE0417497106', companyRegistrationNumber: '0417.497.106', personalTin: '85073003328' }, invalidVat: 'BE12345', expectedExportContains: 'NessieCountryTaxExport' },
  BG: { entityName: 'SofiaDev EOOD', currency: 'EUR', vatRate: 20, scale: 1, identifiers: { vatNumber: 'BG123456789', companyRegistrationNumber: '123456789', personalTin: '8501011234' }, invalidVat: 'BG1234', expectedExportContains: 'NessieCountryTaxExport' },
  CY: { entityName: 'LimassolCloud Ltd', currency: 'EUR', vatRate: 19, scale: 1, identifiers: { vatNumber: 'CY12345678A', companyRegistrationNumber: 'HE123456', personalTin: '12345678A' }, invalidVat: 'CY123', expectedExportContains: 'NessieCountryTaxExport' },
  CZ: { entityName: 'PrahaSoft s.r.o.', currency: 'CZK', vatRate: 21, scale: 25, identifiers: { vatNumber: 'CZ27082440', companyRegistrationNumber: '27082440', personalTin: '8501011234' }, invalidVat: 'CZ123', expectedExportContains: '<DPHKH1 verzePis="01.02">' },
  DE: { entityName: 'BerlinCloud GmbH', currency: 'EUR', vatRate: 19, scale: 1, identifiers: { vatNumber: 'DE129274202', companyRegistrationNumber: 'HRB 123456B', personalTin: '12345678901' }, invalidVat: 'DE1234', expectedExportContains: '"EXTF";700;21;"Buchungsstapel";13;' },
  DK: { entityName: 'NordicByte ApS', currency: 'DKK', vatRate: 25, scale: 7.5, identifiers: { vatNumber: 'DK12345678', companyRegistrationNumber: '12345678', personalTin: '010185-1234' }, invalidVat: 'DK123', expectedExportContains: 'NessieCountryTaxExport' },
  EE: { entityName: 'DemoTech OÜ', currency: 'EUR', vatRate: 24, scale: 1, identifiers: { vatNumber: 'EE100000007', companyRegistrationNumber: '12345678', personalTin: '37605030299' }, invalidVat: 'EE123', expectedExportContains: 'NessieCountryTaxExport', expectDistributedModel: 'distributed_profit' },
  ES: { entityName: 'MadridSoft S.L.', currency: 'EUR', vatRate: 21, scale: 1, identifiers: { vatNumber: 'ESB12345674', companyRegistrationNumber: 'B12345674', personalTin: '12345678Z' }, invalidVat: 'ES123', expectedExportContains: '15-03-2026' },
  FI: { entityName: 'HelsinkiApps Oy', currency: 'EUR', vatRate: 25.5, scale: 1, identifiers: { vatNumber: 'FI20774740', companyRegistrationNumber: '0112038-9', personalTin: '010185-123A' }, invalidVat: 'FI123', expectedExportContains: 'NessieCountryTaxExport' },
  FR: { entityName: 'Atelier Numérique SAS', currency: 'EUR', vatRate: 20, scale: 1, identifiers: { vatNumber: 'FR27552032534', companyRegistrationNumber: '552032534', personalTin: '1234567890123' }, invalidVat: 'FR123', expectedExportContains: 'JournalCode|JournalLib|EcritureNum|EcritureDate|' },
  GB: { entityName: 'Acme Digital Ltd', currency: 'GBP', vatRate: 20, scale: 1, identifiers: { vatNumber: 'GB999999973', companyRegistrationNumber: '12345678', personalTin: 'AB123456C' }, invalidVat: 'GB12', expectedExportContains: '"box1_vat_due_sales"' },
  GR: { entityName: 'AegeanCloud IKE', currency: 'EUR', vatRate: 24, scale: 1, identifiers: { vatNumber: 'EL094014201', companyRegistrationNumber: '123456789012', personalTin: '123456789' }, invalidVat: 'GR123456789', expectedExportContains: 'NessieCountryTaxExport' },
  HR: { entityName: 'ZagrebCode d.o.o.', currency: 'EUR', vatRate: 25, scale: 1, identifiers: { vatNumber: 'HR12345678903', companyRegistrationNumber: '080123453', personalTin: '12345678903' }, invalidVat: 'HR123', expectedExportContains: 'NessieCountryTaxExport' },
  HU: { entityName: 'BudapestTech Kft.', currency: 'HUF', vatRate: 27, scale: 400, identifiers: { vatNumber: 'HU12345678', companyRegistrationNumber: '01-09-123456', personalTin: '8123456789' }, invalidVat: 'HU123', expectedExportContains: 'NessieCountryTaxExport' },
  IE: { entityName: 'DublinCloud Ltd', currency: 'EUR', vatRate: 23, scale: 1, identifiers: { vatNumber: 'IE1234567T', companyRegistrationNumber: '654321', personalTin: '1234567FA' }, invalidVat: 'IE123', expectedExportContains: 'NessieCountryTaxExport' },
  IT: { entityName: 'MilanoTech S.r.l.', currency: 'EUR', vatRate: 22, scale: 1, identifiers: { vatNumber: 'IT01234567897', companyRegistrationNumber: '01234567897', personalTin: 'RSSMRA85M01H501Z' }, invalidVat: 'IT123', expectedExportContains: 'NessieCountryTaxExport' },
  LT: { entityName: 'VilniusStack UAB', currency: 'EUR', vatRate: 21, scale: 1, identifiers: { vatNumber: 'LT100001234512', companyRegistrationNumber: '301234567', personalTin: '38501010012' }, invalidVat: 'LT123', expectedExportContains: 'NessieCountryTaxExport' },
  LU: { entityName: 'LuxFinTech S.à r.l.', currency: 'EUR', vatRate: 17, scale: 1, identifiers: { vatNumber: 'LU26375245', companyRegistrationNumber: 'B123456', personalTin: '1985010112345' }, invalidVat: 'LU123', expectedExportContains: 'version="FAIA-2.01"' },
  LV: { entityName: 'RigaCloud SIA', currency: 'EUR', vatRate: 21, scale: 1, identifiers: { vatNumber: 'LV40001234567', companyRegistrationNumber: '40001234567', personalTin: '322001-12345' }, invalidVat: 'LV123', expectedExportContains: 'NessieCountryTaxExport', expectDistributedModel: 'distributed_profit' },
  MT: { entityName: 'Harbourline Tech Ltd', currency: 'EUR', vatRate: 18, scale: 1, identifiers: { vatNumber: 'MT12345678', companyRegistrationNumber: 'C12345', personalTin: '1234567M' }, invalidVat: 'MT123', expectedExportContains: 'NessieCountryTaxExport', expectDistributedModel: 'full_imputation' },
  NL: { entityName: 'KanaalSoft B.V.', currency: 'EUR', vatRate: 21, scale: 1, identifiers: { vatNumber: 'NL850123458B01', companyRegistrationNumber: '81234567', personalTin: '123456789' }, invalidVat: 'NL123', expectedExportContains: 'NessieCountryTaxExport' },
  PL: { entityName: 'VistulaSoft sp. z o.o.', currency: 'PLN', vatRate: 23, scale: 4.2, identifiers: { vatNumber: 'PL5260250274', companyRegistrationNumber: '0000123456', personalTin: '90010112349' }, invalidVat: 'PL123', expectedExportContains: 'NessieCountryTaxExport' },
  PT: { entityName: 'LisboaApps Lda', currency: 'EUR', vatRate: 23, scale: 1, identifiers: { vatNumber: 'PT501964843', companyRegistrationNumber: '501964843', personalTin: '201234567' }, invalidVat: 'PT123', expectedExportContains: 'NessieCountryTaxExport' },
  RO: { entityName: 'BucurestiDev S.R.L.', currency: 'RON', vatRate: 21, scale: 5, identifiers: { vatNumber: 'RO12345678', companyRegistrationNumber: 'J40/1234/2026', personalTin: '1850101400123' }, invalidVat: 'RO1', expectedExportContains: 'NessieCountryTaxExport' },
  SE: { entityName: 'StockholmTech AB', currency: 'SEK', vatRate: 25, scale: 11, identifiers: { vatNumber: 'SE559123456101', companyRegistrationNumber: '559123-4561', personalTin: '19850101-1234' }, invalidVat: 'SE123', expectedExportContains: '#FLAGGA 0' },
  SI: { entityName: 'LjubljanaSoft d.o.o.', currency: 'EUR', vatRate: 22, scale: 1, identifiers: { vatNumber: 'SI50223054', companyRegistrationNumber: '1234567000', personalTin: '12345678' }, invalidVat: 'SI123', expectedExportContains: 'NessieCountryTaxExport' },
  SK: { entityName: 'BratislavaApps s.r.o.', currency: 'EUR', vatRate: 23, scale: 1, identifiers: { vatNumber: 'SK2021234567', companyRegistrationNumber: '12345678', personalTin: '8501011234' }, invalidVat: 'SK123', expectedExportContains: 'NessieCountryTaxExport' },
}

function buildDemoRequest(cc: EuUkCountryCode, fx: CountryDemoFixture): CountryTaxCalculationRequest {
  const s = fx.scale
  return CountryTaxCalculationRequestSchema.parse({
    countryCode: cc,
    taxYear: 2026,
    entityKind: 'company',
    entityName: fx.entityName,
    vatRegistered: true,
    isSme: true,
    invoices: [
      { id: `${cc}-inv-1`, date: '2026-03-15', number: `${cc}-2026-0001`, customerName: 'Domestic Client Ltd', customerCountry: cc, netAmount: Math.round(180_000 * s), vatRatePercent: fx.vatRate, vatTreatment: 'domestic_standard', currency: fx.currency },
      { id: `${cc}-inv-2`, date: '2026-06-20', number: `${cc}-2026-0002`, customerName: 'EU Partner GmbH', customerCountry: cc === 'DE' ? 'FR' : 'DE', netAmount: Math.round(40_000 * s), vatRatePercent: 0, vatTreatment: 'intra_eu_b2b', currency: fx.currency },
      { id: `${cc}-inv-3`, date: '2026-09-10', number: `${cc}-2026-0003`, customerName: 'US Global Inc', customerCountry: 'US', netAmount: Math.round(20_000 * s), vatRatePercent: 0, vatTreatment: 'export_non_eu', currency: fx.currency },
    ],
    receipts: [
      { id: `${cc}-rcpt-1`, date: '2026-02-10', number: `${cc}-RCPT-001`, supplierName: 'Local Office & Hardware', supplierCountry: cc, category: 'operating_expense', netAmount: Math.round(30_000 * s), vatRatePercent: fx.vatRate, vatDeductiblePercent: 100, reverseCharge: false },
      { id: `${cc}-rcpt-2`, date: '2026-05-12', number: `${cc}-RCPT-002`, supplierName: 'Client Dinner Bistro', supplierCountry: cc, category: 'entertainment_non_deductible', netAmount: Math.round(2_000 * s), vatRatePercent: fx.vatRate, vatDeductiblePercent: 0, reverseCharge: false },
      { id: `${cc}-rcpt-3`, date: '2026-08-01', number: `${cc}-RCPT-003`, supplierName: 'Cloud Infra EU', supplierCountry: cc === 'IE' ? 'NL' : 'IE', category: 'professional_services', netAmount: Math.round(10_000 * s), vatRatePercent: fx.vatRate, vatDeductiblePercent: 100, reverseCharge: true, ...(cc === 'GB' ? { gbPurchaseTreatment: 'international_services' } : {}) },
    ],
    employees: [
      { id: `${cc}-emp-1`, name: 'Lead Engineer', annualGrossSalary: Math.round(50_000 * s), isDirector: false, churchTaxOptIn: false },
    ],
    dividendDistribution: { grossAmount: Math.round(40_000 * s), recipientKind: 'resident_individual', nonDom: false },
    personalCapitalGain: { amount: Math.round(15_000 * s), assetClass: 'crypto', holdingMonths: 18 },
    soleTraderAnnualProfit: Math.round(45_000 * s),
    priorLossesBroughtForward: 0,
  })
}

test('default registry covers all 28 EU27 + UK jurisdictions with distinct handler classes', () => {
  const registry = createDefaultCountryFinanceRegistry()
  const codes = registry.listHandlers().map(h => h.countryCode).sort()
  assert.deepEqual(codes, [...EU_UK_COUNTRY_CODES].sort())
  assert.equal(codes.length, 28)
  const uniqueClasses = new Set(registry.listHandlers().map(h => h.handlerClassName))
  assert.equal(uniqueClasses.size, 28, 'every country must have its own dedicated injectable subclass')
})

for (const cc of EU_UK_COUNTRY_CODES) {
  test(`end-to-end 2026 demo data, receipts, VAT, CIT, payroll, personal taxes & export proof: ${cc}`, () => {
    const registry = createDefaultCountryFinanceRegistry()
    const handler = registry.get(cc)
    const fx = DEMO_FIXTURES[cc]
    const request = buildDemoRequest(cc, fx)

    const { result, artifacts } = handler.calculateTaxSuite(request, fx.identifiers)
    const parsed = CountryTaxCalculationResultSchema.parse(result)

    assert.equal(parsed.countryCode, cc)
    assert.equal(parsed.currency, fx.currency)
    assert.equal(parsed.identifierChecks.length, 3)
    for (const check of parsed.identifierChecks) {
      assert.equal(check.valid, true, `${cc} ${check.kind} (${check.value}) failed: ${check.reason}`)
    }
    const invalidCheck = handler.validateIdentifiers({ vatNumber: fx.invalidVat })
    assert.equal(invalidCheck[0]?.valid, false, `${cc} must reject malformed VAT ${fx.invalidVat}`)

    // VAT proof: domestic output + reverse charge output - deductible input (entertainment 0% deductible)
    const expectedOutputVat = Math.round(Math.round(180_000 * fx.scale) * fx.vatRate) / 100
    const expectedRcVat = Math.round(Math.round(10_000 * fx.scale) * fx.vatRate) / 100
    const expectedInputVat = Math.round(
      (Math.round(30_000 * fx.scale) + Math.round(10_000 * fx.scale)) * fx.vatRate,
    ) / 100
    assert.equal(parsed.vat.outputVat, expectedOutputVat)
    assert.equal(parsed.vat.reverseChargeOutputVat, expectedRcVat)
    assert.equal(parsed.vat.deductibleInputVat, expectedInputVat)
    const expectedNetVat = Math.round((expectedOutputVat + expectedRcVat - expectedInputVat) * 100) / 100
    assert.equal(parsed.vat.netVatPayable, expectedNetVat)

    // Payroll proof: exact net pay identity & positive employer cost
    assert.equal(parsed.payroll.employees.length, 1)
    const emp = parsed.payroll.employees[0]!
    assert.equal(
      Math.round((emp.grossSalary - emp.incomeTax - emp.employeeSocial) * 100) / 100,
      emp.netPay,
      `${cc} employee netPay identity`,
    )
    assert.ok(emp.netPay > 0 && emp.netPay <= emp.grossSalary, `${cc} netPay bounded`)
    assert.ok(parsed.payroll.totalEmployerCost >= parsed.payroll.totalGrossPayroll, `${cc} employer cost >= gross`)

    // Corporate tax proof: entertainment non-deductible add-back & model invariants
    assert.equal(parsed.corporateTax.nonDeductibleAdjustments, Math.round(2_000 * fx.scale))
    assert.equal(parsed.corporateTax.distributionModel, fx.expectDistributedModel ?? 'accrual')
    assert.ok(parsed.corporateTax.totalCorporateTax > 0, `${cc} must compute positive corporate/distributed tax`)
    assert.equal(
      Math.round((parsed.corporateTax.accountingProfitBeforeTax - parsed.corporateTax.totalCorporateTax) * 100) / 100,
      parsed.corporateTax.netProfitAfterTax,
    )

    // Personal dividend, CGT/crypto, sole trader proof (distributed-profit CIT deducts from gross allocation)
    const distCit = fx.expectDistributedModel === 'distributed_profit' ? parsed.corporateTax.totalCorporateTax : 0
    const expectedDivNet = Math.round(
      (parsed.personalAndDistribution.dividendGross - distCit - parsed.personalAndDistribution.dividendTaxWithheld)
      * 100,
    ) / 100
    assert.equal(expectedDivNet, parsed.personalAndDistribution.dividendNetCash)
    assert.ok(parsed.personalAndDistribution.soleTraderNetTakeHome > 0, `${cc} sole trader take-home > 0`)

    // Statutory export artifact proof
    assert.ok(artifacts.length >= 1, `${cc} must emit at least one statutory export artifact`)
    const primary = artifacts[0]!
    assert.ok(primary.content.byteLength > 50, `${cc} export must be non-empty`)
    const text = primary.content.toString('utf8')
    assert.ok(
      text.includes(fx.expectedExportContains),
      `${cc} export (${primary.filename}) should include ${fx.expectedExportContains}`,
    )
  })
}

test('country-specific statutory edge cases: GB marginal relief, DE DATEV field 22, DK 1-emp AUB=0, MT 6/7ths, DE 12m crypto', () => {
  const registry = createDefaultCountryFinanceRegistry()

  // GB: £120k profit sits in marginal relief band (19% on £50k + 26.5% on £70k = £28,050)
  const gbHandler = registry.get('GB')
  const gbReq = CountryTaxCalculationRequestSchema.parse({
    countryCode: 'GB', taxYear: 2026, entityKind: 'company', entityName: 'Acme Digital Ltd',
    vatRegistered: true, isSme: true,
    invoices: [{ id: '1', date: '2026-06-01', number: 'INV-1', customerName: 'UK Co', customerCountry: 'GB', netAmount: 120_000, vatRatePercent: 20, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  })
  const gbOut = gbHandler.calculateTaxSuite(gbReq)
  assert.equal(gbOut.result.corporateTax.totalCorporateTax, 28_050)
  assert.equal(gbOut.result.vat.boxes.box1_vat_due_sales, 24_000)

  // DE: DATEV EXTF header has "EUR" in field 22 (0-indexed 21) and 18-month crypto is 0%
  const deOut = registry.get('DE').calculateTaxSuite(buildDemoRequest('DE', DEMO_FIXTURES.DE))
  const headerLine = deOut.artifacts[0]!.content.toString('utf8').replace(/^\ufeff/, '').split('\r\n')[0]!
  assert.equal(headerLine.split(';')[21], '"EUR"', 'DATEV EXTF currency must be field 22')
  assert.equal(deOut.result.personalAndDistribution.capitalGainTax, 0, 'DE crypto held >12 months is exempt')

  // DK: 1-employee firm gets DKK 2,821 first-employee AUB deduction (7,745 - 2,821 = 4,924)
  const dkOut = registry.get('DK').calculateTaxSuite(buildDemoRequest('DK', DEMO_FIXTURES.DK))
  assert.equal(dkOut.result.payroll.totalEmployerSocialContributions, 4_924)

  // MT (P0.3): Company CIT stays 35% (€35,000) when no dividend is declared; 6/7ths refund is separate
  const mtReq = CountryTaxCalculationRequestSchema.parse({
    countryCode: 'MT', taxYear: 2026, entityKind: 'company', entityName: 'Harbourline Tech Ltd',
    vatRegistered: true, isSme: true,
    invoices: [{ id: '1', date: '2026-06-01', number: 'MT-1', customerName: 'Client', customerCountry: 'MT', netAmount: 100_000, vatRatePercent: 18, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  })
  const mtOut = registry.get('MT').calculateTaxSuite(mtReq)
  assert.equal(mtOut.result.corporateTax.totalCorporateTax, 35_000)
  assert.equal(mtOut.result.corporateTax.shareholderRefundEstimate, 0)

  // Astra statutory regression vectors (P1.1-P1.18):
  // FI 2027 18% CIT
  const fi2027 = registry.get('FI').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'FI', taxYear: 2027, entityKind: 'company', entityName: 'Suomi Oy',
    vatRegistered: true, isSme: true,
    invoices: [{ id: '1', date: '2027-06-01', number: 'FI-1', customerName: 'C', customerCountry: 'FI', netAmount: 100_000, vatRatePercent: 25.5, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }))
  assert.equal(fi2027.result.corporateTax.totalCorporateTax, 18_000)

  // IE pre-7-Oct-2026 CGT 33% -> (11270 - 1270) * 33% = 3300
  const ieCgt = registry.get('IE').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'IE', taxYear: 2026, entityKind: 'personal', entityName: 'Irish Individual',
    vatRegistered: false, isSme: true, invoices: [], receipts: [], employees: [],
    personalCapitalGain: { amount: 11_270, assetClass: 'listed_shares', disposalDate: '2026-05-01' },
  }))
  assert.equal(ieCgt.result.personalAndDistribution.capitalGainTax, 3_300)

  // UK marginal relief with 3 associated companies -> £25,000 on £100k; sole director disallowed EA
  const ukAssoc = registry.get('GB').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'GB', taxYear: 2026, entityKind: 'company', entityName: 'Assoc UK Ltd',
    vatRegistered: true, isSme: true, associatedCompaniesCount: 3, claimEmploymentAllowance: true,
    invoices: [{ id: '1', date: '2026-06-01', number: 'UK-A', customerName: 'C', customerCountry: 'GB', netAmount: 156_750, vatRatePercent: 20, vatTreatment: 'domestic_standard' }],
    receipts: [],
    employees: [{ id: 'd1', name: 'Sole Director', annualGrossSalary: 50_000, isDirector: true }],
  }))
  assert.equal(ukAssoc.result.payroll.employmentAllowanceApplied, 0)
  assert.equal(ukAssoc.result.corporateTax.totalCorporateTax, 25_000)

  // SK 5-tier minimum tax (€6m rev, €1k profit -> €11,520)
  const skMin = registry.get('SK').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'SK', taxYear: 2026, entityKind: 'company', entityName: 'SK Big s.r.o.',
    vatRegistered: true, isSme: false, annualTurnoverOverride: 6_000_000,
    invoices: [{ id: '1', date: '2026-06-01', number: 'SK-1', customerName: 'C', customerCountry: 'SK', netAmount: 1_000, vatRatePercent: 23, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }))
  assert.equal(skMin.result.corporateTax.totalCorporateTax, 11_520)

  // ES €2m ERD SME (23% -> €23,000) & FR €11m turnover (25% -> €25,000)
  const esSme = registry.get('ES').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'ES', taxYear: 2026, entityKind: 'company', entityName: 'ES S.L.',
    vatRegistered: true, isSme: true, annualTurnoverOverride: 2_000_000,
    invoices: [{ id: '1', date: '2026-06-01', number: 'ES-1', customerName: 'C', customerCountry: 'ES', netAmount: 100_000, vatRatePercent: 21, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }))
  assert.equal(esSme.result.corporateTax.totalCorporateTax, 23_000)

  const frBig = registry.get('FR').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'FR', taxYear: 2026, entityKind: 'company', entityName: 'FR SAS',
    vatRegistered: true, isSme: true, annualTurnoverOverride: 11_000_000,
    invoices: [{ id: '1', date: '2026-06-01', number: 'FR-1', customerName: 'C', customerCountry: 'FR', netAmount: 100_000, vatRatePercent: 20, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }))
  assert.equal(frBig.result.corporateTax.totalCorporateTax, 25_000)

  // DE Munich 490% Hebesatz -> €17,150 GewSt & CY €100k salary -> €8,713.55 employee social
  const deMunich = registry.get('DE').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'DE', taxYear: 2026, entityKind: 'company', entityName: 'Munich GmbH',
    vatRegistered: true, isSme: true, localMultiplier: 490,
    invoices: [{ id: '1', date: '2026-06-01', number: 'DE-M', customerName: 'C', customerCountry: 'DE', netAmount: 100_000, vatRatePercent: 19, vatTreatment: 'domestic_standard' }],
    receipts: [], employees: [],
  }))
  assert.equal(
    deMunich.result.corporateTax.breakdown.find(item => item.code === 'local_trade_tax')?.amount,
    17_150,
  )
  assert.equal(deMunich.result.corporateTax.surchargesAndLocalTradeTax, 17_975)

  const cyPay = registry.get('CY').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'CY', taxYear: 2026, entityKind: 'company', entityName: 'CY Ltd',
    vatRegistered: true, isSme: true, invoices: [], receipts: [],
    employees: [{ id: 'e1', name: 'Exec', annualGrossSalary: 100_000 }],
  }))
  assert.equal(cyPay.result.payroll.totalEmployeeSocialContributions, 8_713.55)

  // NL 15% dividend WHT (€15,000 on €100k)
  const nlDiv = registry.get('NL').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'NL', taxYear: 2026, entityKind: 'company', entityName: 'NL BV',
    vatRegistered: true, isSme: true, invoices: [], receipts: [], employees: [],
    dividendDistribution: { grossAmount: 100_000, recipientKind: 'resident_individual' },
  }))
  assert.equal(nlDiv.result.personalAndDistribution.dividendTaxWithheld, 15_000)
})

test('injectable DI override via registry.fork().override() customises tax & export without mutating default registry', async () => {
  class BavariaMunichDeHandler extends DeCountryFinanceHandler {
    override calculateCorporateTax(
      request: CountryTaxCalculationRequest,
      employerPayrollCost: number,
    ) {
      // Munich Hebesatz 490% -> GewSt = 3.5% * 4.9 = 17.15% (vs Berlin 410% = 14.35%)
      const base = super.calculateCorporateTax({ ...request, localMultiplier: 490 }, employerPayrollCost)
      return base
    }

    override transformExportRow(_source: string, row: Record<string, unknown>): Record<string, unknown> {
      return { ...row, amount: `EUR ${String(row.amount ?? '')}` }
    }

    override generateCountryExports(
      request: CountryTaxCalculationRequest,
      summary: Parameters<DeCountryFinanceHandler['generateCountryExports']>[1],
    ): CountryExportArtifact[] {
      const base = super.generateCountryExports(request, summary)
      return base.map(art => ({
        ...art,
        dialect: 'DATEV EXTF v700 (Munich Override)',
        content: Buffer.from(art.content.toString('utf8').replace('"Nessie"', '"Munich Override"'), 'utf8'),
      }))
    }
  }

  const defaultRegistry = createDefaultCountryFinanceRegistry()
  const forked = defaultRegistry.fork().override('DE', new BavariaMunichDeHandler())

  const req = buildDemoRequest('DE', DEMO_FIXTURES.DE)
  const berlin = defaultRegistry.get('DE').calculateTaxSuite(req)
  const munich = forked.get('DE').calculateTaxSuite(req)

  assert.equal(berlin.result.handlerClass, 'DeCountryFinanceHandler')
  assert.equal(munich.result.handlerClass, 'BavariaMunichDeHandler')
  assert.ok(munich.result.corporateTax.totalCorporateTax > berlin.result.corporateTax.totalCorporateTax)
  assert.ok(munich.artifacts[0]!.content.toString('utf8').includes('"Munich Override"'))
  assert.ok(!berlin.artifacts[0]!.content.toString('utf8').includes('"Munich Override"'))

  // Also prove injectable handler integration with renderAccountantPackage
  const model = AccountantPackageModelSchema.parse({
    ...internalAccountantPackage,
    id: 'de-custom',
    country: 'DE',
    originals: false,
    parts: [{ source: 'receipts', fields: ['number', 'amount'], filename: 'receipts.csv', format: 'csv' }],
    requirements: [],
  })
  const data = emptyEvidence({ organizationId: 'org', teamId: 'team' }, accountantPeriod('2026-06'), new Date(), 'Europe/Berlin')
  data.rows.receipts.push({ id: 'r1', number: 'RE-1', amount: '119.00' })
  const zipBytes = await withAccountantArchive(async (add, finish) => {
    await renderAccountantPackage(model, data, async () => null, add, [], false, forked.get('DE'))
    const archive = await finish()
    return buffer(archive.openStream())
  })
  const zip = new AdmZip(zipBytes)
  const manifest = JSON.parse(zip.readAsText('manifest.json'))
  assert.equal(manifest.countryHandler, 'BavariaMunichDeHandler')
  assert.ok(zip.readAsText('receipts.csv').includes('EUR 119.00'))
})

test('Astra Round 2 statutory, date/FX, reverse-charge export & VAT-example regression suite', () => {
  const registry = createDefaultCountryFinanceRegistry()

  // Every handler's own vatExample must pass its own validator; punctuation-only taxId must fail
  for (const h of registry.listHandlers()) {
    const ok = h.validateIdentifiers({ vatNumber: h.spec.identifiers.vatExample })
    assert.equal(ok[0]?.valid, true, `${h.countryCode} vatExample ${h.spec.identifiers.vatExample} failed`)
    const badTax = h.validateIdentifiers({ taxId: '----' })
    assert.equal(badTax[0]?.valid, false, `${h.countryCode} must reject taxId ----`)
  }

  // Malta: 0 CIT -> 0 shareholder refund estimate even with distribution
  const mtZero = registry.get('MT').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'MT', taxYear: 2026, entityKind: 'company', entityName: 'Zero MT Ltd',
    invoices: [], receipts: [], employees: [],
    dividendDistribution: { grossAmount: 10_000, recipientKind: 'resident_individual' },
  }))
  assert.equal(mtZero.result.corporateTax.totalCorporateTax, 0)
  assert.equal(mtZero.result.corporateTax.shareholderRefundEstimate, 0)

  // Spain 2025 ERD €24k, 2026 ERD €23k, non-SME €25k; Slovakia 2025 min tax €3,840 vs 2026 €11,520
  const es2025 = registry.get('ES').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'ES', taxYear: 2025, entityKind: 'company', entityName: 'ES S.L.', isSme: true,
    annualTurnoverOverride: 2_000_000,
    invoices: [{ id: '1', date: '2025-06-01', number: 'E1', customerName: 'C', customerCountry: 'ES', netAmount: 100_000, vatRatePercent: 21, vatTreatment: 'domestic_standard' }],
  }))
  assert.equal(es2025.result.corporateTax.totalCorporateTax, 24_000)

  const esLarge = registry.get('ES').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'ES', taxYear: 2026, entityKind: 'company', entityName: 'ES Corp S.A.', isSme: false,
    annualTurnoverOverride: 2_000_000,
    invoices: [{ id: '1', date: '2026-06-01', number: 'E2', customerName: 'C', customerCountry: 'ES', netAmount: 100_000, vatRatePercent: 21, vatTreatment: 'domestic_standard' }],
  }))
  assert.equal(esLarge.result.corporateTax.totalCorporateTax, 25_000)

  const sk2025 = registry.get('SK').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'SK', taxYear: 2025, entityKind: 'company', entityName: 'SK 2025 s.r.o.', isSme: false,
    annualTurnoverOverride: 6_000_000,
    invoices: [{ id: '1', date: '2025-06-01', number: 'S1', customerName: 'C', customerCountry: 'SK', netAmount: 1_000, vatRatePercent: 23, vatTreatment: 'domestic_standard' }],
  }))
  assert.equal(sk2025.result.corporateTax.totalCorporateTax, 3_840)

  // Invalid calendar date (2026-02-31), stale 1990 FX date, and 0% domestic_standard must be rejected
  assert.throws(() => registry.get('GB').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'GB', taxYear: 2026, entityKind: 'company', entityName: 'Bad Date Ltd',
    invoices: [{ id: '1', date: '2026-02-31', number: 'B1', customerName: 'C', customerCountry: 'GB', netAmount: 1_000, vatRatePercent: 20, vatTreatment: 'domestic_standard' }],
  })))
  assert.throws(() => registry.get('DE').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'DE', taxYear: 2026, entityKind: 'company', entityName: 'Bad FX GmbH',
    invoices: [{ id: '1', date: '2026-06-01', number: 'F1', customerName: 'US', customerCountry: 'US', netAmount: 100, vatRatePercent: 0, vatTreatment: 'export_non_eu', currency: 'USD', fxRateToFunctional: 0.8, fxRateDate: '1990-01-01' }],
  })))
  assert.throws(() => registry.get('GB').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'GB', taxYear: 2026, entityKind: 'company', entityName: 'Zero Std Ltd',
    invoices: [{ id: '1', date: '2026-06-01', number: 'Z1', customerName: 'C', customerCountry: 'GB', netAmount: 1_000, vatRatePercent: 0, vatTreatment: 'domestic_standard' }],
  })))

  // UK: 90-day period auto-scales limits & pro-rates payroll; director + £1k employee gets £0 EA
  const ukQ1 = registry.get('GB').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'GB', taxYear: 2026, periodStart: '2026-04-06', periodEnd: '2026-07-04',
    entityKind: 'company', entityName: 'Q1 UK Ltd', claimEmploymentAllowance: true,
    invoices: [{ id: '1', date: '2026-05-01', number: 'Q1', customerName: 'C', customerCountry: 'GB', netAmount: 100_000, vatRatePercent: 20, vatTreatment: 'domestic_standard' }],
    employees: [
      { id: 'd1', name: 'Director', annualGrossSalary: 50_000, isDirector: true },
      { id: 'e2', name: 'Casual', annualGrossSalary: 1_000, isDirector: false },
    ],
  }))
  assert.equal(ukQ1.result.payroll.employmentAllowanceApplied, 0)
  assert.ok(ukQ1.result.corporateTax.taxableProfit > 80_000, 'Q1 payroll must be pro-rated, not full-year')

  // CY uncapped 2% Social Cohesion Fund (+€621.92 on €100k), RO real estate 3% + default foreign 16%, NL Box 3 = 0
  const cyEr = registry.get('CY').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'CY', taxYear: 2026, entityKind: 'company', entityName: 'CY Co',
    employees: [{ id: 'e1', name: 'Exec', annualGrossSalary: 100_000 }],
  }))
  // 68904 * 10.5% (7234.92) + 100000 * 2.9% GeSY (2900) + 100000 * 2.0% SCF (2000) = 12134.92
  assert.equal(cyEr.result.payroll.totalEmployerSocialContributions, 12_134.92)

  const roRe = registry.get('RO').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'RO', taxYear: 2026, entityKind: 'personal', entityName: 'RO Person',
    personalCapitalGain: { amount: 100_000, assetClass: 'real_estate', holdingMonths: 24 },
  }))
  assert.equal(roRe.result.personalAndDistribution.capitalGainTax, 3_000)

  const nlBox3 = registry.get('NL').calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
    countryCode: 'NL', taxYear: 2026, entityKind: 'personal', entityName: 'NL Person',
    personalCapitalGain: { amount: 100_000, assetClass: 'listed_shares', holdingMonths: 12 },
  }))
  assert.equal(nlBox3.result.personalAndDistribution.capitalGainTax, 0)

  // Reverse-charge €100 invoice at 20% must emit 0 output VAT in ALL 5 custom exports (CZ, DE, FR, SE, LU)
  for (const cc of ['CZ', 'DE', 'FR', 'SE', 'LU'] as const) {
    const out = registry.get(cc).calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
      countryCode: cc, taxYear: 2026, entityKind: 'company', entityName: `RC ${cc} Co`,
      invoices: [{
        id: 'rc1', date: '2026-06-01', number: 'RC-1', customerName: 'EU "Client"',
        customerCountry: cc === 'DE' ? 'FR' : 'DE', netAmount: 100, vatRatePercent: 20, vatTreatment: 'reverse_charge',
      }],
    }), DEMO_FIXTURES[cc].identifiers)
    assert.equal(out.result.vat.outputVat, 0, `${cc} RC outputVat must be 0`)
    const body = out.artifacts[0]!.content.toString('utf8')
    assert.ok(!body.includes('120,00') && !body.includes('120.00'), `${cc} export must not add 20% VAT to RC invoice`)
  }
})

test('Astra Round 3: UK CTM03925, period/taxYear guard, RO grossProceeds, LU NWT credit & strict fork', () => {
  const reg = createDefaultCountryFinanceRegistry()
  const run = (cc: EuUkCountryCode, body: Record<string, unknown>) =>
    reg.get(cc).calculateTaxSuite(CountryTaxCalculationRequestSchema.parse({
      countryCode: cc, taxYear: 2026, entityKind: 'company', entityName: `${cc} Co`, ...body,
    })).result
  const ukAbgh = (netAmount: number, abgh: number) => run('GB', {
    exemptAbghDistributions: abgh,
    invoices: [{
      id: '1', date: '2026-06-01', number: 'UK-1', customerName: 'C', customerCountry: 'GB',
      netAmount, vatRatePercent: 20, vatTreatment: 'domestic_standard',
    }],
  }).corporateTax.totalCorporateTax
  assert.equal(ukAbgh(85_000, 15_000), 19_337.5)
  assert.equal(ukAbgh(90_000, 15_000), 20_635.71)
  for (const [periodStart, periodEnd] of [['2025-01-01', '2025-12-31'], ['2027-01-01', '2027-12-31']] as const) {
    assert.throws(() => run('GB', { periodStart, periodEnd }), /tax_year_period_mismatch/)
  }
  assert.equal(run('GB', { periodStart: '2026-04-06', periodEnd: '2027-04-05' }).taxYear, 2026)
  const roGross = run('RO', {
    entityKind: 'personal',
    personalCapitalGain: { amount: 100_000, grossProceeds: 500_000, assetClass: 'real_estate', holdingMonths: 24 },
  })
  assert.equal(roGross.personalAndDistribution.capitalGainTax, 15_000)
  // LU NWT (ACD I.Fort. n° 56 Ex. 7 & Ex. 12): §8(2) min reduced directly by prior CIT; §8a floor is reduced min (€0)
  const lu = (unw: number, cit: number, res?: boolean) => run('LU', {
    unitaryNetWorth: unw, balanceSheetTotal: 2_500_000, priorYearCitForNwtCredit: cit,
    ...(res ? { nwtFiveYearReserveElected: true } : {}),
  }).corporateTax.totalCorporateTax
  assert.deepEqual(
    [lu(0, 1_815), lu(600_000, 5_000), lu(2_000_000, 5_000), lu(2_000_000, 5_000, true), lu(2_000_000, 20_000, true)],
    [3_000, 3_000, 10_000, 5_000, 0],
  )
  class MultiArgDe extends DeCountryFinanceHandler { constructor(_a: string, _b: number) { super() } }
  const fixed = { now: () => new Date('2026-06-01T00:00:00Z') }
  assert.throws(() => reg.fork().override('DE', Object.assign({}, reg.get('DE'))).fork(fixed),
    /override_requires_factory_for_fork_deps/)
  assert.throws(() => reg.fork().override('DE', new MultiArgDe('x', 1)).fork(fixed),
    /override_requires_factory_for_fork_deps/)
})
