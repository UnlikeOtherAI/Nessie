import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
  CountryTaxInvoiceInput,
  CountryTaxReceiptInput,
} from '@nessie/schemas/finance-country-tax'
import {
  assertSupportedTaxPeriod,
  assertValidInvoiceVatTreatment,
  computeInvoiceOutputVat,
  convertDocumentToFunctional,
  escapeXml,
  type FunctionalConversionResult,
  type MoneyRounder,
} from './tax-math.js'
import type {
  CountryExportArtifact,
  CountryJurisdictionSpec,
} from './types.js'

const CP437_MAP: Record<string, number> = {
  '\u00c7': 0x80, '\u00fc': 0x81, '\u00e9': 0x82, '\u00e2': 0x83,
  '\u00e4': 0x84, '\u00e0': 0x85, '\u00e5': 0x86, '\u00e7': 0x87,
  '\u00ea': 0x88, '\u00eb': 0x89, '\u00e8': 0x8a, '\u00ef': 0x8b,
  '\u00ee': 0x8c, '\u00ec': 0x8d, '\u00c4': 0x8e, '\u00c5': 0x8f,
  '\u00c9': 0x90, '\u00e6': 0x91, '\u00c6': 0x92, '\u00f4': 0x93,
  '\u00f6': 0x94, '\u00f2': 0x95, '\u00fb': 0x96, '\u00f9': 0x97,
  '\u00ff': 0x98, '\u00d6': 0x99, '\u00dc': 0x9a, '\u00a3': 0x9c,
  '\u00e1': 0xa0, '\u00ed': 0xa1, '\u00f3': 0xa2, '\u00fa': 0xa3,
  '\u00f1': 0xa4, '\u00d1': 0xa5, '\u00df': 0xe1,
}

export type PreparedExportInvoice = {
  inv: CountryTaxInvoiceInput
  conv: FunctionalConversionResult
  vat: number
  gross: number
  originalVat: number
  originalGross: number
}

export type PreparedExportReceipt = {
  rcpt: CountryTaxReceiptInput
  conv: FunctionalConversionResult
  rawVat: number
  dedVat: number
  nonDedVat: number
  expDebit: number
  supplierCredit: number
  origRawVat: number
  origDedVat: number
  origExpDebit: number
  origSupplierCredit: number
}

export function prepareExportDocuments(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  round: MoneyRounder,
): {
  periodStart: string
  periodEnd: string
  invoices: PreparedExportInvoice[]
  receipts: PreparedExportReceipt[]
} {
  const { periodStart, periodEnd } = assertSupportedTaxPeriod(request)
  const invoices = request.invoices.map(inv => {
    assertValidInvoiceVatTreatment(inv)
    const conv = convertDocumentToFunctional('invoice', inv, spec.currency, periodStart, periodEnd, round)
    const vat = computeInvoiceOutputVat(
      { netAmount: conv.functionalNet, vatRatePercent: inv.vatRatePercent, vatTreatment: inv.vatTreatment },
      request.vatRegistered,
      round,
    )
    const originalVat = computeInvoiceOutputVat(
      { netAmount: conv.originalNet, vatRatePercent: inv.vatRatePercent, vatTreatment: inv.vatTreatment },
      request.vatRegistered,
      round,
    )
    return {
      inv,
      conv,
      vat,
      gross: round(conv.functionalNet + vat),
      originalVat,
      originalGross: round(conv.originalNet + originalVat),
    }
  })
  const receipts = request.receipts.map(rcpt => {
    const conv = convertDocumentToFunctional('receipt', rcpt, spec.currency, periodStart, periodEnd, round)
    const effDedPct = rcpt.category === 'entertainment_non_deductible' ? 0 : rcpt.vatDeductiblePercent
    const rawVat = request.vatRegistered ? round((conv.functionalNet * rcpt.vatRatePercent) / 100) : 0
    const dedVat = round((rawVat * effDedPct) / 100)
    const nonDedVat = round(rawVat - dedVat)
    const expDebit = round(conv.functionalNet + nonDedVat)
    const supplierCredit = rcpt.reverseCharge ? conv.functionalNet : round(conv.functionalNet + rawVat)
    const origRawVat = request.vatRegistered ? round((conv.originalNet * rcpt.vatRatePercent) / 100) : 0
    const origDedVat = round((origRawVat * effDedPct) / 100)
    const origNonDedVat = round(origRawVat - origDedVat)
    const origExpDebit = round(conv.originalNet + origNonDedVat)
    const origSupplierCredit = rcpt.reverseCharge ? conv.originalNet : round(conv.originalNet + origRawVat)
    return {
      rcpt,
      conv,
      rawVat,
      dedVat,
      nonDedVat,
      expDebit,
      supplierCredit,
      origRawVat,
      origDedVat,
      origExpDebit,
      origSupplierCredit,
    }
  })
  return { periodStart, periodEnd, invoices, receipts }
}

