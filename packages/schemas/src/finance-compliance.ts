import { z } from 'zod'
import { FinanceEntityCountrySchema } from './finance-entities.js'

export const ComplianceObligationCategorySchema = z.enum([
  'vat',
  'vat_ledger',
  'ec_sales',
  'intrastat',
  'einvoice',
  'cit',
  'cit_advance',
  'annual_accounts',
  'confirmation_statement',
  'beneficial_owner',
  'payroll',
  'payroll_annual',
  'saft_export',
  'dac8',
  'other',
])
export type ComplianceObligationCategory = z.infer<typeof ComplianceObligationCategorySchema>

export const ComplianceExportFormatSchema = z.enum([
  'xml',
  'json',
  'csv',
  'txt',
  'sie4',
  'xbrl',
  'pdf',
  'portal',
  'none',
])
export type ComplianceExportFormat = z.infer<typeof ComplianceExportFormatSchema>

export const ComplianceCadenceSchema = z.enum([
  'real_time',
  'event_triggered',
  'monthly',
  'bi_monthly',
  'quarterly',
  'annual',
  'one_off',
  'event_driven',
])
export type ComplianceCadence = z.infer<typeof ComplianceCadenceSchema>

export const ComplianceObligationStatusSchema = z.enum([
  'upcoming',
  'due_soon',
  'overdue',
  'submitted',
  'dismissed',
])
export type ComplianceObligationStatus = z.infer<typeof ComplianceObligationStatusSchema>

export const ComplianceAdjustedBySchema = z.enum(['manual', 'register_sync'])
export type ComplianceAdjustedBy = z.infer<typeof ComplianceAdjustedBySchema>

// Nothing in Nessie writes 'agent' now. It stays because the column is open text and saved deadlines may carry it.
export const ComplianceObligationSourceSchema = z.enum([
  'statutory_seed',
  'national_register',
  'manual',
  'agent',
])
export type ComplianceObligationSource = z.infer<typeof ComplianceObligationSourceSchema>

export const RegisterMonitorModeSchema = z.enum(['auto_api', 'manual_portal'])
export type RegisterMonitorMode = z.infer<typeof RegisterMonitorModeSchema>

export const RegisterMonitorStatusSchema = z.enum(['pending', 'ok', 'changed', 'error'])
export type RegisterMonitorStatus = z.infer<typeof RegisterMonitorStatusSchema>

export const RegisterChangeTypeSchema = z.enum([
  'profile_update',
  'due_date_changed',
  'status_change',
  'officer_change',
  'filing_published',
  'vat_status_change',
  'manual_observation',
])
export type RegisterChangeType = z.infer<typeof RegisterChangeTypeSchema>

const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')

export const ReminderDaysSchema = z.array(z.number().int().min(0).max(365)).max(12)

export const CountryExportObligationSpecSchema = z.object({
  obligationCode: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  category: ComplianceObligationCategorySchema,
  exportFormat: ComplianceExportFormatSchema,
  exportDialect: z.string().min(1).max(160),
  authority: z.string().min(1).max(120),
  cadence: ComplianceCadenceSchema,
  dueRuleSummary: z.string().min(1).max(240),
  defaultReminderDays: ReminderDaysSchema,
}).strict()
export type CountryExportObligationSpec = z.infer<typeof CountryExportObligationSpecSchema>

export const CountryNationalRegisterSpecSchema = z.object({
  registerCode: z.string().min(1).max(80),
  registerName: z.string().min(1).max(160),
  countryCode: FinanceEntityCountrySchema,
  supportsAutoApi: z.boolean(),
  apiKind: z.enum(['public_open_api', 'keyed_api', 'manual_or_agent']),
  portalUrlTemplate: z.string().url(),
  lookupHelp: z.string().min(1).max(240),
  publishedSignals: z.array(z.string().min(1).max(80)).min(1),
}).strict()
export type CountryNationalRegisterSpec = z.infer<typeof CountryNationalRegisterSpecSchema>

