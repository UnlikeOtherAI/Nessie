import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { FinanceIssuerConfigurationSchema } from '@nessie/schemas'
import { FinanceNativeIssuerCommercialProfileSchema, type FinanceNativeCreditCommit } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { FINANCE_NATIVE_RULES_V2_VERSION, getFinanceInvoicingJurisdiction } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { isStandalonePdfIssuePermitted } from '../finance-native-rules/eu-uk-helpers.js'
import { financeNativeCreditDateRefusal, financeNativeRulesRefusal } from '../finance-native-rules/index.js'
import { financeNativeRuleContext, prepareFinanceNativeCorrectionEvidence,
  persistFinanceNativeDocumentEvidence, requireFinanceNativeIssuerVersion,
  type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { refuseFinanceNativeCore as refuse, refuseFinanceNativeRules } from '../finance-native-core/errors.js'
import { assertFinanceNativeCreditHistoricalPrefixes, creditCalculation, loadFinanceNativeCreditHistory,
  FINANCE_NATIVE_CREDIT_HISTORY_LIMIT } from './history.js'
import { loadFinanceNativeCreditOriginal, sameCreditFact } from './original.js'
import { financeNativeCreditContent } from './document.js'

/** Trusted internal preparation under the kernel's ledger lock; never a transport/runtime callback. */
export async function prepareFinanceNativeCredit(context: FinanceNativeTransaction,
  command: FinanceNativeCreditCommit) {
  if (context.action !== 'credit.prepare' || !sameCreditFact(context.command, command)
    || context.ledgerId !== command.ledgerId) return refuse('evidence_mismatch')
  const version = await requireFinanceNativeIssuerVersion(context, command.issuer)
  const configuration = FinanceIssuerConfigurationSchema.parse(version.configuration)
  const original = await loadFinanceNativeCreditOriginal(context.tx, context, command.originalInvoiceId)
  if (original.document.issuerId !== command.issuer.issuerId) return refuse('issuer_mismatch')
  if (!sameCreditFact(configuration.reference, command.issuer)
    || configuration.issuingCountryCode !== original.configuration.issuingCountryCode) return refuse('rules_refused')
  if (!sameCreditFact(configuration.ruleset, original.configuration.ruleset)
    || !sameCreditFact(configuration.retentionPolicy, original.configuration.retentionPolicy))
    return refuseFinanceNativeRules(financeNativeCreditDateRefusal(original.configuration.ruleset, command.issueDate)
      ?? financeNativeRulesRefusal('credit_rules_differ', original.configuration.ruleset))
  if (version.commercialProfile === null) return refuse('incomplete_issuer_profile')
  const profile = FinanceNativeIssuerCommercialProfileSchema.parse(version.commercialProfile)
  const completeProfile = ['legalForm', 'issuerEstablishedCountryCode', 'territory', 'regime', 'vatStatus',
    'vatStatusValidFrom', 'vatStatusValidThrough', 'issuerContact', 'czechRegisterEntry',
    'accountingResponsibilityReference', 'ukTaxPointBasis'] as const
  if (completeProfile.some(key => !Object.hasOwn(profile, key))) return refuse('incomplete_issuer_profile')
  const address = configuration.business.postalAddress
  const czRegister = profile.statutoryDisclosures?.registerEntry ?? profile.czechRegisterEntry
  if (!configuration.business.legalName || !address?.lines?.length || !address.locality || !address.postalCode
    || address.countryCode !== configuration.issuingCountryCode || !profile.issuerContact
    || configuration.issuingCountryCode === 'CZ' && (!czRegister
      || !profile.accountingResponsibilityReference)
    || !sameCreditFact(configuration.business.registrations, original.configuration.business.registrations)
    || !sameCreditFact(configuration.business.taxRegistrations, original.configuration.business.taxRegistrations))
    return refuse('rules_refused')
  const stableProfile = ['legalForm', 'issuerEstablishedCountryCode', 'territory', 'regime', 'vatStatus'] as const
  if (stableProfile.some(key => !sameCreditFact(profile[key], original.input.facts[key]))
    || !profile.vatStatusValidFrom || profile.vatStatusValidFrom > command.issueDate
    || profile.vatStatusValidThrough !== null && profile.vatStatusValidThrough! < command.issueDate)
    return refuse('rules_refused')
  // Apply the issuer's current cohort (e.g. upgraded to large/ETI or VAT group) at the credit note's issue date.
  if (original.evidence.rules.kind === 'invoice'
    && original.evidence.rules.result.evidence.rulesVersion === FINANCE_NATIVE_RULES_V2_VERSION) {
    const spec = getFinanceInvoicingJurisdiction(original.evidence.rules.result.evidence.country)
    const origFacts = original.input.facts
    const isDomestic = origFacts.debtorEstablishedCountryCode === original.evidence.rules.result.evidence.country
      && origFacts.placeOfSupplyCountryCode === original.evidence.rules.result.evidence.country
    if (spec && !isStandalonePdfIssuePermitted(spec, {
      isDomestic,
      isVatRegistered: profile.vatStatus === 'registered' || profile.vatStatus === 'identified_person',
      isVatGroup: profile.regime === 'vat_group' || origFacts.regime === 'vat_group',
      issueDate: command.issueDate,
      enterpriseSizeTier: profile.enterpriseSizeTier ?? origFacts.enterpriseSizeTier,
    })) {
      return refuseFinanceNativeRules(financeNativeRulesRefusal('e_invoicing_required', original.configuration.ruleset))
    }
  }
  const series = await context.tx.financeNativeSeries.findFirst({ where: { ledgerId: context.ledgerId,
    id: command.seriesId, issuerId: command.issuer.issuerId, kind: 'credit' } })
  if (!series || !sameCreditFact(series.numberingPolicy, FINANCE_NATIVE_NUMBERING_POLICY))
    return refuse('unsupported_numbering')
  const history = await loadFinanceNativeCreditHistory(context.tx, original)
  if (history.history.length >= FINANCE_NATIVE_CREDIT_HISTORY_LIMIT) return refuse('rules_refused')
  if (history.expectedCorrectionSequence !== command.expectedCorrectionSequence) return refuse('stale_correction')
  const documentId = randomUUID()
  const evidence = await prepareFinanceNativeCorrectionEvidence(context, documentId, { contractVersion: 1,
    context: financeNativeRuleContext(context), original: original.input,
    originalDocument: { id: original.document.id, revision: 1, number: original.document.number,
      issueDate: original.document.issueDate.toISOString().slice(0, 10) },
    ...command.correction, reason: command.reason, issueDate: command.issueDate,
    priorCredits: history.priorCredits, lines: command.lines,
    numbering: { seriesId: command.seriesId, issuerId: command.issuer.issuerId, policy: series.numberingPolicy } })
  const calculation = creditCalculation(original.input.calculation, evidence)
  assertFinanceNativeCreditHistoricalPrefixes(original.input, history.history,
    { issueDate: command.issueDate, calculation })
  const content = financeNativeCreditContent(original.input.draft, command.issueDate,
    calculation.lines.map(line => line.lineId))
  return { resultId: documentId, original, evidence, calculation, apply: async () => {
    await context.tx.financeNativeDocument.create({ data: { id: documentId, ledgerId: context.ledgerId,
      issuerId: command.issuer.issuerId, issuerVersion: command.issuer.configurationVersion, kind: 'credit',
      seriesId: command.seriesId, originalInvoiceId: original.document.id, reason: command.reason,
      debtorBindingId: original.document.debtorBindingId, economicDebtor: original.debtor as Prisma.InputJsonValue,
      issueDate: new Date(command.issueDate + 'T00:00:00.000Z'), dueDate: original.document.dueDate,
      currency: calculation.currency, netAmount: calculation.netAmount, taxAmount: calculation.taxAmount,
      grossAmount: calculation.grossAmount, content: content as Prisma.InputJsonValue,
      calculation: calculation as Prisma.InputJsonValue, policies: original.policies as Prisma.InputJsonValue,
      evidenceHash: evidence.evidenceHash, operationId: context.operationId } })
    for (const line of calculation.lines) {
      await context.tx.financeNativeDocumentComponent.create({ data: { ledgerId: context.ledgerId,
        documentId, lineId: line.lineId, kind: 'net', componentId: '', amount: line.netAmount } })
      for (const tax of line.taxComponents) await context.tx.financeNativeDocumentComponent.create({ data: {
        ledgerId: context.ledgerId, documentId, lineId: line.lineId, kind: 'tax',
        componentId: tax.componentId, amount: tax.amount } })
    }
    await context.tx.financeNativeAssociation.create({ data: { id: randomUUID(), ledgerId: context.ledgerId,
      documentId, revision: 1, bindingId: original.document.debtorBindingId,
      client: original.debtor as Prisma.InputJsonValue, reason: command.reason, operationId: context.operationId } })
    await persistFinanceNativeDocumentEvidence(context, evidence)
  } }
}