export function encodeCp437(text: string): Buffer {
  const bytes: number[] = []
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code < 0x80) {
      bytes.push(code)
    } else if (CP437_MAP[ch] !== undefined) {
      bytes.push(CP437_MAP[ch]!)
    } else {
      bytes.push(0x3f) // '?'
    }
  }
  return Buffer.from(bytes)
}

function sie4Quote(value: string): string {
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll(/[\r\n]+/g, ' ')
  return `"${escaped}"`
}

export function renderSeSie4Export(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  formatDate: (iso: string) => string,
  round: MoneyRounder,
  now: Date,
): CountryExportArtifact {
  const prepared = prepareExportDocuments(request, spec, round)
  const periodStart = prepared.periodStart.replaceAll('-', '')
  const periodEnd = prepared.periodEnd.replaceAll('-', '')
  const lines = [
    '#FLAGGA 0',
    '#FORMAT PC8',
    '#SIETYP 4',
    '#PROGRAM "Nessie Finance" "2026.1"',
    `#GEN ${formatDate(now.toISOString())}`,
    `#FNAMN ${sie4Quote(request.entityName)}`,
    `#RAR 0 ${periodStart} ${periodEnd}`,
    '#KPTYP BAS2026',
    '#KONTO 1510 "Kundfordringar"',
    '#KONTO 2440 "Leverantörsskulder"',
    '#KONTO 2611 "Utgående moms"',
    '#KONTO 2614 "Utgående moms omvänd skattskyldighet"',
    '#KONTO 2641 "Ingående moms"',
    '#KONTO 3011 "Försäljning tjänster"',
    '#KONTO 4010 "Inköp och kostnader"',
  ]
  const formatSieAmount = (value: number): string => {
    const rounded = round(value, 2)
    return (Object.is(rounded, -0) ? 0 : rounded).toFixed(2)
  }
  prepared.invoices.forEach(({ inv, conv, vat, gross }, idx) => {
    const dt = formatDate(inv.date)
    lines.push(
      `#VER A ${idx + 1} ${dt} ${sie4Quote(`Faktura ${inv.number}`)}`,
      '{',
      `   #TRANS 1510 {} ${formatSieAmount(gross)} ${dt} ${sie4Quote(inv.customerName)}`,
      `   #TRANS 3011 {} ${formatSieAmount(-conv.functionalNet)} ${dt} "Netto"`,
    )
    if (vat !== 0) {
      lines.push(`   #TRANS 2611 {} ${formatSieAmount(-vat)} ${dt} ${sie4Quote(`Moms ${inv.vatRatePercent}%`)}`)
    }
    lines.push('}')
  })
  prepared.receipts.forEach(({ rcpt, rawVat, dedVat, expDebit, supplierCredit }, idx) => {
    const dt = formatDate(rcpt.date)
    lines.push(
      `#VER B ${idx + 1} ${dt} ${sie4Quote(`Leverantörsfaktura ${rcpt.number}`)}`,
      '{',
      `   #TRANS 4010 {} ${formatSieAmount(expDebit)} ${dt} ${sie4Quote(rcpt.supplierName)}`,
    )
    if (dedVat !== 0) {
      lines.push(`   #TRANS 2641 {} ${formatSieAmount(dedVat)} ${dt} "Ingående moms"`)
    }
    if (rcpt.reverseCharge && rawVat !== 0) {
      lines.push(`   #TRANS 2614 {} ${formatSieAmount(-rawVat)} ${dt} "Omvänd moms"`)
    }
    lines.push(
      `   #TRANS 2440 {} ${formatSieAmount(-supplierCredit)} ${dt} ${sie4Quote(rcpt.supplierName)}`,
      '}',
    )
  })
  return {
    id: spec.primaryExportDialect.id,
    filename: `se-sie4-${request.taxYear}.se`,
    format: 'sie4',
    mimeType: 'text/plain; charset=cp437',
    dialect: spec.primaryExportDialect.dialectName,
    conformanceLevel: 'structured_draft',
    content: encodeCp437(lines.join('\r\n') + '\r\n'),
  }
}