export const FinanceComplianceObligationSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  entityId: z.string().uuid(),
  entityName: z.string(),
  countryCode: FinanceEntityCountrySchema,
  currency: z.string(),
  obligationCode: z.string(),
  periodKey: z.string(),
  title: z.string(),
  category: ComplianceObligationCategorySchema,
  exportFormat: ComplianceExportFormatSchema,
  exportDialect: z.string().nullable(),
  authority: z.string(),
  cadence: ComplianceCadenceSchema,
  periodStart: IsoDateSchema.nullable(),
  periodEnd: IsoDateSchema.nullable(),
  statutoryDueDate: IsoDateSchema,
  dueDate: IsoDateSchema,
  daysRemaining: z.number().int(),
  adjustedBy: ComplianceAdjustedBySchema.nullable(),
  adjustmentReason: z.string().nullable(),
  reminderDaysBefore: ReminderDaysSchema,
  nextReminderAt: z.string().datetime().nullable(),
  lastRemindedAt: z.string().datetime().nullable(),
  status: ComplianceObligationStatusSchema,
  submittedAt: z.string().datetime().nullable(),
  submissionReference: z.string().nullable(),
  notes: z.string().nullable(),
  source: ComplianceObligationSourceSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()
export type FinanceComplianceObligation = z.infer<typeof FinanceComplianceObligationSchema>

export const CreateComplianceObligationInputSchema = z.object({
  entityId: z.string().uuid(),
  obligationCode: z.string().trim().min(1).max(80).optional(),
  periodKey: z.string().trim().min(1).max(40).default('custom'),
  title: z.string().trim().min(1).max(160),
  category: ComplianceObligationCategorySchema.default('other'),
  exportFormat: ComplianceExportFormatSchema.default('portal'),
  exportDialect: z.string().trim().max(160).nullable().optional(),
  authority: z.string().trim().min(1).max(120),
  cadence: ComplianceCadenceSchema.default('one_off'),
  periodStart: IsoDateSchema.nullable().optional(),
  periodEnd: IsoDateSchema.nullable().optional(),
  statutoryDueDate: IsoDateSchema.optional(),
  dueDate: IsoDateSchema,
  reminderDaysBefore: ReminderDaysSchema.default([30, 14, 7, 3, 1]),
  notes: z.string().trim().max(1000).nullable().optional(),
  source: ComplianceObligationSourceSchema.default('manual'),
}).strict()
export type CreateComplianceObligationInput = z.infer<typeof CreateComplianceObligationInputSchema>

export const GbVatScheduleSchema = z.enum(['jan', 'feb', 'mar', 'monthly', 'manual'])
export type GbVatSchedule = z.infer<typeof GbVatScheduleSchema>

export const UpdateComplianceObligationInputSchema = z.object({
  gbVatPaymentPending: z.boolean().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  dueDate: IsoDateSchema.optional(),
  adjustedBy: ComplianceAdjustedBySchema.optional(),
  adjustmentReason: z.string().trim().max(400).nullable().optional(),
  reminderDaysBefore: ReminderDaysSchema.optional(),
  status: ComplianceObligationStatusSchema.optional(),
  submissionReference: z.string().trim().max(160).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
}).strict()
export type UpdateComplianceObligationInput = z.infer<typeof UpdateComplianceObligationInputSchema>

export const RegisterSnapshotSchema = z.object({
  legalName: z.string().trim().max(240).nullable().optional(),
  companyStatus: z.string().trim().max(80).nullable().optional(),
  registeredAddress: z.string().trim().max(400).nullable().optional(),
  vatNumber: z.string().trim().max(80).nullable().optional(),
  vatStatus: z.string().trim().max(80).nullable().optional(),
  accountsNextDue: IsoDateSchema.nullable().optional(),
  confirmationNextDue: IsoDateSchema.nullable().optional(),
  officersSummary: z.string().trim().max(400).nullable().optional(),
  publishedDate: IsoDateSchema.nullable().optional(),
  sourceNote: z.string().trim().max(400).nullable().optional(),
}).strict()
export type RegisterSnapshot = z.infer<typeof RegisterSnapshotSchema>

