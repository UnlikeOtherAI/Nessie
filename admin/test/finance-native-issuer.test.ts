import { issuerFormPresentation, issuerPagePresentation } from '../src/facades/finance-native-issuer/presentation'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { issuerForm, issuerSetup, prefillIssuerFormFromEntity, rebaseIssuerForm } from '../src/facades/finance-native-issuer/model'
import { issuerBufferKey } from '../src/facades/finance-native-issuer/useIssuerEditor'
import type { FinanceEntity } from '../src/facades/finance-entities/api'
import { createSeriesAttempt, issuerAttemptHash, validateIssuerReceipt } from '../src/facades/finance-native-issuer/attempts'
import { emptyIssuerBuffer, reviveIssuerBuffer } from '../src/facades/finance-native-issuer/buffer'
import { validateIssuerSetupRejection } from '../src/facades/finance-native-issuer/reconciliation'
import { issuerContextFromTransport } from '../src/facades/finance-native-issuer/gateway'
import { fixtureIssuerState, issuerIds } from '../e2e/finance-native-issuer/data'

const key = '66666666-6666-4666-8666-666666666666'
test('partial setup retains missing commercial, establishment, VAT and policy facts without deriving human identity', () => {
  const command = issuerSetup(issuerIds, null, issuerForm(null), key)
  assert.equal(command.expectedConfigurationVersion, 0)
  assert.equal(command.configuration.reference.configurationVersion, 1)
  assert.deepEqual(command.configuration.business, { registrations: [], taxRegistrations: [] })
  assert.equal(command.configuration.issuingCountryCode, null)
  assert.equal(command.configuration.defaultCurrencyCode, null)
  assert.equal(command.configuration.ruleset, null)
  assert.equal(command.configuration.retentionPolicy, null)
  assert.equal(command.commercialProfile, null)
  assert.equal('ownerCountry' in command.configuration, false)
})
test('human rule selection uses actual dated catalogue pins and keeps establishment distinct from issuing country', () => {
  const form = { ...issuerForm(null), country: 'CZ', currency: 'CZK', rules: 'CZ' as const }
  const command = issuerSetup(issuerIds, null, form, key)
  assert.equal(command.configuration.ruleset?.id, 'native-cz-domestic-b2b')
  assert.equal(command.configuration.retentionPolicy?.id, 'native-cz-company-retention-floor')
  assert.equal(command.commercialProfile, null)
  assert.equal(issuerSetup(issuerIds, null, { ...form, country: 'US' }, key).configuration.issuingCountryCode, 'US')
  // Saving unsupported intent is allowed; it is not country acceptance or issue enablement.
})
test('raw invalid country/date and missing tax-point evidence refuse without changing the form', () => {
  const raw = { ...issuerForm(null), country: ' gb ', vatFrom: '2026-02-30', ukMethod: 'invoice_within_14_days' }
  const copy = structuredClone(raw)
  assert.throws(() => issuerSetup(issuerIds, null, raw, key))
  assert.deepEqual(raw, copy)
  const vat = { ...issuerForm(null), vatStatus: 'registered', vatFrom: '2026-05-01',
    vatEnd: 'dated' as const, vatUntil: '2026-04-30' }
  assert.throws(() => issuerSetup(issuerIds, null, vat, key))
  assert.throws(() => issuerSetup(issuerIds, null, { ...issuerForm(null),
    ukMethod: 'invoice_within_14_days', ukFrom: '2026-01-01', ukEnd: 'open' }, key))
})
test('unknown, open and dated VAT intervals remain distinct; retained noneditable evidence is preserved', () => {
  const state = fixtureIssuerState()
  state.commercialProfile = { accountingResponsibilityReference: randomUUID(), vatStatusValidThrough: null }
  const form = issuerForm(state)
  assert.equal(form.vatEnd, 'open')
  const command = issuerSetup(issuerIds, state, form, key)
  assert.equal(command.commercialProfile?.vatStatusValidThrough, null)
  assert.equal(command.commercialProfile?.accountingResponsibilityReference,
    state.commercialProfile.accountingResponsibilityReference)
  assert.equal(issuerSetup(issuerIds, state, { ...form, vatEnd: '' }, key).commercialProfile?.vatStatusValidThrough, undefined)
})
test('rebasing retains only changed fields and preserves newer saved fields from the current version', () => {
  const state = fixtureIssuerState(); const raw = { ...issuerForm(state), contact: 'My contact', country: 'GB' }
  state.configuration.business.legalName = 'Another writer’s saved name'
  const rebased = rebaseIssuerForm(state, raw, ['contact'])
  assert.equal(rebased.contact, 'My contact'); assert.equal(rebased.country, '')
  assert.equal(rebased.legalName, 'Another writer’s saved name')
  assert.equal(raw.country, 'GB')
})
test('series retains exact bigint input and never rounds it through Number', () => {
  const state = fixtureIssuerState()
  const attempt = createSeriesAttempt(issuerIds.ledgerId, state.configuration.reference,
    { kind: 'credit', prefix: 'CN/2026-', firstNumber: '9007199254740993' })
  assert.ok(attempt.action === 'series.create')
  assert.equal(attempt.command.firstNumber, '9007199254740993')
  for (const firstNumber of ['0', '01', '1.0', '1e3', '9223372036854775808'])
    assert.throws(() => createSeriesAttempt(issuerIds.ledgerId, state.configuration.reference,
      { kind: 'invoice', prefix: 'INV-', firstNumber }))
})
test('browser commitment equals the independent exact canonical core envelope oracle', async () => {
  const command = issuerSetup(issuerIds, null, issuerForm(null), key)
  const attempt = { action: 'issuer.configure' as const, command }
  const reference = '{"configurationVersion":1,"issuerId":"' + issuerIds.issuerId
    + '","organizationId":"' + issuerIds.organizationId + '","teamId":"' + issuerIds.teamId + '"}'
  const configuration = '{"business":{"registrations":[],"taxRegistrations":[]},"defaultCurrencyCode":null,'
    + '"issuingCountryCode":null,"reference":' + reference + ',"retentionPolicy":null,"ruleset":null,"schemaVersion":1}'
  const envelope = '{"action":"issuer.configure","command":{"commercialProfile":null,"configuration":'
    + configuration + ',"contractVersion":1,"expectedConfigurationVersion":0,"key":"' + key
    + '","ledgerId":"' + issuerIds.ledgerId + '"},"commitmentVersion":"finance-native-command-v1","contractVersion":1}'
  assert.equal(await issuerAttemptHash(attempt), createHash('sha256').update(envelope).digest('hex'))
  const receipt = { id: randomUUID(), ledgerId: issuerIds.ledgerId, key, contractVersion: 1,
    action: attempt.action, inputHash: await issuerAttemptHash(attempt), resultId: issuerIds.issuerId,
    actor: { humanSubject: 'synthetic-fixture', agentId: null }, outcome: 'committed', sequence: '1',
    knownAt: '2026-11-08T00:00:00Z', effectiveAt: '2026-11-08T00:00:00Z' }
  assert.deepEqual(await validateIssuerReceipt(attempt, receipt), receipt)
  for (const patch of [{ key: randomUUID() }, { ledgerId: randomUUID() }, { resultId: randomUUID() },
    { action: 'series.create' }, { inputHash: 'a'.repeat(64) }])
    await assert.rejects(validateIssuerReceipt(attempt, { ...receipt, ...patch }))
})
test('restored attempts refuse foreign team/ledger/issuer and unknown form paths', () => {
  const buffer = { ...emptyIssuerBuffer(issuerIds), initialized: true }
  assert.ok(reviveIssuerBuffer(buffer, issuerIds, issuerIds.ledgerId))
  assert.equal(reviveIssuerBuffer(buffer, { ...issuerIds, teamId: randomUUID() }, issuerIds.ledgerId), null)
  assert.equal(reviveIssuerBuffer(buffer, issuerIds, randomUUID()), null)
  assert.equal(reviveIssuerBuffer({ ...buffer, touched: ['nonexistent'] }, issuerIds, issuerIds.ledgerId), null)
})
test('all seven feature catalogs have identical nonempty keys and interpolation variables', () => {
  const leaves = (value: Record<string, unknown>, prefix = ''): Record<string, string> =>
    Object.fromEntries(Object.entries(value).flatMap(([key, child]) => typeof child === 'string'
      ? [[prefix + key, child]] : Object.entries(leaves(child as Record<string, unknown>, prefix + key + '.'))))
  const source = leaves(JSON.parse(readFileSync(new URL('../src/i18n/locales/en-GB/financeNativeIssuer.json', import.meta.url), 'utf8')))
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const catalog = leaves(JSON.parse(readFileSync(new URL('../src/i18n/locales/' + locale
      + '/financeNativeIssuer.json', import.meta.url), 'utf8')))
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(source).sort())
    for (const [path, value] of Object.entries(catalog)) {
      assert.ok(value.trim(), locale + ' ' + path)
      assert.deepEqual(value.match(/{{[^}]+}}/g) ?? [], source[path].match(/{{[^}]+}}/g) ?? [])
    }
  }
})

