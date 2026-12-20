import type {
  CountryTaxCalculationRequest,
  CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import { escapeXml, type MoneyRounder } from './tax-math.js'
import type {
  CountryExportArtifact,
  CountryIdentifierInput,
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

function rfc4180Quote(value: string): string {
  return `"${value.replaceAll('"', '""')}"`
}

function extractFrSiren(identifiers?: CountryIdentifierInput): string {
  const reg = identifiers?.companyRegistrationNumber?.replace(/\s+/g, '') ?? ''
  if (/^\d{9}/.test(reg)) return reg.slice(0, 9)
  const vat = identifiers?.vatNumber?.trim().toUpperCase() ?? ''
  if (/^FR[0-9A-HJ-NP-Z]{2}\d{9}$/.test(vat)) return vat.slice(4, 13)
  return '000000000'
}

export function renderDeDatevExport(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  formatDecimal: (value: number) => string,
  round: MoneyRounder,
  now: Date,
): CountryExportArtifact {
  const pStart = (request.periodStart ?? `${request.taxYear}-01-01`).replaceAll('-', '')
  const pEnd = (request.periodEnd ?? `${request.taxYear}-12-31`).replaceAll('-', '')
  const stamp = now.toISOString().replaceAll(/[-:TZ.]/g, '').slice(0, 17)
  const extfHeader = [
    rfc4180Quote('EXTF'), '700', '21', rfc4180Quote('Buchungsstapel'), '13', stamp, '',
    rfc4180Quote('RE'), rfc4180Quote('Nessie'), rfc4180Quote(''), '10001', '10001',
    pStart, '4', pStart, pEnd, rfc4180Quote(request.entityName), rfc4180Quote(''),
    '1', '0', '0', rfc4180Quote('EUR'),
  ].join(';')
  const colHeader = [
    'Umsatz (ohne Soll/Haben-Kz)', 'Soll/Haben-Kennzeichen', 'WKZ Umsatz',
    'Kurs', 'Basis-Umsatz', 'WKZ Basis-Umsatz',
    'Konto', 'Gegenkonto (ohne BU-Schlüssel)', 'BU-Schlüssel',
    'Belegdatum', 'Belegfeld 1', 'Belegfeld 2', 'Skonto', 'Buchungstext',
  ].map(rfc4180Quote).join(';')
  const invLines = request.invoices.map(inv => {
    const gross = formatDecimal(round(inv.netAmount * (1 + inv.vatRatePercent / 100)))
    const ddmm = inv.date.slice(8, 10) + inv.date.slice(5, 7)
    const bu = inv.vatRatePercent === 19 ? '3' : inv.vatRatePercent === 7 ? '2' : ''
    const ccy = inv.currency ?? spec.currency
    return [
      gross, rfc4180Quote('S'), rfc4180Quote(ccy), '', '', '',
      '10000', '8400', bu, ddmm, rfc4180Quote(inv.number), '', '',
      rfc4180Quote(inv.customerName),
    ].join(';')
  })
  const rcptLines = request.receipts.map(rcpt => {
    const gross = formatDecimal(round(rcpt.netAmount * (1 + rcpt.vatRatePercent / 100)))
    const ddmm = rcpt.date.slice(8, 10) + rcpt.date.slice(5, 7)
    const bu = rcpt.vatRatePercent === 19 ? '9' : rcpt.vatRatePercent === 7 ? '8' : ''
    const ccy = rcpt.currency ?? spec.currency
    return [
      gross, rfc4180Quote('S'), rfc4180Quote(ccy), '', '', '',
      '4980', '70000', bu, ddmm, rfc4180Quote(rcpt.number), '', '',
      rfc4180Quote(rcpt.supplierName),
    ].join(';')
  })
  return {
    id: spec.primaryExportDialect.id,
    filename: `EXTF_Buchungsstapel_${request.taxYear}.csv`,
    format: 'csv',
    mimeType: 'text/csv; charset=utf-8',
    dialect: spec.primaryExportDialect.dialectName,
    conformanceLevel: 'structured_draft',
    content: Buffer.from('\ufeff' + [extfHeader, colHeader, ...invLines, ...rcptLines].join('\r\n') + '\r\n', 'utf8'),
  }
}

export function renderCzDphkh1Export(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  formatDate: (iso: string) => string,
  formatDecimal: (value: number) => string,
  round: MoneyRounder,
  identifiers?: CountryIdentifierInput,
): CountryExportArtifact {
  const periodEnd = request.periodEnd ?? `${request.taxYear}-12-31`
  const mesic = periodEnd.slice(5, 7)
  const isReduced = (rate: number) => rate > 0 && rate < 18
  const a4Lines: string[] = []
  let a5Net1 = 0
  let a5Vat1 = 0
  let a5Net2 = 0
  let a5Vat2 = 0
  let totalNet1 = 0
  let totalVat1 = 0
  let totalNet2 = 0
  let totalVat2 = 0
  for (const inv of request.invoices) {
    const vat = round((inv.netAmount * inv.vatRatePercent) / 100)
    const gross = round(inv.netAmount + vat)
    const reduced = isReduced(inv.vatRatePercent)
    if (inv.vatRatePercent > 0) {
      if (reduced) {
        totalNet2 = round(totalNet2 + inv.netAmount)
        totalVat2 = round(totalVat2 + vat)
      } else {
        totalNet1 = round(totalNet1 + inv.netAmount)
        totalVat1 = round(totalVat1 + vat)
      }
    }
    if (gross > 10_000) {
      const attrs = reduced
        ? `zakl_dane2="${formatDecimal(inv.netAmount)}" dan2="${formatDecimal(vat)}"`
        : `zakl_dane1="${formatDecimal(inv.netAmount)}" dan1="${formatDecimal(vat)}"`
      a4Lines.push(
        `    <VetaA4 c_radku="${a4Lines.length + 1}" dic_odb="${escapeXml(inv.customerVatNumber ?? '')}"`
        + ` c_evid_dd="${escapeXml(inv.number)}" dppd="${formatDate(inv.date)}" ${attrs} />`,
      )
    } else if (reduced) {
      a5Net2 = round(a5Net2 + inv.netAmount)
      a5Vat2 = round(a5Vat2 + vat)
    } else if (inv.vatRatePercent > 0) {
      a5Net1 = round(a5Net1 + inv.netAmount)
      a5Vat1 = round(a5Vat1 + vat)
    }
  }
  const dic = escapeXml((identifiers?.vatNumber ?? '').replace(/^CZ/i, ''))
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Pisemnost nazevSW="NessieFinance" verzeSW="2026.1">',
    '  <DPHKH1 verzePis="01.02">',
    `    <VetaD rok="${request.taxYear}" mesic="${mesic}" khdph_forma="B" />`,
    `    <VetaP typ_ds="P" dic="${dic}" zkrobchjm="${escapeXml(request.entityName)}" k_stat="CZ" />`,
    ...a4Lines,
    `    <VetaA5 zakl_dane1="${formatDecimal(a5Net1)}" dan1="${formatDecimal(a5Vat1)}"`
      + ` zakl_dane2="${formatDecimal(a5Net2)}" dan2="${formatDecimal(a5Vat2)}" />`,
    `    <VetaC obrat23="${formatDecimal(totalNet1)}" pln23="${formatDecimal(totalVat1)}"`
      + ` obrat5="${formatDecimal(totalNet2)}" pln5="${formatDecimal(totalVat2)}" />`,
    '  </DPHKH1>',
    '</Pisemnost>',
    '',
  ].join('\n')
  return {
    id: spec.primaryExportDialect.id,
    filename: `cz-dphkh1-${request.taxYear}${mesic}.xml`,
    format: 'xml',
    mimeType: 'application/xml',
    dialect: spec.primaryExportDialect.dialectName,
    conformanceLevel: 'structured_draft',
    content: Buffer.from(xml, 'utf8'),
  }
}

export function renderFrFecExport(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  formatDate: (iso: string) => string,
  renderCustomCsv: (fields: readonly string[], rows: readonly Record<string, unknown>[]) => Buffer,
  round: MoneyRounder,
  identifiers?: CountryIdentifierInput,
): CountryExportArtifact {
  const columns = [
    'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib',
    'CompAuxNum', 'CompAuxLib', 'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit',
    'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise',
  ]
  const rows: Record<string, unknown>[] = []
  let seq = 1
  for (const inv of request.invoices) {
    const dt = formatDate(inv.date)
    const vatAmt = round((inv.netAmount * inv.vatRatePercent) / 100)
    const gross = round(inv.netAmount + vatAmt)
    const num = `VT${request.taxYear}${String(seq++).padStart(5, '0')}`
    const ccy = inv.currency ?? 'EUR'
    rows.push(
      {
        JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
        CompteNum: '411000', CompteLib: 'Clients', CompAuxNum: inv.id, CompAuxLib: inv.customerName,
        PieceRef: inv.number, PieceDate: dt, EcritureLib: `Facture ${inv.number}`,
        Debit: gross, Credit: 0, EcritureLet: '', DateLet: '', ValidDate: dt,
        Montantdevise: gross, Idevise: ccy,
      },
      {
        JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
        CompteNum: '706000', CompteLib: 'Prestations de services', CompAuxNum: '', CompAuxLib: '',
        PieceRef: inv.number, PieceDate: dt, EcritureLib: `Facture ${inv.number}`,
        Debit: 0, Credit: inv.netAmount, EcritureLet: '', DateLet: '', ValidDate: dt,
        Montantdevise: inv.netAmount, Idevise: ccy,
      },
    )
    if (vatAmt !== 0) {
      rows.push({
        JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
        CompteNum: '445710', CompteLib: 'TVA collectee', CompAuxNum: '', CompAuxLib: '',
        PieceRef: inv.number, PieceDate: dt, EcritureLib: `TVA ${inv.number}`,
        Debit: 0, Credit: vatAmt, EcritureLet: '', DateLet: '', ValidDate: dt,
        Montantdevise: vatAmt, Idevise: ccy,
      })
    }
  }
  let acSeq = 1
  for (const rcpt of request.receipts) {
    const dt = formatDate(rcpt.date)
    const rawVat = round((rcpt.netAmount * rcpt.vatRatePercent) / 100)
    const effDedPct = rcpt.category === 'entertainment_non_deductible' ? 0 : rcpt.vatDeductiblePercent
    const dedVat = round((rawVat * effDedPct) / 100)
    const nonDedVat = round(rawVat - dedVat)
    const num = `AC${request.taxYear}${String(acSeq++).padStart(5, '0')}`
    const ccy = rcpt.currency ?? 'EUR'
    const expDebit = round(rcpt.netAmount + nonDedVat)
    const supplierCredit = rcpt.reverseCharge ? rcpt.netAmount : round(rcpt.netAmount + rawVat)
    rows.push(
      {
        JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: num, EcritureDate: dt,
        CompteNum: '606000', CompteLib: 'Achats non stockes', CompAuxNum: '', CompAuxLib: '',
        PieceRef: rcpt.number, PieceDate: dt, EcritureLib: `Achat ${rcpt.number}`,
        Debit: expDebit, Credit: 0, EcritureLet: '', DateLet: '', ValidDate: dt,
        Montantdevise: expDebit, Idevise: ccy,
      },
      {
        JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: num, EcritureDate: dt,
        CompteNum: '401000', CompteLib: 'Fournisseurs', CompAuxNum: rcpt.id, CompAuxLib: rcpt.supplierName,
        PieceRef: rcpt.number, PieceDate: dt, EcritureLib: `Achat ${rcpt.number}`,
        Debit: 0, Credit: supplierCredit, EcritureLet: '', DateLet: '', ValidDate: dt,
        Montantdevise: supplierCredit, Idevise: ccy,
      },
    )
    if (dedVat !== 0) {
      rows.push({
        JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: num, EcritureDate: dt,
        CompteNum: '445660', CompteLib: 'TVA deductible', CompAuxNum: '', CompAuxLib: '',
        PieceRef: rcpt.number, PieceDate: dt, EcritureLib: `TVA ded ${rcpt.number}`,
        Debit: dedVat, Credit: 0, EcritureLet: '', DateLet: '', ValidDate: dt,
        Montantdevise: dedVat, Idevise: ccy,
      })
    }
    if (rcpt.reverseCharge && rawVat !== 0) {
      rows.push({
        JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: num, EcritureDate: dt,
        CompteNum: '445200', CompteLib: 'TVA due autoliquidation', CompAuxNum: '', CompAuxLib: '',
        PieceRef: rcpt.number, PieceDate: dt, EcritureLib: `TVA autoliq ${rcpt.number}`,
        Debit: 0, Credit: rawVat, EcritureLet: '', DateLet: '', ValidDate: dt,
        Montantdevise: rawVat, Idevise: ccy,
      })
    }
  }
  const siren = extractFrSiren(identifiers)
  const closing = (request.periodEnd ?? `${request.taxYear}-12-31`).replaceAll('-', '')
  return {
    id: spec.primaryExportDialect.id,
    filename: `${siren}FEC${closing}.txt`,
    format: 'txt',
    mimeType: 'text/plain; charset=utf-8',
    dialect: spec.primaryExportDialect.dialectName,
    conformanceLevel: 'structured_draft',
    content: renderCustomCsv(columns, rows),
  }
}

export function renderSeSie4Export(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  formatDate: (iso: string) => string,
  round: MoneyRounder,
  now: Date,
): CountryExportArtifact {
  const periodStart = (request.periodStart ?? `${request.taxYear}-01-01`).replaceAll('-', '')
  const periodEnd = (request.periodEnd ?? `${request.taxYear}-12-31`).replaceAll('-', '')
  const lines = [
    '#FLAGGA 0',
    '#FORMAT PC8',
    '#SIETYP 4',
    '#PROGRAM "Nessie Finance" "2026.1"',
    `#GEN ${formatDate(now.toISOString())}`,
    `#FNAMN "${request.entityName}"`,
    `#RAR 0 ${periodStart} ${periodEnd}`,
    '#KPTYP BAS2026',
    '#KONTO 1510 "Kundfordringar"',
    '#KONTO 2611 "Utgående moms 25%"',
    '#KONTO 3011 "Försäljning tjänster 25%"',
  ]
  request.invoices.forEach((inv, idx) => {
    const dt = formatDate(inv.date)
    const vat = round((inv.netAmount * inv.vatRatePercent) / 100)
    const gross = round(inv.netAmount + vat)
    lines.push(
      `#VER A ${idx + 1} ${dt} "Faktura ${inv.number}"`,
      '{',
      `   #TRANS 1510 {} ${gross.toFixed(2)} ${dt} "${inv.customerName}"`,
      `   #TRANS 3011 {} ${(-inv.netAmount).toFixed(2)} ${dt} "Netto"`,
      `   #TRANS 2611 {} ${(-vat).toFixed(2)} ${dt} "Moms ${inv.vatRatePercent}%"`,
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
  const salesEntries = request.invoices.map(inv => {
    const vat = round((inv.netAmount * inv.vatRatePercent) / 100)
    return [
      '      <Transaction>',
      `        <InvoiceNo>${escapeXml(inv.number)}</InvoiceNo>`,
      `        <InvoiceDate>${escapeXml(inv.date)}</InvoiceDate>`,
      `        <CustomerID>${escapeXml(inv.id)}</CustomerID>`,
      `        <CustomerName>${escapeXml(inv.customerName)}</CustomerName>`,
      `        <NetTotal>${formatDecimal(inv.netAmount)}</NetTotal>`,
      `        <TaxRate>${formatDecimal(inv.vatRatePercent)}</TaxRate>`,
      `        <TaxPayable>${formatDecimal(vat)}</TaxPayable>`,
      '      </Transaction>',
    ].join('\n')
  })
  const purchaseEntries = request.receipts.map(rcpt => {
    const vat = round((rcpt.netAmount * rcpt.vatRatePercent) / 100)
    return [
      '      <Transaction>',
      `        <InvoiceNo>${escapeXml(rcpt.number)}</InvoiceNo>`,
      `        <InvoiceDate>${escapeXml(rcpt.date)}</InvoiceDate>`,
      `        <SupplierID>${escapeXml(rcpt.id)}</SupplierID>`,
      `        <SupplierName>${escapeXml(rcpt.supplierName)}</SupplierName>`,
      `        <NetTotal>${formatDecimal(rcpt.netAmount)}</NetTotal>`,
      `        <TaxRate>${formatDecimal(rcpt.vatRatePercent)}</TaxRate>`,
      `        <TaxPayable>${formatDecimal(vat)}</TaxPayable>`,
      '      </Transaction>',
    ].join('\n')
  })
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
    '  <SourceDocuments>',
    `    <SalesInvoices count="${request.invoices.length}"`
      + ` totalNet="${formatDecimal(summary.vat.totalTaxableSalesNet)}"`
      + ` totalVat="${formatDecimal(summary.vat.outputVat)}">`,
    ...salesEntries,
    '    </SalesInvoices>',
    `    <PurchaseInvoices count="${request.receipts.length}"`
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
