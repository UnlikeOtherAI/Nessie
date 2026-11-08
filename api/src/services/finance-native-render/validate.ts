import { canonicalExecutorJson, FINANCE_CURRENCY_PRECISION,
  type FinanceInvoiceCalculation, type FinanceAcceptedLine } from '@nessie/schemas'
import { calculateFinanceInvoice } from '../finance-money/invoice.js'
import { FinanceNativeRenderLayoutSchema, FINANCE_NATIVE_RENDER_VERSION, FINANCE_NATIVE_RENDER_LIMITS,
  FinanceNativeRenderError, type FinanceNativeRenderLayout } from './contract.js'

const fail = (): never => { throw new FinanceNativeRenderError('inconsistent_snapshot') }
const unique = (values: string[]) => { if (new Set(values).size !== values.length) fail() }

/** Verify accepted sums/components exactly; never derive price, tax, classification or rounding. */
function acceptedSnapshot(value: FinanceInvoiceCalculation) {
  const precision = FINANCE_CURRENCY_PRECISION[value.currency]
  if (value.precision !== precision || !value.lines.length) fail()
  const units = (amount: string): bigint => {
    const pattern = precision ? new RegExp('^(0|[1-9][0-9]{0,17})\\.[0-9]{' + precision + '}$')
      : /^(0|[1-9][0-9]{0,17})$/
    if (amount.trim() !== amount || !pattern.test(amount)) fail()
    return BigInt(amount.replace('.', ''))
  }
  unique(value.lines.map(line => line.lineId))
  let net = 0n
  let tax = 0n
  let gross = 0n
  for (const line of value.lines) {
    unique(line.taxComponents.map(component => component.componentId))
    const lineTax = line.taxComponents.reduce((sum, component) => sum + units(component.amount), 0n)
    if (units(line.netAmount) + lineTax !== units(line.grossAmount)) fail()
    net += units(line.netAmount)
    tax += lineTax
    gross += units(line.grossAmount)
  }
  if (net !== units(value.netAmount) || tax !== units(value.taxAmount) || gross !== units(value.grossAmount)) fail()
  return units
}

function checkCorrection(input: FinanceNativeRenderLayout) {
  const correction = input.correction
  if (!correction) return
  const original = correction.original
  const current = input.issuer.reference
  if (original.issuer.organizationId !== current.organizationId || original.issuer.teamId !== current.teamId
    || original.issuer.issuerId !== current.issuerId) throw new FinanceNativeRenderError('scope_mismatch')
  if (original.documentId === input.document.documentId
    || original.accepted.currency !== input.accepted.currency
    || original.accepted.policyVersion !== input.accepted.policyVersion
    || original.accepted.currencyCatalogueVersion !== input.accepted.currencyCatalogueVersion) fail()
  const units = acceptedSnapshot(original.accepted)
  unique(correction.lines.map(line => line.creditLineId))
  unique(correction.lines.map(line => line.originalLineId))
  if (correction.lines.length !== input.accepted.lines.length) fail()
  const originals = new Map(original.accepted.lines.map(line => [line.lineId, line]))
  const credits = new Map(input.accepted.lines.map(line => [line.lineId, line]))
  for (const link of correction.lines) {
    const from = originals.get(link.originalLineId)
    const to = credits.get(link.creditLineId)
    if (!from || !to) fail()
    checkCredit(from!, to!, units)
  }
}
function checkCredit(from: FinanceAcceptedLine, to: FinanceAcceptedLine, units: (amount: string) => bigint) {
  const originalTax = new Map(from.taxComponents.map(component => [component.componentId, component.amount]))
  if (units(to.netAmount) > units(from.netAmount) || units(to.grossAmount) > units(from.grossAmount)
    || originalTax.size !== to.taxComponents.length) fail()
  for (const tax of to.taxComponents) {
    const amount = originalTax.get(tax.componentId)
    if (amount === undefined || units(tax.amount) > units(amount)) fail()
  }
}

export function readFinanceNativeRenderLayout(raw: FinanceNativeRenderLayout): FinanceNativeRenderLayout {
  if (raw?.renderVersion !== undefined && raw.renderVersion !== FINANCE_NATIVE_RENDER_VERSION) {
    throw new FinanceNativeRenderError('unsupported_version')
  }
  const parsed = FinanceNativeRenderLayoutSchema.safeParse(raw)
  if (!parsed.success) throw new FinanceNativeRenderError('invalid_input')
  // Persisted input is JSON. Omitted optional properties and explicit undefined have one commitment.
  const input: FinanceNativeRenderLayout = JSON.parse(JSON.stringify(parsed.data))
  if (Buffer.byteLength(canonicalExecutorJson(input)) > FINANCE_NATIVE_RENDER_LIMITS.inputBytes) {
    throw new FinanceNativeRenderError('render_limit_exceeded')
  }
  const party = input.content.billTo
  if (party.reference.organizationId !== input.issuer.reference.organizationId
    || party.reference.teamId !== input.issuer.reference.teamId) throw new FinanceNativeRenderError('scope_mismatch')
  if ((input.document.kind === 'credit_note') !== Boolean(input.correction)
    || input.content.currency?.value !== input.accepted.currency
    || !party.commercial.legalName || !party.commercial.address
    || !input.issuer.business.legalName || !input.issuer.business.postalAddress?.lines?.length
    || !input.issuer.business.postalAddress.countryCode || !input.issuer.ruleset
    || (input.content.issueDate && input.content.issueDate.value !== input.document.issueDate)
    || input.content.lines.length !== input.accepted.lines.length) fail()
  acceptedSnapshot(input.accepted)
  if (!input.correction) {
    // Validate the frozen invoice composition with its pinned exact-money contract, never today's tax rules.
    try {
      const calculated = calculateFinanceInvoice({ policyVersion: input.accepted.policyVersion,
        currency: input.accepted.currency, lines: input.content.lines.map(line => ({ lineId: line.lineId,
          quantity: line.quantity.value, unitPrice: line.unitPrice.value,
          discountPercent: line.discountPercent.value, tax: line.tax.value })) })
      if (canonicalExecutorJson(calculated) !== canonicalExecutorJson(input.accepted)) fail()
    } catch { fail() }
  }
  const lines = new Map(input.accepted.lines.map(line => [line.lineId, line]))
  for (const line of input.content.lines) {
    const accepted = lines.get(line.lineId)
    if (!accepted) fail()
    const taxes = line.tax.value.mode === 'none' ? [] : line.tax.value.components
    unique(taxes.map(component => component.componentId))
    if (taxes.length !== accepted!.taxComponents.length
      || taxes.some(tax => !accepted!.taxComponents.some(component => component.componentId === tax.componentId))) {
      fail()
    }
  }
  checkCorrection(input)
  return input
}