test('actual owner-14 discovery keeps read/admin independent and never treats unavailable effects as legal readiness', () => {
  const input = { contractVersion: 1, organizationId: issuerIds.organizationId, teamId: issuerIds.teamId,
    ledger: { id: issuerIds.ledgerId }, admittedActions: [{ resourceType: 'finance_issuer', action: 'admin' }],
    effects: 'unavailable', customerAvailability: 'not_asserted' }
  assert.deepEqual(issuerContextFromTransport(input).actions, { view: false, configure: true, createSeries: true })
  assert.deepEqual(issuerContextFromTransport({ ...input,
    admittedActions: [{ resourceType: 'finance_invoice', action: 'create' }] }).actions,
  { view: false, configure: false, createSeries: false })
  assert.deepEqual(issuerContextFromTransport({ ...input,
    admittedActions: [{ resourceType: 'finance_issuer', action: 'view' }] }).actions,
  { view: true, configure: false, createSeries: false })
  assert.throws(() => issuerContextFromTransport({ ...input, effects: 'available' }))
})

test('setup rebase requires an exact authoritative rejection and retains the original namespace in history', async () => {
  const command = issuerSetup(issuerIds, null, issuerForm(null), key)
  const attempt = { action: 'issuer.configure' as const, command }
  const canonical = { ...issuerIds, ledgerId: randomUUID(), issuerId: randomUUID() }
  const state = fixtureIssuerState()
  state.configuration.reference.issuerId = canonical.issuerId
  const proof = { status: 'namespace_rejected' as const,
    original: { ledgerId: command.ledgerId, key, inputHash: await issuerAttemptHash(attempt) },
    canonical: { ledgerId: canonical.ledgerId, issuerId: canonical.issuerId,
      configurationVersion: state.configuration.reference.configurationVersion } }
  const checked = await validateIssuerSetupRejection(attempt, proof, canonical.ledgerId, state)
  const pending = { ...emptyIssuerBuffer(issuerIds), initialized: true, attempt }
  assert.ok(reviveIssuerBuffer(pending, issuerIds, canonical.ledgerId), 'pending attempt survives new context namespace')
  const rebased = { ...pending, scope: canonical, base: state, attempt: null,
    history: [{ attempt, receipt: null, rejection: checked }] }
  assert.ok(reviveIssuerBuffer(rebased, issuerIds, canonical.ledgerId))
  assert.equal(rebased.history[0]!.attempt.command.key, key)
  assert.equal(rebased.history[0]!.attempt.command.ledgerId, issuerIds.ledgerId)
  assert.equal(reviveIssuerBuffer({ ...rebased, history: [{ attempt, receipt: null }] },
    issuerIds, canonical.ledgerId), null)
  await assert.rejects(validateIssuerSetupRejection(attempt,
    { status: 'unresolved', original: proof.original }, canonical.ledgerId, state))
  for (const patch of [{ key: randomUUID() }, { ledgerId: randomUUID() }, { inputHash: 'a'.repeat(64) }])
    await assert.rejects(validateIssuerSetupRejection(attempt, { ...proof, original: { ...proof.original, ...patch } },
      canonical.ledgerId, state))
})

