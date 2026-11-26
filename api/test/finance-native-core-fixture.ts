import assert from 'node:assert/strict'
import { financeFixtureFiles } from './finance-native-fixture-files.js'
import { finalizeFixtureInvoice } from './finance-native-custody.fixture.js'
import { financeDocumentLifecycleFor } from '../src/services/finance-native-legal/lifecycle.js'
import { prepareNumberedFinanceCredit } from '../src/services/finance-native-credit/index.js'
import { randomUUID } from 'node:crypto'
import { persistNumberedFinanceInvoice } from '../src/services/finance-native-issue/document.js'
import { prepareNumberedFinanceInvoice } from '../src/services/finance-native-issue/index.js'
import { FinanceDraftContentSchema } from '@nessie/schemas'
import { FINANCE_NATIVE_ISSUER_RULESETS, FINANCE_NATIVE_NUMBERING_POLICY,
  type FinanceNativeCommercialFacts } from '@nessie/schemas/finance-native-rules'
import { FinanceNativeIssuerCommercialProfileSchema, FinanceNativeInvoiceCommitSchema } from '@nessie/schemas/finance-native-operations'
import { createFinanceDraftFixture, draftEntered } from './finance-drafts-fixture.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import type { FinanceNativeRequirement } from '../src/services/finance-native-access.js'
import { configureFinanceNativeIssuer, createFinanceNativeSeries,
  financeNativeRuleContext, prepareFinanceNativeIssueEvidence } from '../src/services/finance-native-core/index.js'

