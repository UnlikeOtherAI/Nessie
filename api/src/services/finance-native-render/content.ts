import type { FinanceDraftContent } from '@nessie/schemas'
import { amountString, decimalUnits, minorAmount } from '../finance-money/exact.js'
import { FinanceNativeRenderError, type FinanceNativeRenderLayout } from './contract.js'
import { formatInvoiceLocaleDate, INVOICE_LOCALE_WORDS } from './locales.js'

export type FinanceRenderBlock =
  | { kind: 'title' | 'heading' | 'paragraph' | 'note' | 'watermark'; text: string }
  | { kind: 'table'; headers: string[]; widths: number[]; rows: string[][] }

/** Whitespace layout only. Control and direction overrides must not disguise financial facts. */
export function financeRenderText(value: string): string {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    throw new FinanceNativeRenderError('unsupported_glyph')
  }
  const normalized = value.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').normalize('NFC')
  if (/\p{Mark}/u.test(normalized)) throw new FinanceNativeRenderError('unsupported_glyph')
  return normalized
}

export function financeRenderDate(value: string, locale: FinanceNativeRenderLayout['locale']): string {
  return formatInvoiceLocaleDate(value, locale)
}

type Commercial = FinanceDraftContent['billTo']['commercial']
function commercialText(value: Commercial): string {
  const address = value.address
  return [value.legalName?.value, ...(address?.lines.map(line => line.value) ?? []),
    address?.locality?.value, address?.region?.value, address?.postalCode?.value, address?.countryCode.value,
    value.registration?.value, value.taxIdentifier?.value].filter(item => item !== undefined).join('\n')
}

