import { z } from 'zod'

/** Active native invoice/credit renderer version (shared by API finalization and Admin preparation guards). */
export const FINANCE_NATIVE_RENDER_VERSION = 'finance-native-document-v3' as const

/** Supported EU27 + UK invoice rendering locales (official national languages + English). */
export const FINANCE_INVOICE_LOCALES = [
  'en-GB', 'cs-CZ', 'de-DE', 'de-AT', 'fr-FR', 'fr-BE', 'fr-LU',
  'nl-NL', 'nl-BE', 'es-ES', 'it-IT', 'pt-PT', 'pl-PL', 'sk-SK',
  'hu-HU', 'ro-RO', 'bg-BG', 'el-GR', 'hr-HR', 'sl-SI', 'da-DK',
  'sv-SE', 'fi-FI', 'et-EE', 'lv-LV', 'lt-LT', 'mt-MT',
  'en-IE', 'en-MT', 'en-CY', 'el-CY',
] as const

export type FinanceInvoiceLocale = (typeof FINANCE_INVOICE_LOCALES)[number]
export const FinanceInvoiceLocaleSchema = z.enum(FINANCE_INVOICE_LOCALES)

export const FinanceInvoiceTemplateSchema = z.enum(['classic', 'modern', 'minimal', 'executive'])
export type FinanceInvoiceTemplate = z.infer<typeof FinanceInvoiceTemplateSchema>

export const FinanceInvoiceLogoPlacementSchema = z.enum(['left', 'center', 'right'])
export type FinanceInvoiceLogoPlacement = z.infer<typeof FinanceInvoiceLogoPlacementSchema>

export const FinanceInvoiceLogoSizeSchema = z.enum(['small', 'medium', 'large'])
export type FinanceInvoiceLogoSize = z.infer<typeof FinanceInvoiceLogoSizeSchema>

export const FinanceInvoicePaperSizeSchema = z.enum(['A4', 'Letter'])
export type FinanceInvoicePaperSize = z.infer<typeof FinanceInvoicePaperSizeSchema>

export const FINANCE_INVOICE_LOGO_MAX_BYTES = 2 * 1024 * 1024
export const FINANCE_INVOICE_LOGO_MIN_PX = 16
export const FINANCE_INVOICE_LOGO_MAX_PX = 4096

/**
 * Validated raster logo reference (PNG or JPEG only — SVG is excluded to prevent script/XXE risks).
 * The pinned sha256 binds historical rendered invoices to the exact logo bytes active at issue time.
 */
export const FinanceInvoiceLogoSchema = z.object({
  attachmentId: z.string().uuid(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  mimeType: z.enum(['image/png', 'image/jpeg']),
  width: z.number().int().min(FINANCE_INVOICE_LOGO_MIN_PX).max(FINANCE_INVOICE_LOGO_MAX_PX),
  height: z.number().int().min(FINANCE_INVOICE_LOGO_MIN_PX).max(FINANCE_INVOICE_LOGO_MAX_PX),
  byteLength: z.number().int().min(1).max(FINANCE_INVOICE_LOGO_MAX_BYTES),
}).strict()
export type FinanceInvoiceLogo = z.infer<typeof FinanceInvoiceLogoSchema>

const OptionalShortText = z.string().trim().min(1).max(200).nullable().optional()
const OptionalMediumText = z.string().trim().min(1).max(500).nullable().optional()
const OptionalLongText = z.string().trim().min(1).max(2000).nullable().optional()

const IbanValue = z.string().trim().transform(v => v.replace(/\s+/g, '').toUpperCase()).refine(
  v => /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v),
  'Invalid IBAN format',
)
const BicValue = z.string().trim().transform(v => v.replace(/\s+/g, '').toUpperCase()).refine(
  v => /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v),
  'Invalid BIC/SWIFT format',
)
const UkSortCodeValue = z.string().trim().refine(
  v => /^\d{2}-?\d{2}-?\d{2}$/.test(v),
  'UK sort code must be 6 digits (e.g. 04-00-04)',
)
const UkAccountNumberValue = z.string().trim().refine(
  v => /^\d{8}$/.test(v),
  'UK account number must be 8 digits',
)
const CzAccountNumberValue = z.string().trim().refine(
  v => /^(?:\d{1,6}-)?\d{1,10}\/\d{4}$/.test(v),
  'Czech account number must match [prefix-]number/bankCode',
)

