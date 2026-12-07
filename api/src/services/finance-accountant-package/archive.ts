import AdmZip from 'adm-zip'
import { createHash } from 'node:crypto'
import { accountantFields, type AccountantPackageModel, type AccountantSource } from '@nessie/schemas/finance-cash-reports'
import { cashCsvText } from '../finance-cash-reports/csv-text.js'
import { FinanceCashError } from '../finance-cash/values.js'
import type { PeriodOriginal } from './period-evidence.js'
import type { DocumentOriginal } from './document-files.js'
import type { Gap, Original, PackageEvidence } from './evidence.js'

const bytesLimit = 32 * 1024 * 1024
const numeric = new Set(['amount', 'periodOpening', 'opening', 'balance', 'closingAmount', 'net', 'tax', 'gross',
  'outstanding', 'credits', 'payments', 'reportAmount', 'rate', 'periodDebit', 'periodCredit', 'closingDebit', 'closingCredit'])
const cell = (key: string, value: unknown) => {
  const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value)
  const safe = numeric.has(key) && /^-?\d+(\.\d+)?$/.test(text) ? text : cashCsvText(text)
  return '"' + safe.replace(/"/g, '""') + '"'
}
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const suffix: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg',
  'application/xml': 'xml', 'text/xml': 'xml', 'text/csv': 'csv', 'application/json': 'json' }
const empty = (value: unknown) => value == null || value === '' || Array.isArray(value) && !value.length
type ReadOriginal = (original: Original) => Promise<Buffer | null>

export async function renderAccountantPackage(model: AccountantPackageModel, data: PackageEvidence,
  readOriginal: ReadOriginal,
  documentOriginals: DocumentOriginal[] = [], periodOriginals: PeriodOriginal[] = []) {
  const zip = new AdmZip()
  let size = 0
  const add = (name: string, bytes: Buffer) => {
    size += bytes.length
    if (size > bytesLimit) throw new FinanceCashError('invalid')
    zip.addFile(name, bytes).header.time = new Date(2000, 0, 1)
  }
  const used = new Set<AccountantSource>(model.parts.map(p => p.source))
  const gaps: Gap[] = data.gaps.filter(g => g.source === 'period' || used.has(g.source))
  for (const { id: requirement, source, field } of model.requirements) {
    const fact = { source, field, requirement }
    if (!accountantFields[source].includes(field)) gaps.push({ ...fact, reason: 'field_not_recorded' })
    else if (!model.parts.some(p => p.source === source && p.fields.includes(field))) gaps.push({ ...fact, reason: 'field_not_exported' })
    else for (const row of data.rows[source]) if (empty(row[field])) gaps.push({ ...fact, id: row.id, reason: 'missing_value' })
  }
  const parts = model.parts.map(p => {
    const records = data.rows[p.source].map(row => Object.fromEntries(p.fields.map(key => [key, row[key] ?? null])))
    const text = p.format === 'json' ? JSON.stringify(records, null, 2) + '\n'
      : '\ufeff' + [p.fields.join(','), ...records.map(row => p.fields.map(key => cell(key, row[key])).join(','))].join('\r\n') + '\r\n'
    const bytes = Buffer.from(text)
    add(p.filename, bytes)
    const omitted = gaps.some(g => g.source === p.source && (!g.field && !g.id
      || g.reason === 'document_sources_unavailable'))
    const coverage = omitted ? (records.length ? 'partial' : 'unavailable') : records.length ? 'recorded' : 'no_records'
    return { ...p, records: records.length, coverage,
      sha256: sha256(bytes) }
  })
  const originals = []
  if (model.originals) for (const original of data.originals.filter(o => used.has(o.source))) {
    const bytes = await readOriginal(original)
    if (!bytes) { gaps.push({ source: original.source, id: original.id, reason: 'original_unavailable' }); continue }
    const filename = 'originals/' + original.source + '/' + original.id + '.' + (suffix[original.mime] ?? 'bin')
    add(filename, bytes)
    originals.push({ source: original.source, id: original.id, filename, originalFilename: original.filename,
      mime: original.mime, bytes: bytes.length, sha256: sha256(bytes) })
  }
  for (const f of documentOriginals) {
    const filename = 'originals/' + f.source + '/' + f.id + '/' + f.attachmentId + '.' + (suffix[f.mime] ?? 'bin')
    add(filename, f.bytes)
    originals.push({ source: f.source, id: f.id, filename, originalFilename: f.filename,
      mime: f.mime, bytes: f.bytes.length, sha256: sha256(f.bytes) })
  }
  for (const file of periodOriginals) {
    const filename = 'originals/period/' + file.attachmentId + '.' + (suffix[file.mime] ?? 'bin')
    add(filename, file.bytes)
    originals.push({ source: 'period', id: file.attachmentId, filename, originalFilename: file.filename,
      mime: file.mime, bytes: file.bytes.length, sha256: sha256(file.bytes) })
  }
  const manifest = { schemaVersion: 1, purpose: 'internal_accountant_review', model: model.id, version: model.version,
    country: model.country, effectiveFrom: model.effectiveFrom, effectiveUntil: model.effectiveUntil ?? null,
    scope: data.scope, period: data.period, reportingTimezone: data.timezone,
    boundaries: data.boundaries, entityScope: 'cash_and_journals_by_team_book_issued_documents_by_recorded_issuer',
    periodBasis: { periodEvidence: 'linked_to_selected_month', receipts: 'issued_in_month_or_linked_to_included_movements_or_bills',
      movements: 'booked_in_month', bankLines: 'booked_in_month_current_matches', statements: 'ending_in_month',
      accounts: 'opened_by_month_end', journal: 'posted_lines_effective_in_month', trialBalance: 'through_month_end',
      invoices: 'issued_in_month_balances_at_cutoff', credits: 'issued_in_month',
      payables: 'issued_or_voided_in_month_or_outstanding_at_month_end' }, coverage: 'recorded_team_evidence_only', knownGaps: gaps,
    accountantReview: model.accountantReview ?? [], requirements: model.requirements, parts, originals,
    originalCoverage: model.originals ? 'listed_receipts_statements_and_authorized_document_sources' : 'not_requested',
    statutoryFiling: false }
  add('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'))
  const bytes = zip.toBuffer()
  if (bytes.length > bytesLimit) throw new FinanceCashError('invalid')
  return bytes
}