/** A layout tree, not another commercial domain model. Only document allowlisted values enter it. */
export function financeRenderBlocks(
  input: FinanceNativeRenderLayout,
  options: { sampleWatermark?: boolean } = {},
): FinanceRenderBlock[] {
  const w = INVOICE_LOCALE_WORDS[input.locale]
  const appearance = input.appearance ?? null
  const amount = (value: string) => value + ' ' + input.accepted.currency
  const date = (value: string) => financeRenderDate(value, input.locale)
  const blocks: FinanceRenderBlock[] = []
  const text = (kind: 'title' | 'heading' | 'paragraph' | 'note' | 'watermark', value: string) =>
    blocks.push({ kind, text: value })

  if (options.sampleWatermark) text('watermark', w.sampleWatermark)
  text('title', w[input.document.kind])
  if (input.acceptedText.title && input.acceptedText.title !== w[input.document.kind]) {
    text('paragraph', input.acceptedText.title)
  }
  text('paragraph', input.document.number)
  if (appearance?.headerNote) text('note', appearance.headerNote)

  const business = input.issuer.business
  const address = business.postalAddress
  const disclosures = input.issuerCommercial.statutoryDisclosures ?? appearance?.statutoryDisclosures ?? null
  const registerLine = disclosures?.registerEntry ?? input.issuerCommercial.czechRegisterEntry
  const issuerText = [
    business.legalName,
    disclosures?.tradingName && disclosures.tradingName !== business.legalName ? disclosures.tradingName : null,
    ...(address?.lines ?? []),
    address?.locality, address?.region, address?.postalCode, address?.countryCode,
    ...business.registrations.map(item => item.scheme + ': ' + item.value),
    input.issuerCommercial.issuerContact,
    disclosures?.phone,
    disclosures?.website,
    registerLine,
    ...business.taxRegistrations.map(item => item.scheme + ': ' + item.value),
  ].filter(Boolean).join('\n')
  blocks.push({ kind: 'table', widths: [257.5, 257.5], headers: [w.issuer, w.billTo],
    rows: [[issuerText, commercialText(input.content.billTo.commercial)]] })

  const payer = input.content.payer && commercialText(input.content.payer.commercial)
  if (payer) { text('heading', w.payer); text('paragraph', payer) }
  if (input.content.serviceLocation) {
    text('heading', w.location)
    text('paragraph', commercialText(input.content.serviceLocation))
  }
  if (input.content.deliveryContact) {
    const contact = input.content.deliveryContact
    const details = [contact.name?.value, contact.email?.value, contact.phone?.value].filter(Boolean).join('\n')
    if (details) { text('heading', w.contact); text('paragraph', details) }
  }

  text('paragraph', [
    w.issueDate + ': ' + date(input.document.issueDate),
    w.supplyDate + ': ' + date(input.document.supplyDate),
    ...(input.document.taxPointDate ? [w.taxPointDate + ': ' + date(input.document.taxPointDate)] : []),
    ...(input.content.dueDate ? [w.dueDate + ': ' + date(input.content.dueDate.value)] : []),
  ].join('\n'))

  const acceptedLines = new Map(input.accepted.lines.map(line => [line.lineId, line]))
  const showLineNumbers = appearance?.showLineNumbers ?? true
  // Statutory particulars (unit price, non-zero discounts, VAT breakdown) are never hidden by appearance toggles.
  const showZeroDiscounts = appearance?.showDiscountColumn ?? true
  text('heading', w.lines)
  blocks.push({
    kind: 'table',
    widths: [255, 130, 130],
    headers: [w.description, input.correction ? w.creditNet : w.net, input.correction ? w.creditGross : w.gross],
    rows: input.content.lines.map((line, index) => {
      const accepted = acceptedLines.get(line.lineId)!
      const lineParticulars: string[] = []
      if (input.correction) {
        lineParticulars.push(w.originalQuantity + ': ' + line.quantity.value)
      } else {
        lineParticulars.push(w.quantity + ': ' + line.quantity.value + '; ' + w.unit + ': ' + amount(line.unitPrice.value))
        const hasDiscount = decimalUnits(line.discountPercent.value, 6) !== 0n
        const taxPart = showZeroDiscounts || hasDiscount
          ? w.discount + ': ' + line.discountPercent.value + '%; ' + w.basis + ': ' + w[line.tax.value.mode]
          : w.basis + ': ' + w[line.tax.value.mode]
        lineParticulars.push(taxPart)
      }
      const prefix = showLineNumbers ? (index + 1) + ': ' : ''
      const description = [prefix + line.description.value, ...lineParticulars].join('\n')
      return [description, amount(accepted.netAmount), amount(accepted.grossAmount)]
    }),
  })

  const taxRows = input.content.lines.flatMap((line, index) => {
    const accepted = acceptedLines.get(line.lineId)!
    const rates = line.tax.value.mode === 'none' ? [] : line.tax.value.components
    return accepted.taxComponents.map(tax => [String(index + 1),
      rates.find(rate => rate.componentId === tax.componentId)!.ratePercent + '%', amount(tax.amount)])
  })
  if (taxRows.length) {
    text('heading', w.taxes)
    blocks.push({ kind: 'table', widths: [110, 170, 235],
      headers: [w.line, w.rate, input.correction ? w.creditTax : w.tax], rows: taxRows })
    // Statutory VAT rate summary (taxable base + VAT per rate;
    // EU VAT Directive Art. 226(8)-(10) & FR BOI-TVA-DED-40-10-10).
    const rateGroups = new Map<string, { sortKey: bigint; label: string; net: bigint; tax: bigint }>()
    for (const line of input.content.lines) {
      const accepted = acceptedLines.get(line.lineId)!
      const lineNet = minorAmount(input.accepted.currency, accepted.netAmount)
      const rates = line.tax.value.mode === 'none' ? [] : line.tax.value.components
      if (accepted.taxComponents.length === 0) {
        const existing = rateGroups.get('none') ?? { sortKey: -1n, label: w.none, net: 0n, tax: 0n }
        existing.net += lineNet
        rateGroups.set('none', existing)
      } else {
        for (const tax of accepted.taxComponents) {
          const rateStr = rates.find(rate => rate.componentId === tax.componentId)!.ratePercent
          const sortKey = decimalUnits(rateStr, 6)
          const key = sortKey.toString()
          const existing = rateGroups.get(key) ?? { sortKey, label: rateStr + '%', net: 0n, tax: 0n }
          existing.net += lineNet
          existing.tax += minorAmount(input.accepted.currency, tax.amount)
          rateGroups.set(key, existing)
        }
      }
    }
    const summaryRows = [...rateGroups.values()]
      .sort((a, b) => (b.sortKey > a.sortKey ? 1 : b.sortKey < a.sortKey ? -1 : 0))
      .map(group => [
        group.label,
        amount(amountString(input.accepted.currency, group.net)),
        amount(amountString(input.accepted.currency, group.tax)),
      ])
    blocks.push({
      kind: 'table',
      widths: [145, 185, 185],
      headers: [w.rate, input.correction ? w.creditNet : w.net, input.correction ? w.creditTax : w.tax],
      rows: summaryRows,
    })
  }

  text('heading', w.totals)
  const totalRows: string[][] = [
    [input.correction ? w.creditNet : w.net, amount(input.accepted.netAmount)],
    ...(taxRows.length ? [[input.correction ? w.creditTax : w.tax, amount(input.accepted.taxAmount)]] : []),
    [input.correction ? w.creditGross : w.gross, amount(input.accepted.grossAmount)],
  ]
  blocks.push({
    kind: 'table', widths: [345, 170], headers: [w.description, w.gross],
    rows: totalRows,
  })

  if (input.correction) {
    const correction = input.correction
    const original = correction.original
    text('heading', w.original)
    text('paragraph', original.number + '\n' + w.issueDate + ': ' + date(original.issueDate)
      + '\n' + w.originalTotal + ': ' + amount(original.accepted.grossAmount))
    text('paragraph', w.correctionEvent + ': ' + date(correction.eventDate))
    text('heading', w.reason)
    text('paragraph', correction.reason)
    const originals = new Map(original.accepted.lines.map(line => [line.lineId, line]))
    blocks.push({
      kind: 'table', widths: [175, 170, 170], headers: [w.line, w.originalNet, w.creditNet],
      rows: correction.lines.map(link => [
        w.originalLine + ' '
          + (original.accepted.lines.findIndex(line => line.lineId === link.originalLineId) + 1)
          + ' / ' + w.creditLine + ' ' + (input.accepted.lines.findIndex(line => line.lineId === link.creditLineId) + 1),
        amount(originals.get(link.originalLineId)!.netAmount),
        amount(acceptedLines.get(link.creditLineId)!.netAmount),
      ]),
    })
    const rows = correction.lines.flatMap(link => {
      const credited = acceptedLines.get(link.creditLineId)!
      return originals.get(link.originalLineId)!.taxComponents.map((tax, index) => [
        String(original.accepted.lines.findIndex(line => line.lineId === link.originalLineId) + 1),
        w.tax + ' ' + (index + 1), amount(tax.amount),
        amount(credited.taxComponents.find(component => component.componentId === tax.componentId)!.amount),
      ])
    })
    if (rows.length) {
      blocks.push({ kind: 'table', widths: [90, 145, 140, 140],
        headers: [w.line, w.component, w.originalTax, w.creditTax], rows })
    }
  }

  const payment = appearance?.showPaymentDetails !== false ? appearance?.paymentDetails : null
  if (payment) {
    const paymentLines = [
      payment.accountHolder ? `${w.accountHolder}: ${payment.accountHolder}` : null,
      payment.bankName ? `${w.bankName}: ${payment.bankName}` : null,
      payment.iban ? `${w.iban}: ${payment.iban}` : null,
      payment.bic ? `${w.bic}: ${payment.bic}` : null,
      payment.ukSortCode ? `${w.sortCode}: ${payment.ukSortCode}` : null,
      payment.ukAccountNumber ? `${w.accountNumber}: ${payment.ukAccountNumber}` : null,
      payment.czAccountNumber ? `${w.accountNumber}: ${payment.czAccountNumber}` : null,
      payment.paymentReferencePrefix ? `${w.reference}: ${payment.paymentReferencePrefix}${input.document.number}` : null,
      payment.paymentInstructions ?? null,
    ].filter((line): line is string => Boolean(line))
    if (paymentLines.length) {
      text('heading', w.paymentDetails)
      text('paragraph', paymentLines.join('\n'))
    }
  }

  if (input.content.terms) { text('heading', w.terms); text('paragraph', input.content.terms.value) }
  if (input.acceptedText.statements.length) {
    for (const statement of input.acceptedText.statements) text('paragraph', statement)
  }
  if (appearance?.footerNote) text('note', appearance.footerNote)

  return blocks.map(block => block.kind === 'table'
    ? { ...block, headers: block.headers.map(financeRenderText),
      rows: block.rows.map(row => row.map(financeRenderText)) }
    : { ...block, text: financeRenderText(block.text) })
}
