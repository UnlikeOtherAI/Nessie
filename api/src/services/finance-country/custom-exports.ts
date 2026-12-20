import type {
  CountryTaxCalculationRequest,
  CountryTaxInvoiceInput,
} from '@nessie/schemas/finance-country-tax'
import {
  encodeCp437,
  prepareExportDocuments,
  renderLuFaiaExport,
  renderSeSie4Export,
} from './custom-exports-sie-faia.js'
import { escapeXml, type MoneyRounder } from './tax-math.js'
import type {
  CountryExportArtifact,
  CountryIdentifierInput,
  CountryJurisdictionSpec,
} from './types.js'

export { encodeCp437, renderLuFaiaExport, renderSeSie4Export }

export type DeDatevExportOptions = {
  consultantNumber?: string
  clientNumber?: string
  chartOfAccounts?: 'SKR03' | 'SKR04'
  receivablesAccount?: string
  payablesAccount?: string
  revenueAccount?: string
  expenseAccount?: string
}

function rfc4180Quote(value: string): string {
  return `"${value.replaceAll('"', '""')}"`
}

function extractFrSiren(identifiers?: CountryIdentifierInput): string {
  const reg = identifiers?.companyRegistrationNumber?.replace(/\s+/g, '') ?? ''
  if (/^\d{9}/.test(reg)) return reg.slice(0, 9)
  const vat = identifiers?.vatNumber?.trim().toUpperCase() ?? ''
  if (/^FR[0-9A-HJ-NP-Z]{2}\d{9}$/.test(vat)) return vat.slice(4, 13)
  const taxId = identifiers?.taxId?.replace(/\D+/g, '') ?? ''
  if (taxId.length >= 9) return taxId.slice(0, 9)
  return '000000000'
}

function extractDeClientNumber(identifiers?: CountryIdentifierInput): string {
  const raw = identifiers?.companyRegistrationNumber
    ?? identifiers?.taxId
    ?? identifiers?.vatNumber
    ?? ''
  const digits = raw.replace(/\D+/g, '')
  if (digits.length >= 5) return digits.slice(0, 5)
  return '10001'
}

function resolveDeRevenueAccount(
  inv: CountryTaxInvoiceInput,
  vat: number,
  defaultAccount: string,
): string {
  if (inv.vatTreatment === 'reverse_charge') return '8337'
  if (inv.vatTreatment === 'intra_eu_b2b') return '8125'
  if (inv.vatTreatment === 'export_non_eu') return '8120'
  if (vat === 0) return '8100'
  if (inv.vatRatePercent === 7) return '8300'
  return defaultAccount
}