/** Per-entity bank & payment instructions printed on issued invoices. */
export const FinanceInvoicePaymentDetailsSchema = z.object({
  accountHolder: OptionalShortText,
  bankName: OptionalShortText,
  iban: IbanValue.nullable().optional(),
  bic: BicValue.nullable().optional(),
  ukSortCode: UkSortCodeValue.nullable().optional(),
  ukAccountNumber: UkAccountNumberValue.nullable().optional(),
  czAccountNumber: CzAccountNumberValue.nullable().optional(),
  paymentReferencePrefix: z.string().trim().min(1).max(40).nullable().optional(),
  paymentInstructions: z.string().trim().min(1).max(1000).nullable().optional(),
}).strict()
export type FinanceInvoicePaymentDetails = z.infer<typeof FinanceInvoicePaymentDetailsSchema>

/**
 * Country-specific commercial and corporate disclosures mandated by national Company Acts
 * and Commercial Codes across EU27 + UK (e.g. UK Companies (Trading Disclosures) Regs 2008,
 * CZ § 435 OZ, DE § 35a GmbHG, FR Art. L441-9 & R123-237 C. com., IT Art. 2250 c.c., AT § 14 UGB, SE F-skatt).
 */
export const FinanceIssuerStatutoryDisclosuresSchema = z.object({
  tradingName: OptionalShortText,
  registerEntry: OptionalMediumText,
  placeOfRegistration: OptionalShortText,
  managingDirectors: OptionalMediumText,
  shareCapital: OptionalShortText,
  taxOffice: OptionalShortText,
  latePaymentTerms: OptionalMediumText,
  fTaxApproved: z.boolean().nullable().optional(),
  soleShareholderNotice: OptionalShortText,
  smallBusinessExemptionNotice: OptionalMediumText,
  inLiquidation: z.boolean().nullable().optional(),
  website: OptionalShortText,
  phone: OptionalShortText,
}).strict()
export type FinanceIssuerStatutoryDisclosures = z.infer<typeof FinanceIssuerStatutoryDisclosuresSchema>

/**
 * Per-entity visual & layout configuration for issued invoices and credit notes.
 * Persisted inside each immutable FinanceNativeIssuerVersion so changes only affect future invoices.
 */
export const FinanceInvoiceAppearanceSchema = z.object({
  schemaVersion: z.literal(1),
  template: FinanceInvoiceTemplateSchema,
  accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Accent color must be a 6-digit hex code'),
  paperSize: FinanceInvoicePaperSizeSchema,
  documentLocale: FinanceInvoiceLocaleSchema.nullable(),
  logo: FinanceInvoiceLogoSchema.nullable(),
  logoPlacement: FinanceInvoiceLogoPlacementSchema,
  logoSize: FinanceInvoiceLogoSizeSchema,
  showLineNumbers: z.boolean(),
  showUnitPrice: z.boolean(),
  showDiscountColumn: z.boolean(),
  showTaxBreakdown: z.boolean(),
  showPaymentDetails: z.boolean(),
  defaultDueDays: z.number().int().min(0).max(365).nullable(),
  defaultTerms: OptionalLongText,
  headerNote: z.string().trim().min(1).max(300).nullable().optional(),
  footerNote: OptionalLongText,
  paymentDetails: FinanceInvoicePaymentDetailsSchema.nullable().optional(),
  statutoryDisclosures: FinanceIssuerStatutoryDisclosuresSchema.nullable().optional(),
}).strict()
export type FinanceInvoiceAppearance = z.infer<typeof FinanceInvoiceAppearanceSchema>

export const DEFAULT_FINANCE_INVOICE_APPEARANCE: FinanceInvoiceAppearance = Object.freeze({
  schemaVersion: 1,
  template: 'classic',
  accentColor: '#152235',
  paperSize: 'A4',
  documentLocale: null,
  logo: null,
  logoPlacement: 'left',
  logoSize: 'medium',
  showLineNumbers: true,
  showUnitPrice: true,
  showDiscountColumn: true,
  showTaxBreakdown: true,
  showPaymentDetails: true,
  defaultDueDays: 14,
  defaultTerms: null,
  headerNote: null,
  footerNote: null,
  paymentDetails: null,
  statutoryDisclosures: null,
})

export function defaultFinanceInvoiceAppearance(
  overrides: Partial<FinanceInvoiceAppearance> = {},
): FinanceInvoiceAppearance {
  return FinanceInvoiceAppearanceSchema.parse({ ...DEFAULT_FINANCE_INVOICE_APPEARANCE, ...overrides })
}