export function renderLuFaiaExport(
  request: CountryTaxCalculationRequest,
  summary: Omit<CountryTaxCalculationResult, 'exports' | 'identifierChecks'>,
  spec: CountryJurisdictionSpec,
  formatDecimal: (value: number) => string,
  round: MoneyRounder,
): CountryExportArtifact {
  const prepared = prepareExportDocuments(request, spec, round)
  const customersMap = new Map<string, { id: string; name: string; country: string; vat?: string | null }>()
  for (const { inv } of prepared.invoices) {
    if (!customersMap.has(inv.id)) {
      customersMap.set(inv.id, {
        id: inv.id,
        name: inv.customerName,
        country: inv.customerCountry,
        vat: inv.customerVatNumber,
      })
    }
  }
  const suppliersMap = new Map<string, { id: string; name: string; country: string; vat?: string | null }>()
  for (const { rcpt } of prepared.receipts) {
    if (!suppliersMap.has(rcpt.id)) {
      suppliersMap.set(rcpt.id, {
        id: rcpt.id,
        name: rcpt.supplierName,
        country: rcpt.supplierCountry,
        vat: rcpt.supplierVatNumber,
      })
    }
  }

  const glAccounts = [
    ['401000', 'Clients', 'Asset'],
    ['441000', 'Fournisseurs', 'Liability'],
    ['461100', 'TVA collectee', 'Liability'],
    ['461200', 'TVA deductible', 'Asset'],
    ['461300', 'TVA autoliquidation', 'Liability'],
    ['601000', 'Achats et charges externes', 'Expense'],
    ['701000', 'Chiffre d affaires', 'Revenue'],
  ].map(([id, desc, type]) => [
    '      <Account>',
    `        <AccountID>${id}</AccountID>`,
    `        <AccountDescription>${desc}</AccountDescription>`,
    `        <AccountType>${type}</AccountType>`,
    '      </Account>',
  ].join('\n'))

  const customerNodes = [...customersMap.values()].map(c => [
    '      <Customer>',
    `        <CustomerID>${escapeXml(c.id)}</CustomerID>`,
    `        <Name>${escapeXml(c.name)}</Name>`,
    `        <Country>${escapeXml(c.country)}</Country>`,
    ...(c.vat ? [`        <TaxRegistrationNumber>${escapeXml(c.vat)}</TaxRegistrationNumber>`] : []),
    '      </Customer>',
  ].join('\n'))

  const supplierNodes = [...suppliersMap.values()].map(s => [
    '      <Supplier>',
    `        <SupplierID>${escapeXml(s.id)}</SupplierID>`,
    `        <Name>${escapeXml(s.name)}</Name>`,
    `        <Country>${escapeXml(s.country)}</Country>`,
    ...(s.vat ? [`        <TaxRegistrationNumber>${escapeXml(s.vat)}</TaxRegistrationNumber>`] : []),
    '      </Supplier>',
  ].join('\n'))

  let totalDebit = 0
  let totalCredit = 0
  const glLine = (
    recId: string,
    acctId: string,
    desc: string,
    debit: number,
    credit: number,
  ): string => {
    totalDebit = round(totalDebit + debit)
    totalCredit = round(totalCredit + credit)
    return [
      '        <Line>',
      `          <RecordID>${escapeXml(recId)}</RecordID>`,
      `          <AccountID>${acctId}</AccountID>`,
      `          <Description>${escapeXml(desc)}</Description>`,
      ...(debit > 0 ? [`          <DebitAmount><Amount>${formatDecimal(debit)}</Amount></DebitAmount>`] : []),
      ...(credit > 0 ? [`          <CreditAmount><Amount>${formatDecimal(credit)}</Amount></CreditAmount>`] : []),
      '        </Line>',
    ].join('\n')
  }

  const vtGlTx = prepared.invoices.map(({ inv, conv, vat, gross }, i) => {
    const linesXml = [
      glLine(`VT-${i + 1}-1`, '401000', `Facture ${inv.number}`, gross, 0),
      glLine(`VT-${i + 1}-2`, '701000', `Vente ${inv.number}`, 0, conv.functionalNet),
      ...(vat > 0 ? [glLine(`VT-${i + 1}-3`, '461100', `TVA ${inv.number}`, 0, vat)] : []),
    ]
    return [
      '      <Transaction>',
      `        <TransactionID>VT-${i + 1}</TransactionID>`,
      `        <TransactionDate>${escapeXml(inv.date)}</TransactionDate>`,
      `        <Description>${escapeXml(`Facture ${inv.number}`)}</Description>`,
      ...linesXml,
      '      </Transaction>',
    ].join('\n')
  })

  const acGlTx = prepared.receipts.map(({ rcpt, rawVat, dedVat, expDebit, supplierCredit }, i) => {
    const linesXml = [
      glLine(`AC-${i + 1}-1`, '601000', `Achat ${rcpt.number}`, expDebit, 0),
      ...(dedVat > 0 ? [glLine(`AC-${i + 1}-2`, '461200', `TVA ded ${rcpt.number}`, dedVat, 0)] : []),
      glLine(`AC-${i + 1}-3`, '441000', `Fournisseur ${rcpt.number}`, 0, supplierCredit),
      ...(rcpt.reverseCharge && rawVat > 0
        ? [glLine(`AC-${i + 1}-4`, '461300', `TVA autoliq ${rcpt.number}`, 0, rawVat)]
        : []),
    ]
    return [
      '      <Transaction>',
      `        <TransactionID>AC-${i + 1}</TransactionID>`,
      `        <TransactionDate>${escapeXml(rcpt.date)}</TransactionDate>`,
      `        <Description>${escapeXml(`Achat ${rcpt.number}`)}</Description>`,
      ...linesXml,
      '      </Transaction>',
    ].join('\n')
  })

  const salesEntries = prepared.invoices.map(({ inv, conv, vat }) => [
    '      <Transaction>',
    `        <InvoiceNo>${escapeXml(inv.number)}</InvoiceNo>`,
    `        <InvoiceDate>${escapeXml(inv.date)}</InvoiceDate>`,
    `        <CustomerID>${escapeXml(inv.id)}</CustomerID>`,
    `        <CustomerName>${escapeXml(inv.customerName)}</CustomerName>`,
    `        <NetTotal>${formatDecimal(conv.functionalNet)}</NetTotal>`,
    `        <TaxRate>${formatDecimal(vat > 0 ? inv.vatRatePercent : 0)}</TaxRate>`,
    `        <TaxPayable>${formatDecimal(vat)}</TaxPayable>`,
    '      </Transaction>',
  ].join('\n'))

  const purchaseEntries = prepared.receipts.map(({ rcpt, conv, dedVat }) => [
    '      <Transaction>',
    `        <InvoiceNo>${escapeXml(rcpt.number)}</InvoiceNo>`,
    `        <InvoiceDate>${escapeXml(rcpt.date)}</InvoiceDate>`,
    `        <SupplierID>${escapeXml(rcpt.id)}</SupplierID>`,
    `        <SupplierName>${escapeXml(rcpt.supplierName)}</SupplierName>`,
    `        <NetTotal>${formatDecimal(conv.functionalNet)}</NetTotal>`,
    `        <TaxRate>${formatDecimal(dedVat > 0 ? rcpt.vatRatePercent : 0)}</TaxRate>`,
    `        <TaxPayable>${formatDecimal(dedVat)}</TaxPayable>`,
    '      </Transaction>',
  ].join('\n'))

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<AuditFile xmlns="urn:OECD:StandardAuditFile-Taxation/2.00" country="LU"'
      + ' version="FAIA-2.01" conformanceLevel="working_paper">',
    '  <Header>',
    `    <CompanyName>${escapeXml(request.entityName)}</CompanyName>`,
    `    <FiscalYear>${request.taxYear}</FiscalYear>`,
    '    <DefaultCurrencyCode>EUR</DefaultCurrencyCode>',
    '    <TaxAccountingBasis>PCN-2020</TaxAccountingBasis>',
    '    <ConformanceLevel>working_paper</ConformanceLevel>',
    '  </Header>',
    '  <MasterFiles>',
    '    <GeneralLedgerAccounts>',
    ...glAccounts,
    '    </GeneralLedgerAccounts>',
    '    <Customers>',
    ...customerNodes,
    '    </Customers>',
    '    <Suppliers>',
    ...supplierNodes,
    '    </Suppliers>',
    '  </MasterFiles>',
    '  <GeneralLedgerEntries>',
    `    <NumberOfEntries>${prepared.invoices.length + prepared.receipts.length}</NumberOfEntries>`,
    `    <TotalDebit>${formatDecimal(totalDebit)}</TotalDebit>`,
    `    <TotalCredit>${formatDecimal(totalCredit)}</TotalCredit>`,
    '    <Journal>',
    '      <JournalID>VT</JournalID>',
    '      <Description>Ventes</Description>',
    ...vtGlTx,
    '    </Journal>',
    '    <Journal>',
    '      <JournalID>AC</JournalID>',
    '      <Description>Achats</Description>',
    ...acGlTx,
    '    </Journal>',
    '  </GeneralLedgerEntries>',
    '  <SourceDocuments>',
    `    <SalesInvoices count="${prepared.invoices.length}"`
      + ` totalNet="${formatDecimal(summary.vat.totalTaxableSalesNet)}"`
      + ` totalVat="${formatDecimal(summary.vat.outputVat)}">`,
    ...salesEntries,
    '    </SalesInvoices>',
    `    <PurchaseInvoices count="${prepared.receipts.length}"`
      + ` totalNet="${formatDecimal(summary.vat.totalPurchasesNet)}"`
      + ` totalVat="${formatDecimal(summary.vat.deductibleInputVat)}">`,
    ...purchaseEntries,
    '    </PurchaseInvoices>',
    '  </SourceDocuments>',
    '</AuditFile>',
    '',
  ].join('\n')
  return {
    id: spec.primaryExportDialect.id,
    filename: `lu-faia-${request.taxYear}.xml`,
    format: 'xml',
    mimeType: 'application/xml',
    dialect: spec.primaryExportDialect.dialectName,
    conformanceLevel: 'working_paper',
    content: Buffer.from(xml, 'utf8'),
  }
}
