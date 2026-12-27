import type { FinanceNativeSeries } from '@nessie/schemas'
import {
  FINANCE_INVOICING_JURISDICTION_LIST,
  FINANCE_NATIVE_RULES_V2_VERSION,
  getFinanceInvoicingJurisdiction,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import { FINANCE_NATIVE_RULES_VERSION, financeNativeRulesWindow } from '@nessie/schemas/finance-native-rules'
import type { FinanceTableModel } from '../../lib/interface/catalogue.generated'
import { financeAction, financeDestination, financeField, type FinanceField, type FinanceText } from '../finance-presentation'
import type { SeriesForm } from './attempts'
import type { IssuerBuffer } from './buffer'
import type { IssuerForm } from './model'
import type { IssuerFailure } from './gateway'

export const issuerTabs = ['identity', 'tax', 'appearance', 'series'] as const
type IssuerTab = typeof issuerTabs[number]
type RegistrationKind = 'registrations' | 'taxRegistrations'
type BooleanOrLogoField =
  | 'logo' | 'showLineNumbers' | 'showUnitPrice' | 'showDiscountColumn'
  | 'showTaxBreakdown' | 'showPaymentDetails' | 'fTaxApproved' | 'inLiquidation'
type IssuerTextField = Exclude<keyof IssuerForm, RegistrationKind | BooleanOrLogoField>
type Section = { title: string; description?: string; notice?: string; fields: FinanceField<IssuerTextField>[] }

const SUPPORTED_CURRENCIES = ['EUR', 'GBP', 'CZK', 'PLN', 'HUF', 'RON', 'DKK', 'SEK', 'USD', 'JPY', 'KWD', 'BGN'] as const

const COUNTRY_OPTIONS = FINANCE_INVOICING_JURISDICTION_LIST.map(spec => ({
  id: spec.countryCode,
  label: `${spec.countryName} (${spec.countryCode})`,
}))

const IDENTITY_ERROR_FIELDS = new Set([
  'legalName', 'tradingName', 'legalForm', 'contact', 'phone', 'website', 'registerEntry',
  'placeOfRegistration', 'managingDirectors', 'shareCapital', 'taxOffice', 'latePaymentTerms',
  'soleShareholderNotice', 'smallBusinessExemptionNotice', 'registrations', 'taxRegistrations',
  'address1', 'address2', 'address3', 'address4', 'locality', 'region', 'postalCode', 'addressCountry',
])

const APPEARANCE_ERROR_FIELDS = new Set([
  'template', 'accentColor', 'paperSize', 'documentLocale', 'defaultDueDays', 'defaultTerms',
  'headerNote', 'footerNote', 'bankAccountHolder', 'bankName', 'iban', 'bic',
  'ukSortCode', 'ukAccountNumber', 'czAccountNumber', 'paymentReferencePrefix', 'paymentInstructions',
])

export function issuerFormPresentation(form: IssuerForm, errors: Record<string, boolean>, canConfigure: boolean,
  hasPolicyEvidence: boolean, t: FinanceText, day: (isoDate: string) => string, lockedCountry?: string | null) {
  const field = (id: IssuerTextField, control: FinanceField['control'] = 'text') =>
    financeField(id, t('fields.' + id), form[id], { control, disabled: !canConfigure,
      error: errors[id] ? t('invalidField') : undefined })
  const choice = (id: IssuerTextField, options: readonly string[], disabled = false) => {
    const model = field(id, 'choice')
    return { ...model, disabled: model.disabled || disabled, options: [
      { id: '', label: t('missing') },
      ...options.map(option => ({ id: option, label: t('options.' + id + '.' + option) })),
      ...(model.value && !options.includes(model.value) ? [{ id: model.value, label: t('retainedUnsupported') }] : []),
    ] }
  }
  const customChoice = (id: IssuerTextField, options: readonly { id: string; label: string }[], disabled = false) => {
    const model = field(id, 'choice')
    const hasCurrent = options.some(option => option.id === model.value)
    return {
      ...model,
      disabled: model.disabled || disabled,
      options: [
        { id: '', label: t('missing') },
        ...options,
        ...(model.value && !hasCurrent ? [{ id: model.value, label: model.value }] : []),
      ],
    }
  }
  const spec = form.country ? getFinanceInvoicingJurisdiction(form.country) : null
  const requiredFields = new Set(spec?.companyRegister.requiredCorporateStatutoryFields ?? [])
  const recommendedFields = new Set(spec?.companyRegister.recommendedStatutoryFields ?? [])
  const hasStatutory = (key: 'place_of_registration' | 'managing_directors' | 'share_capital' | 'tax_office' | 'late_payment_terms' | 'sole_shareholder_notice') =>
    requiredFields.has(key) || recommendedFields.has(key)
  const identity = { title: t('identity'), fields: [
    field('legalName'),
    field('tradingName'),
    choice('legalForm', [
      'uk_private_limited', 'uk_plc', 'uk_llp', 'uk_sole_trader',
      'cz_sro', 'cz_as', 'cz_osvc',
      'eu_private_limited', 'eu_public_limited', 'eu_partnership', 'eu_sole_trader', 'eu_branch',
      'other',
    ]),
    ...(['address1', 'address2', 'address3', 'address4', 'locality', 'region', 'postalCode'] as const)
      .map(id => field(id)),
    customChoice('addressCountry', COUNTRY_OPTIONS),
  ] }
  const statutoryFields: FinanceField<IssuerTextField>[] = [
    field('contact'),
    field('phone'),
    field('website'),
    field('registerEntry'),
  ]
  if (form.country === 'GB' || hasStatutory('place_of_registration') || form.placeOfRegistration) {
    statutoryFields.push(field('placeOfRegistration'))
  }
  if (hasStatutory('managing_directors') || form.managingDirectors) {
    statutoryFields.push(field('managingDirectors'))
  }
  if (hasStatutory('share_capital') || form.shareCapital) {
    statutoryFields.push(field('shareCapital'))
  }
  if (hasStatutory('tax_office') || form.taxOffice) {
    statutoryFields.push(field('taxOffice'))
  }
  if (hasStatutory('late_payment_terms') || form.latePaymentTerms) {
    statutoryFields.push(field('latePaymentTerms'))
  }
  if (hasStatutory('sole_shareholder_notice') || form.soleShareholderNotice) {
    statutoryFields.push(field('soleShareholderNotice'))
  }
  if (form.vatStatus === 'non_registered' || form.smallBusinessExemptionNotice) {
    statutoryFields.push(field('smallBusinessExemptionNotice'))
  }
  const commercial = { title: t('commercial'), fields: statutoryFields }
  const registration = (id: RegistrationKind) => ({
    id, title: t('fields.' + id),
    rows: form[id].map((row, index) => ({ index,
      fields: (['scheme', 'value'] as const).map(part => financeField(part,
        t('registration.' + part, { number: index + 1 }), row[part], {
          disabled: !canConfigure, error: errors[id] ? t('invalidField') : undefined,
        })),
      remove: { ...financeAction('remove', t('remove'), !canConfigure),
        accessibleLabel: t('registration.remove', { number: index + 1 }) },
    })),
    add: canConfigure && form[id].length < 20 ? financeAction('add', t('registration.add')) : null,
  })
  const covered = (version: string) => {
    const window = financeNativeRulesWindow(version)
    return { from: window ? day(window.effectiveFrom) : '', through: window ? day(window.effectiveThrough) : '' }
  }
  const allRuleOptions = [
    ...FINANCE_INVOICING_JURISDICTION_LIST.map(item => ({
      id: `v2:${item.countryCode}`,
      countryCode: item.countryCode as string,
      label: t('countryRules', { country: item.countryName, code: item.countryCode,
        ...covered(FINANCE_NATIVE_RULES_V2_VERSION) }),
    })),
    ...(['GB', 'CZ'] as const).map(code => ({
      id: code, countryCode: code, label: t('options.rules.' + code, covered(FINANCE_NATIVE_RULES_VERSION)) })),
    ...(form.rules === 'retained' ? [{ id: 'retained', countryCode: lockedCountry ?? '', label: t('options.rules.retained') }] : []),
  ]
  const ruleOptions = (lockedCountry
    ? allRuleOptions.filter(item => item.countryCode === lockedCountry || item.id === form.rules)
    : allRuleOptions
  ).map(({ id, label }) => ({ id, label }))
  const tax: Section[] = [{
    title: t('countryAndRules'), description: t('countryHint'), notice: t('supportedBounds'),
    fields: [
      customChoice('country', COUNTRY_OPTIONS, Boolean(lockedCountry)),
      customChoice('currency', SUPPORTED_CURRENCIES.map(code => ({ id: code, label: code })), Boolean(lockedCountry)),
      customChoice('establishedCountry', COUNTRY_OPTIONS, Boolean(lockedCountry)),
      choice('territory', ['great_britain', 'northern_ireland', 'czech_republic', 'eu_mainland', 'other']),
      customChoice('rules', ruleOptions),
      choice('regime', ['ordinary', 'cash_accounting', 'flat_rate', 'margin', 'vat_group', 'self_billing', 'other']),
      ...(form.country === 'FR' || form.enterpriseSizeTier
        ? [choice('enterpriseSizeTier', ['large_or_eti', 'vat_group', 'sme_or_micro'])]
        : []),
      ...(form.country === 'GB' || form.ukVatFxMethod
        ? [choice('ukVatFxMethod', ['market_selling', 'hmrc_period'])]
        : []),
    ],
  }, {
    title: t('vat'), description: t('datedHint'),
    fields: [
      choice('vatStatus', ['non_registered', 'registered', 'identified_person', 'unknown']),
      field('vatFrom', 'calendar'), choice('vatEnd', ['open', 'dated']),
      ...(form.vatEnd === 'dated' ? [field('vatUntil', 'calendar')] : []),
    ],
  }]
  if (form.country === 'GB' || form.ukMethod) tax.push({
    title: t('ukTaxPoint'), description: t('ukHint'), notice: t(hasPolicyEvidence ? 'evidenceRetained' : 'evidenceMissing'),
    fields: [
      choice('ukMethod', ['invoice_within_14_days', 'elected_basic'], !hasPolicyEvidence),
      ...(form.ukMethod ? [field('ukFrom', 'calendar'), choice('ukEnd', ['open', 'dated'])] : []),
      ...(form.ukMethod && form.ukEnd === 'dated' ? [field('ukUntil', 'calendar')] : []),
    ],
  })
  return { identity, registrations: [registration('registrations'), registration('taxRegistrations')], commercial, tax }
}

export function issuerSeriesPresentation(input: {
  values: SeriesForm; rows: FinanceNativeSeries[]; canRead: boolean; canCreate: boolean; configured: boolean
  loading: boolean; readError: boolean; busy: boolean; pending: boolean; conflict: boolean
  errors: Record<string, boolean>; issuingCountryCode?: string
}, t: FinanceText) {
  const { values, rows, busy, pending, conflict, errors, issuingCountryCode } = input
  // Bulgaria PPZDDS Art. 78 allocates one shared issuer-wide 10-digit ascending sequence across invoices & credits;
  // each series row tracks its own internal counter rather than the next shared Bulgarian document number.
  const isSharedBgSequence = issuingCountryCode === 'BG'
  const table: FinanceTableModel = {
    title: t('seriesTitle'), emptyLabel: t('noSeries'),
    columns: ['kind', 'prefix', 'nextNumber'].map(id => ({
      id,
      label: id === 'nextNumber'
        ? t(isSharedBgSequence ? 'seriesIssuedCount' : 'nextNumber')
        : t('fields.' + id),
      numeric: id === 'nextNumber',
    })),
    rows: rows.map(row => ({ id: row.id,
      cells: [
        t('options.kind.' + row.kind),
        row.prefix || t('noPrefix'),
        isSharedBgSequence ? String(BigInt(row.nextNumber) - BigInt(row.firstNumber)) : row.nextNumber,
      ],
    })),
  }
  const fields = (['kind', 'prefix', 'firstNumber'] as const).map(id =>
    financeField(id, t('fields.' + id), values[id], {
      control: id === 'kind' ? 'choice' : id === 'firstNumber' ? 'integer' : 'text',
      disabled: busy || pending, error: errors[id] ? t('invalidField') : undefined,
      options: id === 'kind' ? [{ id: '', label: t('missing') },
        ...['invoice', 'credit'].map(id => ({ id, label: t('options.kind.' + id) }))] : [],
    }))
  const submit = financeAction('series', t('createSeries'), busy || pending || conflict)
  return {
    inventory: input.canRead ? { table, description: t('seriesCoverage'), loading: input.loading,
      error: input.readError ? t('unavailable') : null } : null,
    create: input.canCreate ? { title: submit.label, description: t('seriesHint'), fields, submit } : null,
    notice: input.canCreate ? null : t(input.configured ? 'seriesDenied' : 'configureFirst'),
  }
}

export function issuerPagePresentation(input: {
  buffer: IssuerBuffer; tab: IssuerTab; history: boolean; state: string; active: boolean
  failure: IssuerFailure | null; loadingRecord: boolean
  canDisplay: boolean; canConfigure: boolean; canRebase: boolean; canView: boolean; canRetry: boolean
  receiptVerified: boolean; conflict: boolean; absent: boolean; busy: boolean; errors: Record<string, boolean>
  currentName: string | undefined
}, t: FinanceText) {
  const { buffer, state, busy, conflict, errors } = input
  const pending = Boolean(buffer.attempt)
  const status = buffer.receipt ? input.receiptVerified ? 'accepted' : 'unavailable'
    : !pending && buffer.touched.length && ['saved', 'local'].includes(state) ? 'local' : state
  const showCurrent = input.canDisplay && buffer.initialized
  const showConflict = conflict || (pending && ['conflict', 'invalid'].includes(state))
  const refresh = financeAction('refresh', t('refresh'))
  const rebase = financeAction('reviewLatest', t('reviewLatest'), busy)
  const errorTabs = Object.keys(errors)
  const errorTab: IssuerTab = errorTabs.some(id => IDENTITY_ERROR_FIELDS.has(id))
    ? 'identity'
    : errorTabs.some(id => APPEARANCE_ERROR_FIELDS.has(id))
      ? 'appearance'
      : 'tax'
  const readState = input.failure ? input.failure === 'denied' ? 'readDenied' : 'unavailable'
    : !input.active ? 'loading'
      : showCurrent ? null
        : !input.canView ? 'readDenied'
          : input.loadingRecord || input.canDisplay ? 'loading' : 'unavailable'
  const readNotice = readState && {
    message: t(readState), alert: readState === 'unavailable', retry: readState !== 'loading',
  }
  return {
    title: t('title'), back: financeDestination('back', t('title'), '/finance/live'),
    intro: input.active ? t('intro') : null,
    status: status ? { message: t('status.' + status),
      alert: ['invalid', 'conflict', 'collision', 'storage', 'unavailable', 'denied'].includes(status) } : null,
    readNotice, refresh,
    pending: pending ? { hint: t('pendingHint'),
      actions: [
        ...(input.canView ? [financeAction('check', t('check'), busy)] : []),
        ...(input.canRetry && !input.receiptVerified && status !== 'collision'
          ? [financeAction('retry', t('retryExact'), busy)] : []),
        ...(buffer.receipt ? [refresh] : []),
      ] } : null,
    retryStorage: status === 'storage' ? financeAction('retryStorage', t('retryStorage'), busy) : null,
    rebase: input.canRebase ? { title: t('changedTitle'), description: t('changedHint'), action: rebase } : null,
    current: showCurrent ? {
      notice: input.canConfigure ? null : t('viewOnly'),
      tabs: issuerTabs.map(value => ({ value, label: t('tabs.' + value) })),
      tab: input.tab,
      conflict: showConflict ? { title: t('changedTitle'), description: t('changedHint'),
        name: input.currentName || t('missing'),
        action: !pending || input.absent && ['conflict', 'invalid'].includes(state) ? rebase : null } : null,
      formError: errors[''] ? t('invalidField') : null,
      showErrors: errorTabs.length ? { label: t('showErrors'), tab: errorTab } : null,
      submit: input.canConfigure ? financeAction('configure', t('save'), busy || pending || conflict) : null,
      localHint: input.canConfigure ? t('localHint') : null,
    } : null,
    history: showCurrent && buffer.history.length ? { title: t('previousAttempts'), expanded: input.history,
      rows: input.history ? buffer.history.map((row, index) => ({
        id: index, label: t(row.attempt.action === 'issuer.configure' ? 'savedIssuer' : 'savedSeries'),
        value: row.attempt.action === 'issuer.configure'
          ? row.attempt.command.configuration.business.legalName || t('missing') : row.attempt.command.prefix || t('noPrefix'),
        status: t(row.receipt ? 'historyAccepted' : 'historyRefused'),
      })) : [] } : null,
  }
}
