import { isDeepStrictEqual } from 'node:util'
import {
  FINANCE_NATIVE_MONEY_POLICY_VERSION,
  FINANCE_NATIVE_EU_UK_ISSUER_RULESETS,
  FinanceNativeIssueRuleResultSchema,
  type FinanceNativeIssueRuleInput,
  type FinanceNativeIssueRuleResult,
  type FinanceNativeRuleFailure,
} from '@nessie/schemas/finance-native-rules'
import {
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM,
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH,
  FINANCE_NATIVE_RULES_V2_VERSION,
  FINANCE_NATIVE_RULE_V2_SOURCE_DATE,
  activeReducedVatRatesForJurisdiction,
  buildMandatoryStatutoryStatements,
  isEuMemberCountry,
  type FinanceInvoicingJurisdictionSpec,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import { financeCurrencyCatalogueFor } from '@nessie/schemas/finance-money'
import { calculateFinanceInvoice } from '../finance-money/invoice.js'
import { decimalUnits, getFinanceCurrencyPrecision, minorAmount } from '../finance-money/exact.js'
import { commitment, refused, same, type Fail } from './common.js'
import {
  classifyUkDeliveryDestination,
  computeStatutoryRetentionFloor,
  convertExactLocalAmount,
  isStandalonePdfIssuePermitted,
  validateLocalTaxFxProvenance,
  verifyCountryVatId,
  verifyDomesticTaxId,
  verifyGermanKleinunternehmerId,
} from './eu-uk-helpers.js'
import { validateV2Particulars } from './eu-uk-particulars.js'

type VerifiedSupplyContext =
  | 'domestic_standard'
  | 'domestic_reduced'
  | 'domestic_zero'
  | 'intra_eu_goods'
  | 'export_goods'
  | 'reverse_charge'
  | 'out_of_scope'
  | 'non_registered'

export function evaluateFinanceNativeEuUkV2IssueRules(
  value: FinanceNativeIssueRuleInput,
  spec: FinanceInvoicingJurisdictionSpec,
): FinanceNativeIssueRuleResult {
  const { issuer, facts, draft, calculation } = value
  const country = spec.countryCode
  const failures: FinanceNativeRuleFailure[] = []
  const fail: Fail = (path, code) => { failures.push({ path, code }) }

  const ruleset = FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(rule => rule.issuingCountryCode === country)
  if (!ruleset) throw new Error(`Missing EU/UK v2 ruleset for ${country}`)
  if (draft.currency && !ruleset.supportedCurrencyCodes.includes(draft.currency.value)) {
    fail(['draft', 'currency'], 'scenario_unsupported')
  }
  if (!same(issuer.ruleset, ruleset.reference)) fail(['issuer', 'ruleset'], 'ruleset_mismatch')
  if (!same(issuer.retentionPolicy, ruleset.retentionPolicy)) fail(['issuer', 'retentionPolicy'], 'retention_policy_mismatch')

  validateV2Particulars(value, spec, fail)

  const treatment = facts.taxTreatment
  if (treatment === 'unknown' || treatment === 'exempt') {
    // Generic exempt lacks line-level statutory exemption basis (Arts. 132-135); refuse explicitly.
    fail(['facts', 'taxTreatment'], 'tax_treatment_unsupported')
  }

  const isDomestic = facts.debtorEstablishedCountryCode === country && facts.placeOfSupplyCountryCode === country
  const isIntraEu = spec.isEuMember && isEuMemberCountry(facts.debtorEstablishedCountryCode)
    && facts.debtorEstablishedCountryCode !== country
  const isNiToEuGoods = country === 'GB' && facts.territory === 'northern_ireland'
    && facts.supplyKind === 'goods' && isEuMemberCountry(facts.debtorEstablishedCountryCode)
  // Resolve physical destination BEFORE checking VAT eligibility so Northern Ireland deliveries
  // without an XI VAT number are refused under intra-EU rules instead of falling through to export.
  const ukDeliveryDest = classifyUkDeliveryDestination(draft.serviceLocation)
  const isEuToNiGoods = spec.isEuMember && facts.supplyKind === 'goods' && ukDeliveryDest === 'northern_ireland'
  const goodsDestinationCountry = draft.serviceLocation?.address.countryCode.value ?? null
  const chargesVat = treatment === 'domestic_standard' || treatment === 'reduced'

  // Mandatory 2026+ national e-invoicing / fiscal clearance gate (L1).
  if (draft.issueDate && !isStandalonePdfIssuePermitted(spec, {
    isDomestic,
    isVatRegistered: facts.vatStatus === 'registered' || facts.vatStatus === 'identified_person',
    isVatGroup: facts.regime === 'vat_group',
    issueDate: draft.issueDate.value,
    enterpriseSizeTier: facts.enterpriseSizeTier,
  })) {
    fail(['facts', 'taxTreatment'], 'e_invoicing_clearance_required')
  }

  let supplyContext: VerifiedSupplyContext = 'domestic_standard'
  if (treatment === 'domestic_standard') {
    supplyContext = 'domestic_standard'
    if (!isDomestic) fail(['facts', 'debtorEstablishedCountryCode'], 'domestic_facts_required')
  } else if (treatment === 'reduced') {
    supplyContext = 'domestic_reduced'
    if (!isDomestic) fail(['facts', 'debtorEstablishedCountryCode'], 'domestic_facts_required')
  } else if (treatment === 'non_registered_domestic') {
    supplyContext = 'non_registered'
    if (!isDomestic) fail(['facts', 'debtorEstablishedCountryCode'], 'domestic_facts_required')
  } else if (treatment === 'reverse_charge') {
    supplyContext = 'reverse_charge'
    // Strictly limited to intra-EU B2B services (Art. 44 / Art. 196) where place of supply is the buyer's EU state.
    if (!isIntraEu || facts.supplyKind !== 'services' || facts.placeOfSupplyCountryCode !== facts.debtorEstablishedCountryCode) {
      fail(['facts', 'placeOfSupplyCountryCode'], 'scenario_unsupported')
    }
    if (facts.recipientTaxIdentifier.status !== 'allocated') {
      fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
    } else if (!verifyCountryVatId(facts.debtorEstablishedCountryCode, facts.recipientTaxIdentifier.value)) {
      fail(['facts', 'recipientTaxIdentifier'], 'registration_invalid')
    }
  } else if (treatment === 'out_of_scope') {
    supplyContext = 'out_of_scope'
    // Cross-border B2B services outside EU↔EU reverse charge (e.g. UK↔EU, UK↔non-EU, EU↔non-EU).
    if (isDomestic || isIntraEu || facts.supplyKind !== 'services'
      || facts.placeOfSupplyCountryCode !== facts.debtorEstablishedCountryCode) {
      fail(['facts', 'placeOfSupplyCountryCode'], 'scenario_unsupported')
    }
  } else if (treatment === 'zero') {
    if ((isIntraEu || isNiToEuGoods || isEuToNiGoods) && facts.supplyKind === 'goods') {
      supplyContext = 'intra_eu_goods'
      // Art. 138 / Windsor Framework requires recorded cross-border dispatch/delivery destination
      // outside issuer territory.
      const destMatchesIntraEu = goodsDestinationCountry !== null
        && goodsDestinationCountry !== country
        && goodsDestinationCountry === facts.debtorEstablishedCountryCode
        && (isEuToNiGoods ? goodsDestinationCountry === 'GB' : isEuMemberCountry(goodsDestinationCountry))
      if (!destMatchesIntraEu) {
        fail(['draft', 'serviceLocation'], 'scenario_unsupported')
      }
      if (facts.recipientTaxIdentifier.status !== 'allocated') {
        fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
      } else if (!verifyCountryVatId(facts.debtorEstablishedCountryCode, facts.recipientTaxIdentifier.value, {
        requireXiPrefix: isEuToNiGoods,
      })) {
        fail(['facts', 'recipientTaxIdentifier'], 'registration_invalid')
      }
    } else if (!isDomestic && facts.supplyKind === 'goods' && !isIntraEu && !isNiToEuGoods && !isEuToNiGoods) {
      supplyContext = 'export_goods'
      // For EU -> GB deliveries, a valid UK postcode must resolve Great Britain (export) vs
      // Northern Ireland (BT postcode / Windsor Framework intra-EU); blank or malformed postcodes fail closed.
      const gbDestinationUnresolved = spec.isEuMember && goodsDestinationCountry === 'GB'
        && ukDeliveryDest !== 'great_britain'
      const destMatchesExport = goodsDestinationCountry !== null
        && goodsDestinationCountry !== country
        && goodsDestinationCountry === facts.debtorEstablishedCountryCode
        && (!spec.isEuMember || !isEuMemberCountry(goodsDestinationCountry))
        && !gbDestinationUnresolved
      if (!destMatchesExport) {
        fail(['draft', 'serviceLocation'], 'scenario_unsupported')
      }
      if (facts.placeOfSupplyCountryCode !== facts.debtorEstablishedCountryCode
        && facts.placeOfSupplyCountryCode !== country) {
        fail(['facts', 'placeOfSupplyCountryCode'], 'scenario_unsupported')
      }
    } else if (isDomestic && spec.vat.zeroRatePermitted) {
      supplyContext = 'domestic_zero'
    } else {
      fail(['facts', 'taxTreatment'], 'tax_treatment_unsupported')
    }
  }

  const requiresVatReg = chargesVat || treatment === 'reverse_charge' || treatment === 'zero'
  if (treatment === 'non_registered_domestic') {
    if (facts.vatStatus !== 'non_registered') fail(['facts', 'vatStatus'], 'vat_status_unsupported')
  } else if (requiresVatReg) {
    const allowsIdentified = country === 'CZ' && treatment === 'reverse_charge' && isIntraEu
    if (facts.vatStatus !== 'registered' && !(allowsIdentified && facts.vatStatus === 'identified_person')) {
      fail(['facts', 'vatStatus'], 'vat_status_unsupported')
    }
  } else if (facts.vatStatus === 'unknown') {
    fail(['facts', 'vatStatus'], 'vat_status_unsupported')
  }

  const euVatRegs = issuer.business.taxRegistrations.filter(item => item.scheme === spec.vat.vatScheme)
  const domesticTaxRegs = spec.vat.domesticTaxIdScheme
    ? issuer.business.taxRegistrations.filter(item => item.scheme === spec.vat.domesticTaxIdScheme)
    : []
  const deKuRegs = country === 'DE'
    ? issuer.business.taxRegistrations.filter(item => item.scheme === 'DE_KU_IDNR')
    : []
  const deDomesticTaxOk = country === 'DE' && isDomestic && (chargesVat || treatment === 'non_registered_domestic')
    && domesticTaxRegs.length === 1 && verifyDomesticTaxId('DE', domesticTaxRegs[0]!.value)
  const deKuIdOk = country === 'DE' && isDomestic && treatment === 'non_registered_domestic'
    && deKuRegs.length === 1 && verifyGermanKleinunternehmerId(deKuRegs[0]!.value)
  // German § 34a Satz 1 Nr. 2 UStDV mandates a Steuernummer, USt-IdNr., or Kleinunternehmer-IdNr. (DE...-EX).
  const requiresDeKleinunternehmerTaxId = country === 'DE' && treatment === 'non_registered_domestic'
  if ((requiresVatReg || requiresDeKleinunternehmerTaxId) && euVatRegs.length !== 1 && !deDomesticTaxOk && !deKuIdOk) {
    fail(['issuer', 'business', 'taxRegistrations'], 'registration_invalid')
  }
  if (deKuRegs.length > 1 || (deKuRegs.length === 1 && !verifyGermanKleinunternehmerId(deKuRegs[0]!.value))) {
    fail(['issuer', 'business', 'taxRegistrations'], 'registration_invalid')
  }
  if (euVatRegs.length > 1 || (euVatRegs.length === 1
    && !verifyCountryVatId(country, euVatRegs[0]!.value, {
      territory: facts.territory,
      requireXiPrefix: isNiToEuGoods,
    }))) {
    fail(['issuer', 'business', 'taxRegistrations'], 'registration_invalid')
  }

  const currency = draft.currency?.value
  if (!currency) {
    fail(['draft', 'currency'], 'calculation_invalid')
    return refused(failures)
  }
  if (calculation.currencyCatalogueVersion !== financeCurrencyCatalogueFor(currency)) {
    fail(['calculation', 'currencyCatalogueVersion'], 'calculation_mismatch')
  }
  if (!['none', 'unconditional_before_tax'].includes(facts.discountTreatment)) {
    fail(['facts', 'discountTreatment'], 'scenario_unsupported')
  }

  const activeReducedRates = activeReducedVatRatesForJurisdiction(spec, facts.supplyDate, facts.supplyKind)
  const allowedRates = treatment === 'domestic_standard'
    ? [spec.vat.standardRatePercent]
    : treatment === 'reduced'
      ? [spec.vat.standardRatePercent, ...activeReducedRates]
      : []
  let hasReducedLine = false
  for (const [index, line] of draft.lines.entries()) {
    if (!line.description.value.trim()) fail(['draft', 'lines', index, 'description'], 'line_particulars_incomplete')
    if (facts.discountTreatment === 'none' && decimalUnits(line.discountPercent.value, 6) !== 0n) {
      fail(['draft', 'lines', index, 'discountPercent'], 'scenario_unsupported')
    }
    const tax = line.tax.value
    if (chargesVat) {
      if (tax.mode !== 'exclusive' || tax.components.length !== 1 || tax.components[0]?.componentId !== 'vat') {
        fail(['draft', 'lines', index, 'tax'], 'tax_shape_mismatch')
      } else {
        const lineUnits = decimalUnits(tax.components[0].ratePercent, 6)
        const matched = allowedRates.some(rate => decimalUnits(rate, 6) === lineUnits)
        if (!matched) fail(['draft', 'lines', index, 'tax'], 'tax_shape_mismatch')
        if (activeReducedRates.some(rate => decimalUnits(rate, 6) === lineUnits)) hasReducedLine = true
      }
    } else {
      const zeroExclusive = tax.mode === 'exclusive' && tax.components.length === 1
        && tax.components[0]?.componentId === 'vat' && decimalUnits(tax.components[0].ratePercent, 6) === 0n
      if (tax.mode !== 'none' && !(treatment === 'zero' && zeroExclusive)) {
        fail(['draft', 'lines', index, 'tax'], 'tax_shape_mismatch')
      }
    }
  }
  if (treatment === 'reduced' && !hasReducedLine) fail(['facts', 'taxTreatment'], 'tax_shape_mismatch')

  let localVat: { currency: 'GBP' | 'EUR' | 'CZK' | 'DKK' | 'HUF' | 'PLN' | 'RON' | 'SEK'; netAmount: string; taxAmount: string } | null = null
  const localCurrency = spec.currency as 'GBP' | 'EUR' | 'CZK' | 'DKK' | 'HUF' | 'PLN' | 'RON' | 'SEK'
  try {
    const expected = calculateFinanceInvoice({
      policyVersion: FINANCE_NATIVE_MONEY_POLICY_VERSION,
      currency,
      lines: draft.lines.map(line => ({
        lineId: line.lineId, quantity: line.quantity.value, unitPrice: line.unitPrice.value,
        discountPercent: line.discountPercent.value, tax: line.tax.value,
      })),
    })
    if (!isDeepStrictEqual(expected, calculation)) fail(['calculation'], 'calculation_mismatch')
    if (getFinanceCurrencyPrecision(currency) !== calculation.precision) fail(['calculation', 'precision'], 'calculation_mismatch')
    if (minorAmount(currency, expected.grossAmount) === 0n) fail(['calculation', 'grossAmount'], 'calculation_invalid')

    if (chargesVat && currency !== localCurrency) {
      if (!facts.localTaxFx) {
        fail(['facts', 'localTaxFx'], 'local_tax_fx_missing')
      } else if (!draft.issueDate || !validateLocalTaxFxProvenance(
        spec, facts.localTaxFx, currency, localCurrency, facts.taxPointDate ?? facts.supplyDate,
        draft.issueDate.value, facts.ukVatFxMethod,
      )) {
        fail(['facts', 'localTaxFx'], 'vat_fx_policy_unsupported')
      } else {
        localVat = {
          currency: localCurrency,
          netAmount: convertExactLocalAmount(expected.netAmount, currency, localCurrency, facts.localTaxFx),
          taxAmount: convertExactLocalAmount(expected.taxAmount, currency, localCurrency, facts.localTaxFx),
        }
      }
    } else if (chargesVat) {
      if (facts.localTaxFx) fail(['facts', 'localTaxFx'], 'unexpected_tax_fx')
      localVat = { currency: localCurrency, netAmount: expected.netAmount, taxAmount: expected.taxAmount }
    } else if (facts.localTaxFx) {
      fail(['facts', 'localTaxFx'], 'unexpected_tax_fx')
    }

    // Domestic high-value buyer VAT ID requirement (e.g. Austria UStG §11(1)(3)(b) > €10,000 gross).
    if (isDomestic && chargesVat && spec.vat.domesticBuyerVatRequiredAboveGross !== undefined && localVat) {
      const thresholdMinor = minorAmount(localCurrency, `${spec.vat.domesticBuyerVatRequiredAboveGross}.00`)
      const localGrossMinor = minorAmount(localCurrency, localVat.netAmount)
        + minorAmount(localCurrency, localVat.taxAmount)
      if (localGrossMinor > thresholdMinor) {
        if (facts.recipientTaxIdentifier.status !== 'allocated') {
          fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
        } else if (!verifyCountryVatId(country, facts.recipientTaxIdentifier.value)) {
          fail(['facts', 'recipientTaxIdentifier'], 'registration_invalid')
        }
      }
    }
  } catch {
    fail(['calculation'], 'calculation_invalid')
  }

  if (failures.length) return refused(failures)
  if (!draft.issueDate || !draft.dueDate) throw new Error('Validated native dates missing')

  const minimumRetainThrough = computeStatutoryRetentionFloor(spec, {
    legalForm: facts.legalForm,
    vatStatus: facts.vatStatus,
    accountingPeriodEnd: facts.accountingPeriodEnd,
    vatPeriodEnd: facts.vatPeriodEnd,
    issueDate: draft.issueDate.value,
    retentionExtensionThrough: facts.retentionExtensionThrough,
  })

  const fxRateText = facts.localTaxFx
    ? `${facts.localTaxFx.sourceUnits} ${facts.localTaxFx.sourceCurrency} = ${facts.localTaxFx.targetUnits} ${facts.localTaxFx.targetCurrency} (${facts.localTaxFx.sourceReference}, ${facts.localTaxFx.effectiveDate})`
    : undefined
  const mandatoryStatements = buildMandatoryStatutoryStatements({
    countryCode: country,
    taxTreatment: treatment,
    vatStatus: facts.vatStatus,
    legalForm: facts.legalForm,
    supplyContext,
    disclosures: facts.statutoryDisclosures
      ?? (facts.czechRegisterEntry ? { registerEntry: facts.czechRegisterEntry } : null),
    localVatSummary: localVat && currency !== localCurrency ? { ...localVat, fxRateText } : null,
  })

  return FinanceNativeIssueRuleResultSchema.parse({
    status: 'accepted',
    evidence: {
      inputHash: commitment(value),
      inputHashVersion: 'native-rules-input-v1',
      rulesVersion: FINANCE_NATIVE_RULES_V2_VERSION,
      country,
      effectiveFrom: FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM,
      effectiveThrough: FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH,
      ruleset,
      issuerReference: issuer.reference,
      context: value.context,
      supplyDate: facts.supplyDate,
      issueDate: draft.issueDate.value,
      taxPointDate: facts.taxPointDate,
      dueDate: draft.dueDate.value,
      taxTreatment: treatment,
      standardRatePercent: chargesVat ? spec.vat.standardRatePercent : null,
      calculation,
      localVat,
      minimumRetainThrough,
      legalHold: facts.legalHold,
      sourceIds: spec.statutorySources.map(source => source.id),
      sourceAccessDate: FINANCE_NATIVE_RULE_V2_SOURCE_DATE,
      roundingInterpretation: 'bounded_product_policy_not_universal_statutory_method',
      mandatoryStatements,
      eInvoicingStatus: spec.eInvoicing2026.domesticB2bStatus,
      effectAdmission: 'requires_current_service_admission',
      issueReadiness: 'unavailable',
      blockers: ['actual_correction_service_required', 'ledger_authority_retention_admission_required'],
      legalIssueEventRequired: 'customer_availability_or_transmission',
    },
  })
}
