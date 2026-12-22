// One copy of the Admin translations for SwiftUI and Android's page-copy.gradle.
import { readFileSync, writeFileSync } from 'node:fs'

import { publishGuide, translateGuide } from './finance-guide.mjs'

const locales = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const uses = {
  finance: ['access', 'payrollRoles', 'payrollSetup', 'live', 'drafts', 'headerActions.newInvoice',
    'bank', 'bankHistory',
    'ledgerStatements',
    'ledger', 'bankSettings', 'reporting',
    'cancel', 'evidence',
    'cashReports', 'terms', 'employee', 'cash', 'menu', 'title', 'entities', 'compliance',
    'headerActions.newInvoice', 'cashLabels', 'cashEffects', 'payables'],
  common: ['helpRail', 'save', 'pagination.itemsPerPage'],
  commsOutbox: ['history.version'],
  channels: ['child.approvalGate.needsApproval', 'child.approvalGate.approve', 'child.approvalGate.statusPending', 'child.approvalGate.statusApproved',
    'child.approvalGate.statusRejected', 'child.approvalGate.statusCancelled', 'child.approvalGate.statusExpired'],
  emailTriggerReplies: ['decline', 'expires'],
  financeHelp: ['terms.filters'],
  operations: ['audit.clearFilters'],
  financeNativeIssuer: ['*'],
  financeNativeSummary: ['*'],
  financeNativeActions: ['*'],
  financeNativeDelivery: ['*'],
  financeNativeDocuments: ['*'],
  financeNativeSettlements: ['*'],
  financePayroll: [
    'personNumber', 'from', 'department', 'unassigned', 'basePay', 'frequency', 'weekly', 'monthly', 'country',
    'needsTerms', 'details', 'payslip', 'notFound', 'unavailable', 'correction', 'download', 'downloadFailed',
    'employer', 'payslipWorkerName', 'payNumber', 'jobTitle', 'period', 'payOn', 'gross', 'net',
    'earning', 'deduction', 'employerLiability', 'calculated', 'payslipFromProvider', 'entered',
  ],
  payrollTime: ['*'],
  payrollPolicy: ['fields'],
}
const strings = {}
function add(source, key, locale) {
  if (typeof source === 'string' && source.trim()) {
    const entry = strings[key] ??= { extractionState: 'manual', localizations: {} }
    const translated = { stringUnit: { state: 'translated', value: source } }
    entry.localizations[locale] = translated
    if (locale === 'en-GB') entry.localizations.en = translated
  } else if (source && typeof source === 'object') {
    for (const [name, child] of Object.entries(source)) add(child, key + '.' + name, locale)
  } else throw new Error('Missing Finance translation ' + locale + ' ' + key)
}
for (const locale of locales) {
  translateGuide(locale, add)
  for (const [ns, keys] of Object.entries(uses)) {
    const url = new URL('../admin/src/i18n/locales/' + locale + '/' + ns + '.json', import.meta.url)
    const data = JSON.parse(readFileSync(url, 'utf8'))
    for (const key of keys) {
      if (key === '*') { add(data, ns, locale); continue }
      add(key.split('.').reduce((obj, field) => obj?.[field], data), ns === 'finance' ? key : ns + '.' + key, locale)
    }
  }
}
for (const [key, entry] of Object.entries(strings)) {
  for (const locale of locales) {
    const other = key.replace(/_(one|few|many)$/, '_other')
    entry.localizations[locale] ??= strings[other]?.localizations[locale]
    if (!entry.localizations[locale]) throw new Error('Missing Finance translation ' + locale + ' ' + key)
  }
}
publishGuide()
const out = new URL('../mobile/modules/nessie-chat/ios/Finance.xcstrings', import.meta.url)
const sorted = Object.fromEntries(Object.entries(strings).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
const source = JSON.stringify({ sourceLanguage: 'en', strings: sorted, version: '1.0' }, null, 2) + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8').replaceAll('\r\n', '\n') !== source) throw new Error('Run node interface/finance-strings.mjs')
} else writeFileSync(out, source)