export const RegisterDiffEntrySchema = z.object({
  field: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
}).strict()
export type RegisterDiffEntry = z.infer<typeof RegisterDiffEntrySchema>

export const FinanceRegisterMonitorSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  entityId: z.string().uuid(),
  entityName: z.string(),
  countryCode: FinanceEntityCountrySchema,
  registerCode: z.string(),
  registerName: z.string(),
  externalCompanyId: z.string(),
  monitorMode: RegisterMonitorModeSchema,
  portalUrl: z.string(),
  pollIntervalHours: z.number().int().min(1).max(168),
  lastCheckedAt: z.string().datetime().nullable(),
  lastChangedAt: z.string().datetime().nullable(),
  lastStatus: RegisterMonitorStatusSchema,
  lastError: z.string().nullable(),
  lastSnapshot: RegisterSnapshotSchema.nullable(),
  observedSnapshot: RegisterSnapshotSchema.nullable().optional(),
  configVersion: z.number().int().min(1).optional(),
  nextCheckAt: z.string().datetime().nullable().optional(),
  enabled: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()
export type FinanceRegisterMonitor = z.infer<typeof FinanceRegisterMonitorSchema>

export const CreateRegisterMonitorInputSchema = z.object({
  entityId: z.string().uuid(),
  registerCode: z.string().trim().min(1).max(80).optional(),
  externalCompanyId: z.string().trim().min(1).max(80),
  monitorMode: RegisterMonitorModeSchema.optional(),
  pollIntervalHours: z.number().int().min(1).max(168).default(6),
  enabled: z.boolean().default(true),
}).strict()
export type CreateRegisterMonitorInput = z.infer<typeof CreateRegisterMonitorInputSchema>

export const CheckRegisterMonitorInputSchema = z.object({
  manualSnapshot: RegisterSnapshotSchema.optional(),
  recordedBy: z.literal('manual').optional(),
  applyChanges: z.boolean().default(true),
}).strict()
export type CheckRegisterMonitorInput = z.infer<typeof CheckRegisterMonitorInputSchema>

export const FinanceRegisterChangeEventSchema = z.object({
  id: z.string().uuid(),
  monitorId: z.string().uuid(),
  entityId: z.string().uuid(),
  entityName: z.string(),
  countryCode: FinanceEntityCountrySchema,
  registerCode: z.string(),
  detectedAt: z.string().datetime(),
  publishedDate: IsoDateSchema.nullable(),
  changeType: RegisterChangeTypeSchema,
  summary: z.string(),
  diffs: z.array(RegisterDiffEntrySchema),
  appliedToEntity: z.boolean(),
  acknowledgedAt: z.string().datetime().nullable(),
}).strict()
export type FinanceRegisterChangeEvent = z.infer<typeof FinanceRegisterChangeEventSchema>

export const FinanceComplianceDashboardResponseSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  asOfDate: IsoDateSchema,
  summary: z.object({
    overdueCount: z.number().int(),
    dueWithin30DaysCount: z.number().int(),
    upcomingCount: z.number().int(),
    submittedCount: z.number().int(),
    activeMonitorsCount: z.number().int(),
    unacknowledgedChangesCount: z.number().int(),
  }).strict(),
  obligations: z.array(FinanceComplianceObligationSchema),
  monitors: z.array(FinanceRegisterMonitorSchema),
  recentChanges: z.array(FinanceRegisterChangeEventSchema),
}).strict()
export type FinanceComplianceDashboardResponse = z.infer<typeof FinanceComplianceDashboardResponseSchema>

export const CountryCatalogueEntrySchema = z.object({
  countryCode: FinanceEntityCountrySchema,
  countryName: z.string(),
  currency: z.string(),
  taxAuthority: z.string(),
  exports: z.array(CountryExportObligationSpecSchema),
  registers: z.array(CountryNationalRegisterSpecSchema),
}).strict()
export type CountryCatalogueEntry = z.infer<typeof CountryCatalogueEntrySchema>