export const createFinanceNativeCoreFixture = async (country: 'GB' | 'CZ' = 'GB') => {
  const f = await createFinanceDraftFixture()
  const actor = f.state.actor, ledgerId = randomUUID(), issuerId = randomUUID()
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(value => value.issuingCountryCode === country)!
  const configuration = { schemaVersion: 1 as const, reference: { organizationId: f.org.id, teamId: f.team.id,
    issuerId, configurationVersion: 1 }, business: { legalName: country === 'GB' ? 'Fixture Ltd' : 'Fixture s.r.o.',
    postalAddress: { lines: ['1 Fixture Street'], locality: 'Fixture Town', postalCode: '12345', countryCode: country },
    registrations: country === 'CZ' ? [{ scheme: 'CZ_ICO', value: '12345678' }] : [],
    taxRegistrations: [{ scheme: country === 'GB' ? 'GB_VAT' : 'CZ_DIC',
      value: country === 'GB' ? 'GB123456789' : 'CZ12345678' }] }, issuingCountryCode: country,
  defaultCurrencyCode: country === 'GB' ? 'GBP' : 'CZK', ruleset: rule.reference, retentionPolicy: rule.retentionPolicy }
  const facts: FinanceNativeCommercialFacts = { legalForm: country === 'GB' ? 'uk_private_limited' : 'cz_sro',
    issuerEstablishedCountryCode: country, debtorEstablishedCountryCode: country, placeOfSupplyCountryCode: country,
    territory: country === 'GB' ? 'great_britain' : 'czech_republic', recipientKind: 'business', supplyKind: 'services',
    supplyStatus: 'completed', regime: 'ordinary', discountTreatment: 'none', earlierPaymentOrInvoice: false,
    supplyDate: '2026-11-08', taxPointDate: '2026-11-08', taxTreatment: 'domestic_standard', vatStatus: 'registered',
    vatStatusValidFrom: '2026-01-01', vatStatusValidThrough: null, issuerContact: 'accounts@fixture.invalid',
    czechRegisterEntry: country === 'CZ' ? 'Fixture court, section C, file 123' : null,
    recipientTaxIdentifier: { status: 'not_allocated' }, dueDateBasis: 'agreed_date',
    electronicRecipientAgreement: true, plannedAvailabilityDate: '2026-11-08', accountingPeriodEnd: '2026-12-31',
    vatPeriodEnd: '2026-11-30', retentionExtensionThrough: null, legalHold: true,
    accountingResponsibilityReference: country === 'CZ' ? randomUUID() : null, localTaxFx: null,
    ukTaxPointBasis: country === 'GB' ? { method: 'invoice_within_14_days', validFrom: '2026-01-01',
      validThrough: null, evidenceReference: randomUUID() } : null }
  const commercialProfile = FinanceNativeIssuerCommercialProfileSchema.parse(Object.fromEntries(
    ['legalForm','issuerEstablishedCountryCode','territory','regime','vatStatus','vatStatusValidFrom',
      'vatStatusValidThrough','issuerContact','czechRegisterEntry','accountingResponsibilityReference','ukTaxPointBasis']
      .map(key => [key, facts[key as keyof typeof facts]])))
  const setup = { contractVersion: 1 as const, key: randomUUID(), ledgerId, expectedConfigurationVersion: 0,
    configuration, commercialProfile }
  const grant = (requirement: FinanceNativeRequirement, actorId = actor.actor.actorId,
    conditions?: Record<string, unknown>) => createPolicyRule(f.prisma, { organizationId: f.org.id,
      scope: 'team', scopeId: f.team.id, ...requirement, effect: 'allow', conditions,
      createdBy: actor.actor.actorId, bindings: [{ actorType: 'user', actorId }] })
  await grant({ resourceType: 'finance_issuer', action: 'admin' })
  const configure = (input: unknown = setup) => configureFinanceNativeIssuer(f.prisma, actor, input)
  const series = { contractVersion: 1 as const, ledgerId, key: randomUUID(), seriesId: randomUUID(),
    issuer: configuration.reference, kind: 'invoice' as const, prefix: 'I/', firstNumber: '1',
    numberingPolicy: FINANCE_NATIVE_NUMBERING_POLICY }
  const initialize = async () => { await configure(); await createFinanceNativeSeries(f.prisma, actor, series) }
  const saveDraft = async () => {
    const request = f.request()
    request.content = FinanceDraftContentSchema.parse({ ...request.content,
      currency: draftEntered(country === 'GB' ? 'GBP' : 'CZK'), issueDate: draftEntered('2026-11-08'),
      dueDate: draftEntered('2026-12-08'), terms: draftEntered('Agreed payment by 8 December 2026'),
      billTo: { ...request.content.billTo, commercial: { legalName: draftEntered('Fixture Debtor Ltd'),
        address: { lines: [draftEntered('2 Fixture Street')], locality: draftEntered('Fixture Town'),
          postalCode: draftEntered('12345'), countryCode: draftEntered(country) } } },
      lines: request.content.lines.map(line => ({ ...line, tax: draftEntered({ mode: 'exclusive',
        components: [{ componentId: 'vat', ratePercent: country === 'GB' ? '20' : '21' }] }) })) })
    await f.drafts.save(actor, request)
    const event = await f.prisma.financeDraftEvent.findFirstOrThrow({ where: { draftId: request.draftId,
      organizationId: f.org.id, teamId: f.team.id, revision: 1 } })
    return { command: { contractVersion: 1 as const, ledgerId, key: randomUUID(), draftId: request.draftId,
      expectedDraftRevision: 1, expectedDraftHash: event.contentHash, issuer: configuration.reference,
      seriesId: series.seriesId, facts: structuredClone(facts) }, request }
  }
  // A test-only internal writer, not a product handler, source admission or enabled issue capability.
  const writer = { action: 'invoice.prepare' as const, schema: FinanceNativeInvoiceCommitSchema,
    prepare: async (context: Parameters<typeof prepareFinanceNativeIssueEvidence>[0],
      command: ReturnType<typeof FinanceNativeInvoiceCommitSchema.parse>) => {
      const draft = await context.tx.financeDraft.findFirstOrThrow({ where: { id: command.draftId,
        organizationId: context.organizationId, teamId: context.teamId, revision: command.expectedDraftRevision,
        deletedAt: null } })
      const event = await context.tx.financeDraftEvent.findFirstOrThrow({ where: { draftId: draft.id,
        organizationId: context.organizationId, teamId: context.teamId,
        revision: command.expectedDraftRevision, contentHash: command.expectedDraftHash } })
      assert.ok(event)
      const id = randomUUID()
      const evidence = await prepareFinanceNativeIssueEvidence(context, id, { contractVersion: 1,
        context: financeNativeRuleContext(context), issuer: configuration, draft: draft.content,
        calculation: draft.preview, facts: command.facts, numbering: { seriesId: command.seriesId, issuerId,
          policy: series.numberingPolicy } })
      if (evidence.rules.kind !== 'invoice') throw Error('Expected invoice evidence')
      return { resultId: id, apply: () => persistNumberedFinanceInvoice(f.prisma, context, command, evidence) }
    } }
  const fixtureFiles = await financeFixtureFiles(f.prisma)
  const { files } = fixtureFiles
  const lifecycle = financeDocumentLifecycleFor(f.serviceDeps, files)
  const prepare = (input: unknown) => prepareNumberedFinanceInvoice(
    f.prisma, actor, input, { crm: f.serviceDeps, files })
  const finalized = async (kind: 'invoice' | 'credit', input: unknown) => {
    const numbered = kind === 'invoice' ? await prepare(input)
      : await prepareNumberedFinanceCredit(f.prisma, actor, input, { crm: f.serviceDeps, files })
    return finalizeFixtureInvoice({ files, lifecycle, prisma: f.prisma, actor, ledgerId, kind,
      documentId: numbered.receipt.resultId })
  }
  const close = async () => {
    try { await f.close() } finally { await fixtureFiles.close() }
  }
  return { ...f, close, files, lifecycle, finalized, actor, ledgerId, issuerId, setup, configuration, facts,
    commercialProfile,
    series, grant, configure, initialize, saveDraft, prepare,
    issue: (input: unknown) => finalized('invoice', input), writer }
}