export function renderDeDatevExport(
  request: CountryTaxCalculationRequest,
  spec: CountryJurisdictionSpec,
  formatDecimal: (value: number) => string,
  round: MoneyRounder,
  now: Date,
  identifiers?: CountryIdentifierInput,
  options?: DeDatevExportOptions,
): CountryExportArtifact {
  const prepared = prepareExportDocuments(request, spec, round)
  const pStart = prepared.periodStart.replaceAll('-', '')
  const pEnd = prepared.periodEnd.replaceAll('-', '')
  const stamp = now.toISOString().replaceAll(/[-:TZ.]/g, '').slice(0, 17)
  const chart = options?.chartOfAccounts ?? 'SKR03'
  const consultantNo = options?.consultantNumber ?? '10001'
  const clientNo = options?.clientNumber ?? extractDeClientNumber(identifiers)
  const receivablesAcct = options?.receivablesAccount ?? '1200'
  const payablesAcct = options?.payablesAccount ?? '1600'
  const defaultRevenueAcct = options?.revenueAccount ?? '8400'
  const expenseAcct = options?.expenseAccount ?? '4980'
  const functionalCcy = spec.currency.toUpperCase()
  const formatFxRate = (rate: number) => round(rate, 4).toFixed(4).replace('.', ',')

  const extfHeader = [
    rfc4180Quote('EXTF'), '700', '21', rfc4180Quote('Buchungsstapel'), '13', stamp, '',
    rfc4180Quote('RE'), rfc4180Quote('Nessie'), rfc4180Quote(''), consultantNo, clientNo,
    pStart, '4', pStart, pEnd, rfc4180Quote(request.entityName), rfc4180Quote(chart),
    '1', '0', '0', rfc4180Quote(functionalCcy),
  ].join(';')
  const colHeader = [
    'Umsatz (ohne Soll/Haben-Kz)', 'Soll/Haben-Kennzeichen', 'WKZ Umsatz',
    'Kurs', 'Basis-Umsatz', 'WKZ Basis-Umsatz',
    'Konto', 'Gegenkonto (ohne BU-Schlüssel)', 'BU-Schlüssel',
    'Belegdatum', 'Belegfeld 1', 'Belegfeld 2', 'Skonto', 'Buchungstext',
  ].map(rfc4180Quote).join(';')

  const invLines = prepared.invoices.map(({ inv, conv, vat, gross, originalGross }) => {
    const ddmm = inv.date.slice(8, 10) + inv.date.slice(5, 7)
    const bu = vat > 0 ? (inv.vatRatePercent === 19 ? '3' : inv.vatRatePercent === 7 ? '2' : '') : ''
    const revAcct = resolveDeRevenueAccount(inv, vat, defaultRevenueAcct)
    const kurs = conv.isForeignCurrency && conv.fxRate ? formatFxRate(conv.fxRate) : ''
    const basisUmsatz = conv.isForeignCurrency ? formatDecimal(originalGross) : ''
    const basisWkz = conv.isForeignCurrency ? rfc4180Quote(conv.originalCurrency) : ''
    return [
      formatDecimal(gross), rfc4180Quote('S'), rfc4180Quote(functionalCcy),
      kurs, basisUmsatz, basisWkz,
      receivablesAcct, revAcct, bu, ddmm, rfc4180Quote(inv.number), '', '',
      rfc4180Quote(inv.customerName),
    ].join(';')
  })

  const rcptLines = prepared.receipts.map(({ rcpt, conv, rawVat, supplierCredit, origSupplierCredit }) => {
    const ddmm = rcpt.date.slice(8, 10) + rcpt.date.slice(5, 7)
    const bu = rcpt.reverseCharge && rawVat > 0
      ? '94'
      : rawVat > 0
        ? (rcpt.vatRatePercent === 19 ? '9' : rcpt.vatRatePercent === 7 ? '8' : '')
        : ''
    const kurs = conv.isForeignCurrency && conv.fxRate ? formatFxRate(conv.fxRate) : ''
    const basisUmsatz = conv.isForeignCurrency ? formatDecimal(origSupplierCredit) : ''
    const basisWkz = conv.isForeignCurrency ? rfc4180Quote(conv.originalCurrency) : ''
    return [
      formatDecimal(supplierCredit), rfc4180Quote('S'), rfc4180Quote(functionalCcy),
      kurs, basisUmsatz, basisWkz,
      expenseAcct, payablesAcct, bu, ddmm, rfc4180Quote(rcpt.number), '', '',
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
  const prepared = prepareExportDocuments(request, spec, round)
  const mesic = prepared.periodEnd.slice(5, 7)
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

  for (const { inv, conv, vat, gross } of prepared.invoices) {
    if (vat <= 0) continue
    const reduced = isReduced(inv.vatRatePercent)
    if (reduced) {
      totalNet2 = round(totalNet2 + conv.functionalNet)
      totalVat2 = round(totalVat2 + vat)
    } else {
      totalNet1 = round(totalNet1 + conv.functionalNet)
      totalVat1 = round(totalVat1 + vat)
    }
    if (gross > 10_000) {
      const attrs = reduced
        ? `zakl_dane2="${formatDecimal(conv.functionalNet)}" dan2="${formatDecimal(vat)}"`
        : `zakl_dane1="${formatDecimal(conv.functionalNet)}" dan1="${formatDecimal(vat)}"`
      const custDic = (inv.customerVatNumber ?? '').replace(/^CZ/i, '')
      a4Lines.push(
        `    <VetaA4 c_radku="${a4Lines.length + 1}" dic_odb="${escapeXml(custDic)}"`
        + ` c_evid_dd="${escapeXml(inv.number)}" dppd="${formatDate(inv.date)}" ${attrs} />`,
      )
    } else if (reduced) {
      a5Net2 = round(a5Net2 + conv.functionalNet)
      a5Vat2 = round(a5Vat2 + vat)
    } else {
      a5Net1 = round(a5Net1 + conv.functionalNet)
      a5Vat1 = round(a5Vat1 + vat)
    }
  }

  const b2Lines: string[] = []
  let b3Net1 = 0
  let b3Vat1 = 0
  let b3Net2 = 0
  let b3Vat2 = 0

  for (const { rcpt, conv, rawVat, dedVat } of prepared.receipts) {
    if (rcpt.reverseCharge || dedVat <= 0) continue
    const gross = round(conv.functionalNet + rawVat)
    const reduced = isReduced(rcpt.vatRatePercent)
    if (gross > 10_000) {
      const attrs = reduced
        ? `zakl_dane2="${formatDecimal(conv.functionalNet)}" dan2="${formatDecimal(dedVat)}"`
        : `zakl_dane1="${formatDecimal(conv.functionalNet)}" dan1="${formatDecimal(dedVat)}"`
      const suppDic = (rcpt.supplierVatNumber ?? '').replace(/^CZ/i, '')
      b2Lines.push(
        `    <VetaB2 c_radku="${b2Lines.length + 1}" dic_dod="${escapeXml(suppDic)}"`
        + ` c_evid_dd="${escapeXml(rcpt.number)}" dppd="${formatDate(rcpt.date)}" ${attrs} />`,
      )
    } else if (reduced) {
      b3Net2 = round(b3Net2 + conv.functionalNet)
      b3Vat2 = round(b3Vat2 + dedVat)
    } else {
      b3Net1 = round(b3Net1 + conv.functionalNet)
      b3Vat1 = round(b3Vat1 + dedVat)
    }
  }

  const rawDic = identifiers?.vatNumber ?? identifiers?.taxId ?? ''
  const dic = escapeXml(rawDic.trim().replace(/^CZ/i, ''))
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Pisemnost nazevSW="NessieFinance" verzeSW="2026.1">',
    '  <DPHKH1 verzePis="01.02">',
    `    <VetaD rok="${request.taxYear}" mesic="${mesic}" khdph_forma="B" />`,
    `    <VetaP typ_ds="P" dic="${dic}" zkrobchjm="${escapeXml(request.entityName)}" k_stat="CZ" />`,
    ...a4Lines,
    `    <VetaA5 zakl_dane1="${formatDecimal(a5Net1)}" dan1="${formatDecimal(a5Vat1)}"`
      + ` zakl_dane2="${formatDecimal(a5Net2)}" dan2="${formatDecimal(a5Vat2)}" />`,
    ...b2Lines,
    `    <VetaB3 zakl_dane1="${formatDecimal(b3Net1)}" dan1="${formatDecimal(b3Vat1)}"`
      + ` zakl_dane2="${formatDecimal(b3Net2)}" dan2="${formatDecimal(b3Vat2)}" />`,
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
  const prepared = prepareExportDocuments(request, spec, round)
  const columns = [
    'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib',
    'CompAuxNum', 'CompAuxLib', 'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit',
    'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise',
  ]
  const rows: Record<string, unknown>[] = []
  let seq = 1
  for (const { inv, conv, vat, gross, originalVat, originalGross } of prepared.invoices) {
    const dt = formatDate(inv.date)
    const num = `VT${request.taxYear}${String(seq++).padStart(5, '0')}`
    const fxCurrency = conv.isForeignCurrency ? conv.originalCurrency : ''
    rows.push(
      {
        JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
        CompteNum: '411000', CompteLib: 'Clients', CompAuxNum: inv.id, CompAuxLib: inv.customerName,
        PieceRef: inv.number, PieceDate: dt, EcritureLib: `Facture ${inv.number}`,
        Debit: gross, Credit: 0, EcritureLet: '', DateLet: '', ValidDate: '',
        Montantdevise: conv.isForeignCurrency ? originalGross : '', Idevise: fxCurrency,
      },
      {
        JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
        CompteNum: '706000', CompteLib: 'Prestations de services', CompAuxNum: '', CompAuxLib: '',
        PieceRef: inv.number, PieceDate: dt, EcritureLib: `Facture ${inv.number}`,
        Debit: 0, Credit: conv.functionalNet, EcritureLet: '', DateLet: '', ValidDate: '',
        Montantdevise: conv.isForeignCurrency ? conv.originalNet : '', Idevise: fxCurrency,
      },
    )
    if (vat !== 0) {
      rows.push({
        JournalCode: 'VT', JournalLib: 'Ventes', EcritureNum: num, EcritureDate: dt,
        CompteNum: '445710', CompteLib: 'TVA collectee', CompAuxNum: '', CompAuxLib: '',
        PieceRef: inv.number, PieceDate: dt, EcritureLib: `TVA ${inv.number}`,
        Debit: 0, Credit: vat, EcritureLet: '', DateLet: '', ValidDate: '',
        Montantdevise: conv.isForeignCurrency ? originalVat : '', Idevise: fxCurrency,
      })
    }
  }
  let acSeq = 1
  for (const item of prepared.receipts) {
    const { rcpt, conv, rawVat, dedVat, expDebit, supplierCredit } = item
    const dt = formatDate(rcpt.date)
    const num = `AC${request.taxYear}${String(acSeq++).padStart(5, '0')}`
    const fxCurrency = conv.isForeignCurrency ? conv.originalCurrency : ''
    rows.push(
      {
        JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: num, EcritureDate: dt,
        CompteNum: '606000', CompteLib: 'Achats non stockes', CompAuxNum: '', CompAuxLib: '',
        PieceRef: rcpt.number, PieceDate: dt, EcritureLib: `Achat ${rcpt.number}`,
        Debit: expDebit, Credit: 0, EcritureLet: '', DateLet: '', ValidDate: '',
        Montantdevise: conv.isForeignCurrency ? item.origExpDebit : '', Idevise: fxCurrency,
      },
      {
        JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: num, EcritureDate: dt,
        CompteNum: '401000', CompteLib: 'Fournisseurs', CompAuxNum: rcpt.id, CompAuxLib: rcpt.supplierName,
        PieceRef: rcpt.number, PieceDate: dt, EcritureLib: `Achat ${rcpt.number}`,
        Debit: 0, Credit: supplierCredit, EcritureLet: '', DateLet: '', ValidDate: '',
        Montantdevise: conv.isForeignCurrency ? item.origSupplierCredit : '', Idevise: fxCurrency,
      },
    )
    if (dedVat !== 0) {
      rows.push({
        JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: num, EcritureDate: dt,
        CompteNum: '445660', CompteLib: 'TVA deductible', CompAuxNum: '', CompAuxLib: '',
        PieceRef: rcpt.number, PieceDate: dt, EcritureLib: `TVA ded ${rcpt.number}`,
        Debit: dedVat, Credit: 0, EcritureLet: '', DateLet: '', ValidDate: '',
        Montantdevise: conv.isForeignCurrency ? item.origDedVat : '', Idevise: fxCurrency,
      })
    }
    if (rcpt.reverseCharge && rawVat !== 0) {
      rows.push({
        JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: num, EcritureDate: dt,
        CompteNum: '445200', CompteLib: 'TVA due autoliquidation', CompAuxNum: '', CompAuxLib: '',
        PieceRef: rcpt.number, PieceDate: dt, EcritureLib: `TVA autoliq ${rcpt.number}`,
        Debit: 0, Credit: rawVat, EcritureLet: '', DateLet: '', ValidDate: '',
        Montantdevise: conv.isForeignCurrency ? item.origRawVat : '', Idevise: fxCurrency,
      })
    }
  }
  const siren = extractFrSiren(identifiers)
  const closing = prepared.periodEnd.replaceAll('-', '')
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
