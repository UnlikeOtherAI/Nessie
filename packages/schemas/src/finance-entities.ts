import { z } from 'zod'

/** Supported EU27 + UK ISO 3166-1 alpha-2 finance jurisdiction codes. */
export const EU_UK_COUNTRY_CODES = [
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI',
  'FR', 'GB', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
] as const

export type EuUkCountryCode = (typeof EU_UK_COUNTRY_CODES)[number]

export const EuUkCountryCodeSchema = z.enum(EU_UK_COUNTRY_CODES)

export const FinanceEntityKindSchema = z.enum([
  'company',
  'sole_trader',
  'personal',
  'partnership',
  'branch',
])
export type FinanceEntityKind = z.infer<typeof FinanceEntityKindSchema>

export const FinanceEntitySlugSchema = z.string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9-]{0,79}$/, 'Entity slug must use lowercase letters, digits, and hyphens')

export const FinanceEntityCurrencySchema = z.string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Currency must be an ISO 4217 3-letter code')

export const FinanceEntityCountrySchema = z.string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Country must be an ISO 3166-1 alpha-2 code')

export const FinanceEntitySchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  slug: FinanceEntitySlugSchema,
  bookKey: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(160),
  legalName: z.string().trim().min(1).max(240),
  entityKind: FinanceEntityKindSchema,
  countryCode: FinanceEntityCountrySchema,
  currency: FinanceEntityCurrencySchema,
  legalForm: z.string().trim().max(80).nullable(),
  companyRegistrationNumber: z.string().trim().max(80).nullable(),
  taxId: z.string().trim().max(80).nullable(),
  vatNumber: z.string().trim().max(80).nullable(),
  vatRegistered: z.boolean(),
  fiscalYearStartMonth: z.number().int().min(1).max(12),
  fiscalYearStartDay: z.number().int().min(1).max(31),
  reportingTimezone: z.string().trim().min(1).max(30),
  isDefault: z.boolean(),
  archivedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()

export type FinanceEntity = z.infer<typeof FinanceEntitySchema>

export const FinanceEntityCreateInputSchema = z.object({
  slug: FinanceEntitySlugSchema.optional(),
  name: z.string().trim().min(1).max(160),
  legalName: z.string().trim().min(1).max(240).optional(),
  entityKind: FinanceEntityKindSchema.default('company'),
  countryCode: FinanceEntityCountrySchema,
  currency: FinanceEntityCurrencySchema,
  legalForm: z.string().trim().max(80).nullable().optional(),
  companyRegistrationNumber: z.string().trim().max(80).nullable().optional(),
  taxId: z.string().trim().max(80).nullable().optional(),
  vatNumber: z.string().trim().max(80).nullable().optional(),
  vatRegistered: z.boolean().default(false),
  fiscalYearStartMonth: z.number().int().min(1).max(12).default(1),
  fiscalYearStartDay: z.number().int().min(1).max(31).default(1),
  reportingTimezone: z.string().trim().min(1).max(30).default('UTC'),
  isDefault: z.boolean().optional(),
}).strict()

export type FinanceEntityCreateInput = z.infer<typeof FinanceEntityCreateInputSchema>

export const FinanceEntityUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  legalName: z.string().trim().min(1).max(240).optional(),
  entityKind: FinanceEntityKindSchema.optional(),
  countryCode: FinanceEntityCountrySchema.optional(),
  currency: FinanceEntityCurrencySchema.optional(),
  legalForm: z.string().trim().max(80).nullable().optional(),
  companyRegistrationNumber: z.string().trim().max(80).nullable().optional(),
  taxId: z.string().trim().max(80).nullable().optional(),
  vatNumber: z.string().trim().max(80).nullable().optional(),
  vatRegistered: z.boolean().optional(),
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
  fiscalYearStartDay: z.number().int().min(1).max(31).optional(),
  reportingTimezone: z.string().trim().min(1).max(30).optional(),
  isDefault: z.boolean().optional(),
  archived: z.boolean().optional(),
}).strict()

export type FinanceEntityUpdateInput = z.infer<typeof FinanceEntityUpdateInputSchema>

export const FinanceEntityListResponseSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  entities: z.array(FinanceEntitySchema),
  defaultEntityId: z.string().uuid().nullable(),
}).strict()

export type FinanceEntityListResponse = z.infer<typeof FinanceEntityListResponseSchema>
