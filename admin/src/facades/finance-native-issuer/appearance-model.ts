import {
  DEFAULT_FINANCE_INVOICE_APPEARANCE,
  FinanceInvoiceAppearanceSchema,
  FinanceInvoiceLogoSchema,
  FinanceInvoiceLogoPlacementSchema,
  FinanceInvoiceLogoSizeSchema,
  FinanceInvoicePaperSizeSchema,
  FinanceInvoiceTemplateSchema,
  type FinanceInvoiceAppearance,
  type FinanceInvoiceLogo,
} from '@nessie/schemas/finance-invoice-appearance'
import {
  defaultInvoiceLocaleForCountry,
  getFinanceInvoicingJurisdiction,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import type { FinanceEntity } from '../finance-entities/api'
import { z } from 'zod'

const text = z.string().max(2000)

export const IssuerAppearanceFieldsSchema = z.object({
  template: FinanceInvoiceTemplateSchema,
  accentColor: text,
  paperSize: FinanceInvoicePaperSizeSchema,
  documentLocale: text,
  logo: FinanceInvoiceLogoSchema.nullable(),
  logoPlacement: FinanceInvoiceLogoPlacementSchema,
  logoSize: FinanceInvoiceLogoSizeSchema,
  showLineNumbers: z.boolean(),
  showUnitPrice: z.boolean(),
  showDiscountColumn: z.boolean(),
  showTaxBreakdown: z.boolean(),
  showPaymentDetails: z.boolean(),
  defaultDueDays: text,
  defaultTerms: text,
  headerNote: text,
  footerNote: text,
  bankAccountHolder: text,
  bankName: text,
  iban: text,
  bic: text,
  ukSortCode: text,
  ukAccountNumber: text,
  czAccountNumber: text,
  paymentReferencePrefix: text,
  paymentInstructions: text,
  tradingName: text,
  placeOfRegistration: text,
  managingDirectors: text,
  shareCapital: text,
  taxOffice: text,
  latePaymentTerms: text,
  soleShareholderNotice: text,
  smallBusinessExemptionNotice: text,
  website: text,
  phone: text,
  fTaxApproved: z.boolean(),
  inLiquidation: z.boolean(),
}).strict()

export type IssuerAppearanceFields = z.infer<typeof IssuerAppearanceFieldsSchema>

export const defaultIssuerAppearanceFields = (
  appearance?: FinanceInvoiceAppearance | null,
  registerEntry?: string | null,
): IssuerAppearanceFields => {
  const a = appearance ?? DEFAULT_FINANCE_INVOICE_APPEARANCE
  const p = a.paymentDetails
  const d = a.statutoryDisclosures
  return {
    template: a.template,
    accentColor: a.accentColor,
    paperSize: a.paperSize,
    documentLocale: a.documentLocale ?? '',
    logo: a.logo ? structuredClone(a.logo) : null,
    logoPlacement: a.logoPlacement,
    logoSize: a.logoSize,
    showLineNumbers: a.showLineNumbers,
    showUnitPrice: a.showUnitPrice,
    showDiscountColumn: a.showDiscountColumn,
    showTaxBreakdown: a.showTaxBreakdown,
    showPaymentDetails: a.showPaymentDetails,
    defaultDueDays: a.defaultDueDays === null ? '' : String(a.defaultDueDays),
    defaultTerms: a.defaultTerms ?? '',
    headerNote: a.headerNote ?? '',
    footerNote: a.footerNote ?? '',
    bankAccountHolder: p?.accountHolder ?? '',
    bankName: p?.bankName ?? '',
    iban: p?.iban ?? '',
    bic: p?.bic ?? '',
    ukSortCode: p?.ukSortCode ?? '',
    ukAccountNumber: p?.ukAccountNumber ?? '',
    czAccountNumber: p?.czAccountNumber ?? '',
    paymentReferencePrefix: p?.paymentReferencePrefix ?? '',
    paymentInstructions: p?.paymentInstructions ?? '',
    tradingName: d?.tradingName ?? '',
    placeOfRegistration: d?.placeOfRegistration ?? '',
    managingDirectors: d?.managingDirectors ?? '',
    shareCapital: d?.shareCapital ?? '',
    taxOffice: d?.taxOffice ?? '',
    latePaymentTerms: d?.latePaymentTerms ?? '',
    soleShareholderNotice: d?.soleShareholderNotice ?? '',
    smallBusinessExemptionNotice: d?.smallBusinessExemptionNotice ?? '',
    website: d?.website ?? '',
    phone: d?.phone ?? '',
    fTaxApproved: Boolean(d?.fTaxApproved),
    inLiquidation: Boolean(d?.inLiquidation),
    ...(registerEntry ? {} : {}),
  }
}

const opt = (value: string) => {
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

export function isAppearanceUntouched(fields: IssuerAppearanceFields, registerEntry: string): boolean {
  const defaults = defaultIssuerAppearanceFields(null)
  return registerEntry.trim() === ''
    && (Object.keys(defaults) as Array<keyof IssuerAppearanceFields>).every(
      key => JSON.stringify(fields[key]) === JSON.stringify(defaults[key]),
    )
}

export function buildStatutoryDisclosures(
  fields: IssuerAppearanceFields,
  registerEntry: string,
): FinanceInvoiceAppearance['statutoryDisclosures'] {
  const raw = {
    ...(opt(fields.tradingName) ? { tradingName: opt(fields.tradingName) } : {}),
    ...(opt(registerEntry) ? { registerEntry: opt(registerEntry) } : {}),
    ...(opt(fields.placeOfRegistration) ? { placeOfRegistration: opt(fields.placeOfRegistration) } : {}),
    ...(opt(fields.managingDirectors) ? { managingDirectors: opt(fields.managingDirectors) } : {}),
    ...(opt(fields.shareCapital) ? { shareCapital: opt(fields.shareCapital) } : {}),
    ...(opt(fields.taxOffice) ? { taxOffice: opt(fields.taxOffice) } : {}),
    ...(opt(fields.latePaymentTerms) ? { latePaymentTerms: opt(fields.latePaymentTerms) } : {}),
    ...(fields.fTaxApproved ? { fTaxApproved: true } : {}),
    ...(opt(fields.soleShareholderNotice) ? { soleShareholderNotice: opt(fields.soleShareholderNotice) } : {}),
    ...(opt(fields.smallBusinessExemptionNotice)
      ? { smallBusinessExemptionNotice: opt(fields.smallBusinessExemptionNotice) }
      : {}),
    ...(fields.inLiquidation ? { inLiquidation: true } : {}),
    ...(opt(fields.website) ? { website: opt(fields.website) } : {}),
    ...(opt(fields.phone) ? { phone: opt(fields.phone) } : {}),
  }
  return Object.keys(raw).length > 0 ? raw : null
}

export function buildInvoiceAppearance(
  fields: IssuerAppearanceFields,
  registerEntry: string,
  hasExistingAppearance: boolean,
): FinanceInvoiceAppearance | undefined {
  if (!hasExistingAppearance && isAppearanceUntouched(fields, registerEntry)) {
    return undefined
  }
  const paymentRaw = {
    ...(opt(fields.bankAccountHolder) ? { accountHolder: opt(fields.bankAccountHolder) } : {}),
    ...(opt(fields.bankName) ? { bankName: opt(fields.bankName) } : {}),
    ...(opt(fields.iban) ? { iban: opt(fields.iban) } : {}),
    ...(opt(fields.bic) ? { bic: opt(fields.bic) } : {}),
    ...(opt(fields.ukSortCode) ? { ukSortCode: opt(fields.ukSortCode) } : {}),
    ...(opt(fields.ukAccountNumber) ? { ukAccountNumber: opt(fields.ukAccountNumber) } : {}),
    ...(opt(fields.czAccountNumber) ? { czAccountNumber: opt(fields.czAccountNumber) } : {}),
    ...(opt(fields.paymentReferencePrefix) ? { paymentReferencePrefix: opt(fields.paymentReferencePrefix) } : {}),
    ...(opt(fields.paymentInstructions) ? { paymentInstructions: opt(fields.paymentInstructions) } : {}),
  }
  const dueText = fields.defaultDueDays.trim()
  let defaultDueDays: number | null = null
  if (dueText !== '') {
    if (!/^\d{1,3}$/.test(dueText)) {
      throw new z.ZodError([{ code: 'custom', path: ['defaultDueDays'], message: 'Invalid due days' }])
    }
    defaultDueDays = Number(dueText)
  }
  const disclosures = buildStatutoryDisclosures(fields, registerEntry)
  return FinanceInvoiceAppearanceSchema.parse({
    schemaVersion: 1,
    template: fields.template,
    accentColor: fields.accentColor.trim() || '#152235',
    paperSize: fields.paperSize,
    documentLocale: fields.documentLocale || null,
    logo: fields.logo as FinanceInvoiceLogo | null,
    logoPlacement: fields.logoPlacement,
    logoSize: fields.logoSize,
    showLineNumbers: fields.showLineNumbers,
    showUnitPrice: fields.showUnitPrice,
    showDiscountColumn: fields.showDiscountColumn,
    showTaxBreakdown: fields.showTaxBreakdown,
    showPaymentDetails: fields.showPaymentDetails,
    defaultDueDays,
    defaultTerms: opt(fields.defaultTerms) ?? null,
    headerNote: opt(fields.headerNote) ?? null,
    footerNote: opt(fields.footerNote) ?? null,
    paymentDetails: Object.keys(paymentRaw).length > 0 ? paymentRaw : null,
    statutoryDisclosures: disclosures,
  })
}

export function inferLegalFormFromEntity(entity: FinanceEntity): string {
  const form = (entity.legalForm ?? '').toLowerCase()
  if (entity.countryCode === 'GB') {
    if (entity.entityKind === 'sole_trader') return 'uk_sole_trader'
    if (entity.entityKind === 'partnership') return 'uk_llp'
    if (/\bplc\b/.test(form)) return 'uk_plc'
    return 'uk_private_limited'
  }
  if (entity.countryCode === 'CZ') {
    if (entity.entityKind === 'sole_trader') return 'cz_osvc'
    if (/\ba\.s\.\b/.test(form)) return 'cz_as'
    return 'cz_sro'
  }
  if (entity.entityKind === 'sole_trader') return 'eu_sole_trader'
  if (entity.entityKind === 'partnership') return 'eu_partnership'
  if (entity.entityKind === 'branch') return 'eu_branch'
  if (/\b(plc|ag|s\.a\.|sa|n\.v\.|nv|s\.p\.a\.|a\.s\.)\b/.test(form)) return 'eu_public_limited'
  return 'eu_private_limited'
}

export function inferTerritoryForCountry(countryCode: string): string {
  if (countryCode === 'GB') return 'great_britain'
  if (countryCode === 'CZ') return 'czech_republic'
  return 'eu_mainland'
}

export function entityPrefillPatch(entity: FinanceEntity) {
  const spec = getFinanceInvoicingJurisdiction(entity.countryCode)
  const registrations: Array<{ scheme: string; value: string }> = []
  if (entity.companyRegistrationNumber) {
    registrations.push({
      scheme: spec?.companyRegister.registrationScheme ?? 'company_number',
      value: entity.companyRegistrationNumber,
    })
  }
  const taxRegistrations: Array<{ scheme: string; value: string }> = []
  if (entity.vatNumber) {
    taxRegistrations.push({
      scheme: spec?.vat.vatScheme ?? 'vat',
      value: entity.vatNumber,
    })
  }
  if (entity.taxId) {
    taxRegistrations.push({
      scheme: spec?.vat.domesticTaxIdScheme ?? 'tax_id',
      value: entity.taxId,
    })
  }
  return {
    legalName: entity.name,
    country: entity.countryCode,
    establishedCountry: entity.countryCode,
    addressCountry: entity.countryCode,
    currency: entity.currency,
    rules: `v2:${entity.countryCode}`,
    territory: inferTerritoryForCountry(entity.countryCode),
    regime: 'ordinary',
    legalForm: inferLegalFormFromEntity(entity),
    vatStatus: entity.vatRegistered || Boolean(entity.vatNumber) ? 'registered' : 'non_registered',
    registrations,
    taxRegistrations,
    documentLocale: defaultInvoiceLocaleForCountry(entity.countryCode),
    bankAccountHolder: entity.name,
  }
}