test('issuer presentation keeps dated controls and excludes unverified command material', () => {
  const form = { ...issuerForm(null), country: 'GB', legalForm: 'retained-unknown', vatEnd: 'dated' as const }
  const display = issuerFormPresentation(form, { vatUntil: true }, false, false, key => key, day => day)
  assert.equal(display.identity.fields.find(field => field.id === 'legalForm')?.options.at(-1)?.id, 'retained-unknown')
  assert.equal(display.tax.flatMap(section => section.fields).find(field => field.id === 'vatUntil')?.error, 'invalidField')
  assert.equal(display.tax.flatMap(section => section.fields).find(field => field.id === 'ukMethod')?.disabled, true)

  const buffer = { ...emptyIssuerBuffer(issuerIds), initialized: true,
    attempt: { action: 'issuer.configure' as const, command: issuerSetup(issuerIds, null, issuerForm(null), key) } }
  const page = issuerPagePresentation({
    buffer, tab: 'identity', history: false, state: 'collision', active: true, failure: null, loadingRecord: false,
    canDisplay: true, canConfigure: true, canRebase: false, canView: true, canRetry: true,
    receiptVerified: false, conflict: false, absent: false, busy: true, errors: {}, currentName: undefined,
  }, key => key)
  assert.deepEqual(page.pending?.actions, [{ id: 'check', label: 'check', disabled: true }])
  assert.ok(page.current?.submit?.disabled)
  assert.equal(JSON.stringify(page).includes(key), false)
})

test('issuer fields and actions name the registration group even when row numbers match', () => {
  const form = { ...issuerForm(null), registrations: [{ scheme: 'Company', value: '12345678' }],
    taxRegistrations: [{ scheme: 'VAT', value: 'GB999999973' }] }
  const display = issuerFormPresentation(form, {}, true, false, key => key, day => day)
  for (const group of display.registrations) {
    const row = group.rows[0]!
    assert.deepEqual(row.fields.map(field => field.label), [group.id + '.scheme', group.id + '.value'])
    assert.equal(group.add?.label, group.id + '.add')
    assert.equal(row.remove.accessibleLabel, group.id + '.remove')
  }
})

test('issuer history distinguishes a missing legal name from the request outcome', () => {
  const attempt = { action: 'issuer.configure' as const, command: issuerSetup(issuerIds, null, issuerForm(null), key) }
  const page = issuerPagePresentation({
    buffer: { ...emptyIssuerBuffer(issuerIds), initialized: true, history: [{ attempt, receipt: null }] },
    tab: 'identity', history: true, state: '', active: true, failure: null, loadingRecord: false,
    canDisplay: true, canConfigure: false, canRebase: false, canView: true, canRetry: false,
    receiptVerified: false, conflict: false, absent: false, busy: false, errors: {}, currentName: undefined,
  }, key => key)
  assert.deepEqual(page.history?.rows, [
    { id: 0, label: 'savedIssuer', value: undefined, status: 'historyRefused' },
  ])
})

test('issuer shows loading until the configured record arrives and offers refresh after a failed read', () => {
  const base = fixtureIssuerState()
  const input: Parameters<typeof issuerPagePresentation>[0] = {
    buffer: emptyIssuerBuffer(issuerIds), tab: 'identity', history: false, state: '', active: true,
    failure: null, loadingRecord: true, canDisplay: false, canConfigure: true, canRebase: false, canView: true,
    canRetry: true, receiptVerified: false, conflict: false, absent: false, busy: false, errors: {},
    currentName: undefined,
  }
  const present = (patch: Partial<typeof input> = {}) => issuerPagePresentation({ ...input, ...patch }, key => key)
  assert.deepEqual(present().readNotice, { message: 'loading', alert: false, retry: false })
  assert.equal(present({ loadingRecord: false, canDisplay: true }).readNotice?.message, 'loading')
  assert.deepEqual(present({ failure: 'unavailable' }).readNotice, { message: 'unavailable', alert: true, retry: true })
  assert.equal(present({ failure: 'denied' }).readNotice?.message, 'readDenied')
  assert.equal(present({ canView: false }).readNotice?.message, 'readDenied')
  const configured = present({ loadingRecord: false, canDisplay: true,
    currentName: base.configuration.business.legalName ?? undefined,
    buffer: { ...input.buffer, base, initialized: true, form: issuerForm(base) } })
  assert.equal(configured.readNotice, null)
  assert.ok(configured.current?.submit)
})

test('multi-entity team prefill configures UK and Czech companies independently with v2 EU/UK rulesets and appearance', () => {
  const ukEntity: FinanceEntity = {
    id: randomUUID(), organizationId: issuerIds.organizationId, teamId: issuerIds.teamId,
    slug: 'unlikeotherai-uk', bookKey: 'default', name: 'UnlikeOtherAI Ltd', legalName: 'UnlikeOtherAI Ltd',
    entityKind: 'company',
    countryCode: 'GB', currency: 'GBP', legalForm: 'Private Limited Company',
    vatRegistered: true, vatNumber: 'GB123456789', companyRegistrationNumber: '12345678',
    taxId: null, fiscalYearStartMonth: 1, fiscalYearStartDay: 1, reportingTimezone: 'Europe/London',
    isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  }
  const czEntity: FinanceEntity = {
    id: randomUUID(), organizationId: issuerIds.organizationId, teamId: issuerIds.teamId,
    slug: 'unlikeotherai-cz', bookKey: 'entity:unlikeotherai-cz', name: 'UnlikeOtherAI s.r.o.',
    legalName: 'UnlikeOtherAI s.r.o.', entityKind: 'company',
    countryCode: 'CZ', currency: 'CZK', legalForm: 's.r.o.',
    vatRegistered: true, vatNumber: 'CZ12345678', companyRegistrationNumber: '12345678',
    taxId: null, fiscalYearStartMonth: 1, fiscalYearStartDay: 1, reportingTimezone: 'Europe/Prague',
    isDefault: false, archivedAt: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  }

  const ukForm = prefillIssuerFormFromEntity(issuerForm(null), ukEntity)
  ukForm.template = 'executive'
  ukForm.accentColor = '#0F4C81'
  ukForm.ukSortCode = '04-00-04'
  ukForm.ukAccountNumber = '12345678'
  ukForm.placeOfRegistration = 'England and Wales'
  const ukCmd = issuerSetup(issuerIds, null, ukForm, key)
  assert.equal(ukCmd.configuration.issuingCountryCode, 'GB')
  assert.equal(ukCmd.configuration.defaultCurrencyCode, 'GBP')
  assert.equal(ukCmd.configuration.ruleset?.id, 'native-gb-eu-uk-invoicing')
  assert.equal(ukCmd.configuration.ruleset?.version, '2026-12-20.v2')
  assert.equal(ukCmd.appearance?.template, 'executive')
  assert.equal(ukCmd.appearance?.accentColor, '#0F4C81')
  assert.equal(ukCmd.appearance?.paymentDetails?.ukSortCode, '04-00-04')
  assert.equal(ukCmd.appearance?.statutoryDisclosures?.placeOfRegistration, 'England and Wales')

  const czForm = prefillIssuerFormFromEntity(issuerForm(null), czEntity)
  czForm.template = 'modern'
  czForm.accentColor = '#0D6E52'
  czForm.czAccountNumber = '123456789/0800'
  czForm.registerEntry = 'Městský soud v Praze, C 12345'
  const czCmd = issuerSetup(issuerIds, null, czForm, key)
  assert.equal(czCmd.configuration.issuingCountryCode, 'CZ')
  assert.equal(czCmd.configuration.defaultCurrencyCode, 'CZK')
  assert.equal(czCmd.configuration.ruleset?.id, 'native-cz-eu-uk-invoicing')
  assert.equal(czCmd.appearance?.template, 'modern')
  assert.equal(czCmd.appearance?.paymentDetails?.czAccountNumber, '123456789/0800')
  assert.equal(czCmd.appearance?.statutoryDisclosures?.registerEntry, 'Městský soud v Praze, C 12345')
  assert.equal(czCmd.commercialProfile?.czechRegisterEntry, 'Městský soud v Praze, C 12345')

  // Entity-scoped draft buffer keys are distinct when team context is present
  const ukBufferKey = issuerBufferKey(ukEntity.id)
  assert.equal(ukBufferKey === issuerBufferKey(czEntity.id) && ukBufferKey !== null, false)

  // Locked country from bound FinanceEntity disables country/currency changes and restricts rules to that country
  const lockedCz = issuerFormPresentation(czForm, {}, true, false, k => k, day => day, 'CZ')
  const taxFields = lockedCz.tax.flatMap(section => section.fields)
  assert.equal(taxFields.find(f => f.id === 'country')?.disabled, true)
  assert.equal(taxFields.find(f => f.id === 'currency')?.disabled, true)
  assert.equal(taxFields.find(f => f.id === 'establishedCountry')?.disabled, true)
  const rulesOptions = taxFields.find(f => f.id === 'rules')?.options.map(o => o.id).filter(Boolean) ?? []
  assert.equal(rulesOptions.includes('v2:CZ'), true)
  assert.equal(rulesOptions.includes('v2:GB'), false)
  // Each rule set shows the dates it covers.
  const dated = issuerFormPresentation(czForm, {}, true, false,
    (k, values) => k + '|' + (values?.from ?? '') + '|' + (values?.through ?? ''), day => day, 'CZ')
    .tax.flatMap(section => section.fields).find(f => f.id === 'rules')?.options
  assert.equal(dated?.find(o => o.id === 'v2:CZ')?.label, 'countryRules|2026-01-01|2027-12-31')
  assert.equal(dated?.find(o => o.id === 'CZ')?.label, 'options.rules.CZ|2026-01-01|2026-12-31')

  // French issuer profile persists enterpriseSizeTier (large_or_eti / vat_group / sme_or_micro)
  // and renders selector for FR.
  const frForm = { ...issuerForm(null), country: 'FR', currency: 'EUR', rules: 'v2:FR', enterpriseSizeTier: 'sme_or_micro' }
  const frCmd = issuerSetup(issuerIds, null, frForm, key)
  assert.equal(frCmd.commercialProfile?.enterpriseSizeTier, 'sme_or_micro')
  const frTax = issuerFormPresentation(frForm, {}, true, false, k => k, day => day, 'FR').tax.flatMap(s => s.fields)
  assert.deepEqual(
    frTax.find(f => f.id === 'enterpriseSizeTier')?.options.map(o => o.id).filter(Boolean),
    ['large_or_eti', 'vat_group', 'sme_or_micro'],
  )
  // UK issuer profile persists adopted ukVatFxMethod and exposes selector on GB.
  const ukFxForm = { ...ukForm, ukVatFxMethod: 'market_selling' }
  assert.equal(issuerSetup(issuerIds, null, ukFxForm, key).commercialProfile?.ukVatFxMethod, 'market_selling')
  const ukTax = issuerFormPresentation(ukFxForm, {}, true, false, k => k, day => day, 'GB').tax.flatMap(s => s.fields)
  assert.deepEqual(ukTax.find(f => f.id === 'ukVatFxMethod')?.options.map(o => o.id).filter(Boolean), ['market_selling', 'hmrc_period'])

  // Prefill preserves already-edited values and maps German taxId to DE_STEUERNUMMER.
  const deEntity = { ...czEntity, id: '00000000-0000-4000-8000-0000000000de', name: 'Muster GmbH', countryCode: 'DE', currency: 'EUR', vatRegistered: false, vatNumber: null, taxId: '12345678901' }
  const preEdited = { ...issuerForm(null), documentLocale: 'en-GB', taxRegistrations: [{ scheme: 'DE_KU_IDNR', value: 'DE129274202-EX' }] }
  const mergedDe = prefillIssuerFormFromEntity(preEdited, deEntity, ['documentLocale'])
  assert.equal(mergedDe.legalName, 'Muster GmbH')
  assert.equal(mergedDe.documentLocale, 'en-GB')
  assert.deepEqual(mergedDe.taxRegistrations, [{ scheme: 'DE_KU_IDNR', value: 'DE129274202-EX' }])
  assert.deepEqual(prefillIssuerFormFromEntity(issuerForm(null), deEntity).taxRegistrations, [{ scheme: 'DE_STEUERNUMMER', value: '12345678901' }])
})
