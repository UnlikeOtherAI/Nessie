import { z } from 'zod'

/**
 * Customer services on a Clients channel (docs/standards/clients-services.md,
 * docs/plans/2026-11-03-customer-services.md). A channel manager defines a
 * service; the confined customer run may only propose a typed request for
 * one; a separate `clients.service` run carries it out with the one
 * capability the service names and never sees the conversation.
 *
 * Every shape the writer, the routes, the tools, the service run and the
 * admin share lives here, so no two of them restate a bound.
 */

/** The run purpose of a service run. */
export const CLIENTS_SERVICE_PURPOSE = 'clients.service'

/** The customer run's read of the channel's live services. */
export const CLIENTS_SERVICES_TOOL_ID = 'clients_services'
/** The customer run's one way to propose a request. */
export const CLIENTS_SERVICE_REQUEST_TOOL_ID = 'clients_service_request'
/** The service run's one way to speak. */
export const CLIENTS_SERVICE_RESULT_TOOL_ID = 'clients_service_result'
/** The PA/Designer mirror of the service writer. */
export const CLIENTS_SERVICE_CONFIGURE_TOOL_ID = 'clients_service_configure'

export const COMMS_SERVICE_LIMITS = {
  servicesPerEndpoint: 20,
  nameCharacters: 80,
  procedureCharacters: 4000,
  fieldsPerService: 20,
  fieldNameCharacters: 60,
  fieldTextCharacters: 200,
  enumOptions: 20,
  enumOptionCharacters: 100,
  origins: 10,
  originCharacters: 300,
  connectorTools: 20,
  resultSummaryCharacters: 500,
  resultReferenceCharacters: 120,
} as const

/** How often a service may be requested, when its manager sets nothing. */
export const COMMS_SERVICE_RATE_DEFAULTS = { perCustomerPerDay: 5, perEndpointPerHour: 20 } as const
/** The most a manager may allow. */
export const COMMS_SERVICE_RATE_CAPS = { perCustomerPerDay: 20, perEndpointPerHour: 100 } as const

export const CommsServiceEffectSchema = z.enum(['read', 'act'])
export type CommsServiceEffect = z.infer<typeof CommsServiceEffectSchema>
export const CommsServiceIdentitySchema = z.enum(['sender', 'none'])
export type CommsServiceIdentity = z.infer<typeof CommsServiceIdentitySchema>
export const CommsServiceApprovalSchema = z.enum(['ask', 'automatic'])
export type CommsServiceApproval = z.infer<typeof CommsServiceApprovalSchema>

/** Mirrors the Prisma enum `CommsServiceRequestStatus`. */
export const CommsServiceRequestStatusSchema = z.enum([
  'proposed', 'awaiting_approval', 'running',
  'done', 'not_possible', 'needs_person', 'failed', 'expired',
])
export type CommsServiceRequestStatus = z.infer<typeof CommsServiceRequestStatusSchema>
export const COMMS_SERVICE_SETTLED_STATUSES: readonly CommsServiceRequestStatus[] = [
  'done', 'not_possible', 'needs_person', 'failed', 'expired',
]

/** An `act` service asks a person first unless its manager says otherwise; a `read` one runs at once. */
export const defaultServiceApproval = (effect: CommsServiceEffect): CommsServiceApproval =>
  effect === 'act' ? 'ask' : 'automatic'

// Control characters (newlines included) never belong in a label or a value
// a customer supplied: the service run's prompt prints values on one line.
const CONTROL_CHARACTER = /\p{Cc}/u
const codePoints = (value: string): number => [...value].length

const labelText = (max: number) => z.string().trim().min(1)
  .refine(value => codePoints(value) <= max, `At most ${max} characters`)
  .refine(value => !CONTROL_CHARACTER.test(value), 'One line, without control characters')

// --- Fields -----------------------------------------------------------------

export const CommsServiceFieldTypeSchema = z.enum(['date', 'time', 'integer', 'enum', 'text'])
export type CommsServiceFieldType = z.infer<typeof CommsServiceFieldTypeSchema>

const FieldBase = {
  /** What the customer is asked for, in the manager's language; also the input key. */
  name: labelText(COMMS_SERVICE_LIMITS.fieldNameCharacters),
  required: z.boolean().default(true),
}

const uniqueValues = (values: readonly string[]): boolean =>
  new Set(values.map(value => value.normalize('NFC').toLocaleLowerCase())).size === values.length

export const CommsServiceFieldSchema = z.discriminatedUnion('type', [
  z.object({ ...FieldBase, type: z.literal('date') }).strict(),
  z.object({ ...FieldBase, type: z.literal('time') }).strict(),
  z.object({ ...FieldBase, type: z.literal('integer') }).strict(),
  z.object({
    ...FieldBase,
    type: z.literal('enum'),
    options: z.array(labelText(COMMS_SERVICE_LIMITS.enumOptionCharacters))
      .min(1).max(COMMS_SERVICE_LIMITS.enumOptions)
      .refine(uniqueValues, 'Each option once'),
  }).strict(),
  z.object({
    ...FieldBase,
    type: z.literal('text'),
    maxLength: z.number().int().min(1).max(COMMS_SERVICE_LIMITS.fieldTextCharacters)
      .default(COMMS_SERVICE_LIMITS.fieldTextCharacters),
  }).strict(),
])
export type CommsServiceField = z.output<typeof CommsServiceFieldSchema>

/** The typed fields a customer supplies, stored in `CommsEndpointService.fields`. */
export const CommsServiceFieldsSchema = z.array(CommsServiceFieldSchema)
  .max(COMMS_SERVICE_LIMITS.fieldsPerService)
  .refine(fields => uniqueValues(fields.map(field => field.name)), 'Each field name once')
export type CommsServiceFields = z.output<typeof CommsServiceFieldsSchema>

// --- Capability ---------------------------------------------------------------

/**
 * The origin a value names when it is exactly an `https://` origin: no
 * credentials, path, query, fragment or wildcard. Returns the canonical form
 * (`https://Booking.Example.com/` → `https://booking.example.com`), or null.
 */
export const exactHttpsOrigin = (value: string): string | null => {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || /[?#]/.test(value)) return null
  if (url.hostname === '' || url.hostname.includes('*')) return null
  return url.origin
}

const ServiceOriginSchema = z.string().max(COMMS_SERVICE_LIMITS.originCharacters)
  .transform((value, context) => {
    const origin = exactHttpsOrigin(value)
    if (origin === null) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'An exact https:// origin, such as https://booking.example.com' })
      return z.NEVER
    }
    return origin
  })

const unique = <T extends string>(values: readonly T[]): boolean => new Set(values).size === values.length

export const CommsServiceCalendarOperationSchema = z.enum(['freebusy', 'create'])
export type CommsServiceCalendarOperation = z.infer<typeof CommsServiceCalendarOperationSchema>

/** The one capability a service run may use, stored in `CommsEndpointService.capability`. */
export const CommsServiceCapabilitySchema = z.discriminatedUnion('kind', [
  z.object({
    /** The team's signed-in cloud browser session, on these origins only. */
    kind: z.literal('team_browser'),
    origins: z.array(ServiceOriginSchema).min(1).max(COMMS_SERVICE_LIMITS.origins)
      .refine(unique, 'Each origin once'),
  }).strict(),
  z.object({
    /** Named tools of one installed connector. */
    kind: z.literal('connector'),
    instanceId: z.string().uuid(),
    toolNames: z.array(z.string().trim().min(1).max(200)).min(1).max(COMMS_SERVICE_LIMITS.connectorTools)
      .refine(unique, 'Each tool once'),
  }).strict(),
  z.object({
    /** One calendar of one connected account. */
    kind: z.literal('calendar'),
    accountId: z.string().uuid(),
    calendarId: z.string().trim().min(1).max(500),
    operations: z.array(CommsServiceCalendarOperationSchema).min(1).max(2)
      .refine(unique, 'Each operation once'),
  }).strict(),
])
export type CommsServiceCapability = z.output<typeof CommsServiceCapabilitySchema>
export type CommsServiceCapabilityKind = CommsServiceCapability['kind']

// --- Limits -----------------------------------------------------------------

/** Stored in `CommsEndpointService.limits`; claimed inside the request insert. */
export const CommsServiceLimitsSchema = z.object({
  perCustomerPerDay: z.number().int().min(1).max(COMMS_SERVICE_RATE_CAPS.perCustomerPerDay)
    .default(COMMS_SERVICE_RATE_DEFAULTS.perCustomerPerDay),
  perEndpointPerHour: z.number().int().min(1).max(COMMS_SERVICE_RATE_CAPS.perEndpointPerHour)
    .default(COMMS_SERVICE_RATE_DEFAULTS.perEndpointPerHour),
}).strict()
export type CommsServiceLimits = z.output<typeof CommsServiceLimitsSchema>

// --- Customer input -----------------------------------------------------------

export type CommsServiceInputValue = string | number
export type CommsServiceInput = Record<string, CommsServiceInputValue>

export const CommsServiceInputIssueCodeSchema = z.enum([
  'not_an_object', 'unknown_field', 'missing', 'invalid_type', 'too_long',
  'not_an_option', 'invalid_date', 'invalid_time', 'invalid_integer', 'control_characters',
])
export type CommsServiceInputIssueCode = z.infer<typeof CommsServiceInputIssueCodeSchema>
export interface CommsServiceInputIssue {
  /** The field's name, or null when the input as a whole is wrong. */
  field: string | null
  code: CommsServiceInputIssueCode
}
export type CommsServiceInputValidation =
  | { ok: true; input: CommsServiceInput }
  | { ok: false; issues: CommsServiceInputIssue[] }

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const INTEGER_TEXT = /^-?\d{1,15}$/

const realDate = (value: string): boolean => {
  const match = DATE.exec(value)
  if (match === null) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

type FieldCheck = { value: CommsServiceInputValue } | { code: CommsServiceInputIssueCode }

const checkField = (field: CommsServiceField, raw: unknown): FieldCheck => {
  if (field.type === 'integer') {
    const value = typeof raw === 'string' && INTEGER_TEXT.test(raw.trim()) ? Number(raw.trim()) : raw
    if (typeof value !== 'number') return { code: 'invalid_type' }
    return Number.isSafeInteger(value) ? { value } : { code: 'invalid_integer' }
  }
  if (typeof raw !== 'string') return { code: 'invalid_type' }
  const value = raw.trim()
  if (CONTROL_CHARACTER.test(value)) return { code: 'control_characters' }
  switch (field.type) {
    case 'date': return realDate(value) ? { value } : { code: 'invalid_date' }
    case 'time': return TIME.test(value) ? { value } : { code: 'invalid_time' }
    case 'enum': return field.options.includes(value) ? { value } : { code: 'not_an_option' }
    case 'text': return codePoints(value) <= field.maxLength ? { value } : { code: 'too_long' }
  }
}

const absent = (raw: unknown): boolean =>
  raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')

/**
 * Checks a customer request's values against a service's fields, structurally:
 * the keys are the field names, each value has its field's type and bound,
 * and nothing else is accepted. Mapping a customer's words to fields is the
 * model's job; this only refuses what does not fit. Returns the normalised
 * input (trimmed text, integers as numbers, absent optional fields omitted)
 * or every issue found.
 */
export const validateServiceInput = (fields: CommsServiceFields, input: unknown): CommsServiceInputValidation => {
  if (!isPlainObject(input)) return { ok: false, issues: [{ field: null, code: 'not_an_object' }] }
  const byName = new Map(fields.map(field => [field.name, field]))
  const issues: CommsServiceInputIssue[] = Object.keys(input)
    .filter(key => !byName.has(key))
    .map(key => ({ field: key.slice(0, COMMS_SERVICE_LIMITS.fieldNameCharacters), code: 'unknown_field' as const }))
  const normalised: CommsServiceInput = {}
  for (const field of fields) {
    const raw = Object.hasOwn(input, field.name) ? input[field.name] : undefined
    if (absent(raw)) {
      if (field.required) issues.push({ field: field.name, code: 'missing' })
      continue
    }
    const checked = checkField(field, raw)
    if ('code' in checked) issues.push({ field: field.name, code: checked.code })
    else normalised[field.name] = checked.value
  }
  return issues.length === 0 ? { ok: true, input: normalised } : { ok: false, issues }
}

/** `clients_service_request`'s arguments; `input` is checked by `validateServiceInput`. */
export const ClientsServiceRequestInputSchema = z.object({
  replyToken: z.string().max(1000),
  serviceId: z.string().uuid(),
  input: z.record(z.string().max(200), z.union([z.string().max(2000), z.number()]))
    .refine(values => Object.keys(values).length <= COMMS_SERVICE_LIMITS.fieldsPerService, 'Too many fields'),
}).strict()
export type ClientsServiceRequestInput = z.infer<typeof ClientsServiceRequestInputSchema>

// --- Result -----------------------------------------------------------------

export const CommsServiceOutcomeSchema = z.enum(['done', 'not_possible', 'needs_person'])
export type CommsServiceOutcome = z.infer<typeof CommsServiceOutcomeSchema>

/** `clients_service_result`'s arguments, stored in `CommsServiceRequest.result`. */
export const CommsServiceResultSchema = z.object({
  outcome: CommsServiceOutcomeSchema,
  summary: z.string().trim().min(1).max(COMMS_SERVICE_LIMITS.resultSummaryCharacters),
  /** A booking or order number the customer can quote. */
  reference: z.string().trim().min(1).max(COMMS_SERVICE_LIMITS.resultReferenceCharacters).optional(),
}).strict()
export type CommsServiceResult = z.infer<typeof CommsServiceResultSchema>

// --- Starting a service run -----------------------------------------------------

/**
 * The job that starts a request's service run: enqueued by the request writer
 * for an `automatic` service (`grant`, under the saved authorizer) and by the
 * approval effect on Approve (`approval`, naming who pressed it).
 */
export const CLIENTS_SERVICE_START_JOB = 'clients-service-start'
export const ClientsServiceStartJobSchema = z.object({
  requestId: z.string().uuid(),
  startedBy: z.enum(['grant', 'approval']),
  approverUserId: z.string().uuid().optional(),
}).strict().superRefine((job, context) => {
  if ((job.startedBy === 'approval') !== (job.approverUserId !== undefined)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['approverUserId'],
      message: 'An approval start names its approver; a grant start names none',
    })
  }
})
export type ClientsServiceStartJob = z.infer<typeof ClientsServiceStartJobSchema>

/** A service run's fixed bound: past either, every call is refused and the request settles `failed`. */
export const CLIENTS_SERVICE_RUN_CAPS = { toolCalls: 40, wallclockMs: 10 * 60 * 1000 } as const

/**
 * `CommsServiceRequest.failureReason`: why a request ended without a result
 * the run reported. Structural codes only, never customer or page text.
 */
export const CommsServiceFailureReasonSchema = z.enum([
  /** Nobody approved it in time. */
  'expired',
  /** A manager pressed Cancel. */
  'cancelled',
  /** The browser left the service's origins. */
  'off_origin',
  /** The run spent its 40 calls or 10 minutes. */
  'budget',
  /** Whoever the run would act for no longer may. */
  'authority',
  /** The service was edited or paused after the request was made. */
  'revision',
  /** The run ended without reporting a result. */
  'no_result',
])
export type CommsServiceFailureReason = z.infer<typeof CommsServiceFailureReasonSchema>

// --- HTTP: /api/comms/endpoints/:id/services ------------------------------------

/**
 * `PUT /api/comms/endpoints/:id/services/:serviceId` and the
 * `clients_service_configure` tool: create or replace one service. `approval`
 * defaults from `effect`, `limits` from `COMMS_SERVICE_RATE_DEFAULTS`.
 */
export const CommsEndpointServiceInputSchema = z.object({
  name: labelText(COMMS_SERVICE_LIMITS.nameCharacters),
  procedure: z.string().trim().min(1).max(COMMS_SERVICE_LIMITS.procedureCharacters),
  fields: CommsServiceFieldsSchema,
  capability: CommsServiceCapabilitySchema,
  effect: CommsServiceEffectSchema,
  identity: CommsServiceIdentitySchema,
  approval: CommsServiceApprovalSchema.optional(),
  limits: CommsServiceLimitsSchema.optional(),
}).strict().transform(service => ({
  ...service,
  approval: service.approval ?? defaultServiceApproval(service.effect),
  limits: service.limits ?? CommsServiceLimitsSchema.parse({}),
}))
export type CommsEndpointServiceInputBody = z.input<typeof CommsEndpointServiceInputSchema>
export type CommsEndpointServiceInput = z.output<typeof CommsEndpointServiceInputSchema>

/** `DELETE /api/comms/endpoints/:id/services/:serviceId`: removal says so explicitly. */
export const CommsEndpointServiceRemoveInputSchema = z.object({ remove: z.literal(true) }).strict()
export type CommsEndpointServiceRemoveInput = z.infer<typeof CommsEndpointServiceRemoveInputSchema>

/** `PUT /api/comms/endpoints/:id/services/:serviceId/pause`. */
export const CommsEndpointServicePauseInputSchema = z.object({ paused: z.boolean() }).strict()
export type CommsEndpointServicePauseInput = z.infer<typeof CommsEndpointServicePauseInputSchema>

/** The newest request of a service that did not end `done`. */
export const CommsServiceLastFailureSchema = z.object({
  requestId: z.string().uuid(),
  status: z.enum(['not_possible', 'needs_person', 'failed', 'expired']),
  /** `CommsServiceRequest.failureReason`, or null for an outcome the run reported. */
  reason: z.string().max(100).nullable(),
  at: z.string().datetime(),
}).strict()
export type CommsServiceLastFailure = z.infer<typeof CommsServiceLastFailureSchema>

/** One row of a channel's Services section. */
export const CommsEndpointServiceRecordSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  procedure: z.string(),
  fields: CommsServiceFieldsSchema,
  capability: CommsServiceCapabilitySchema,
  /** Live caller-visible app/account context; never persisted on the service. */
  connectorContext: z.object({ instanceId: z.string().uuid(), appKey: z.string(),
    appName: z.string(), accountName: z.string() }).strict().nullable().optional(),
  effect: CommsServiceEffectSchema,
  identity: CommsServiceIdentitySchema,
  approval: CommsServiceApprovalSchema,
  limits: CommsServiceLimitsSchema,
  revision: z.number().int().min(0),
  pausedAt: z.string().datetime().nullable(),
  healthReason: z.string().nullable(),
  /** False when the person who saved it no longer manages the channel. */
  authorized: z.boolean(),
  /**
   * A `team_browser` service's origins known to have no team sign-in yet:
   * every origin while the team's browser session holds no sign-in its signer
   * shared with the team. Empty otherwise, and for every other capability.
   */
  originsWithoutTeamSignIn: z.array(z.string()).max(COMMS_SERVICE_LIMITS.origins),
  /** Requests since the start of today (UTC). */
  todayCount: z.number().int().min(0),
  lastFailure: CommsServiceLastFailureSchema.nullable(),
  updatedAt: z.string().datetime(),
}).strict()
export type CommsEndpointServiceRecord = z.output<typeof CommsEndpointServiceRecordSchema>

/** `GET /api/comms/endpoints/:id/services`. */
export const CommsEndpointServicesSchema = z.object({
  services: z.array(CommsEndpointServiceRecordSchema).max(COMMS_SERVICE_LIMITS.servicesPerEndpoint),
}).strict()
export type CommsEndpointServices = z.output<typeof CommsEndpointServicesSchema>

/** `CommsActivity.detail` of a `service_request` activity: ids and status, never field values. */
export const CommsServiceRequestActivityDetailSchema = z.object({
  requestId: z.string().uuid(),
  serviceId: z.string().uuid(),
  status: CommsServiceRequestStatusSchema,
}).strict()
export type CommsServiceRequestActivityDetail = z.infer<typeof CommsServiceRequestActivityDetailSchema>

/** At most this many requests are listed under one conversation's messages. */
export const COMMS_CONVERSATION_SERVICE_REQUESTS_LIMIT = 100

/**
 * One request in an Inbox conversation, under the customer message it answers:
 * the latest `service_request` activity for it, with the service's name and
 * where the team can read the request's own thread. Ids and status only.
 */
export const CommsConversationServiceRequestSchema = z.object({
  requestId: z.string().uuid(),
  serviceId: z.string().uuid(),
  serviceName: z.string(),
  inboundMessageId: z.string().uuid(),
  status: CommsServiceRequestStatusSchema,
  at: z.string().datetime(),
  /** The request's thread in the channel's activity room; null until a run has one. */
  activity: z.object({ endpointId: z.string().uuid(), threadId: z.string().uuid().nullable() }).strict(),
}).strict()
export type CommsConversationServiceRequest = z.infer<typeof CommsConversationServiceRequestSchema>

/** `GET /api/comms/conversations/:id/service-requests`, oldest first. */
export const CommsConversationServiceRequestsSchema = z.object({
  requests: z.array(CommsConversationServiceRequestSchema).max(COMMS_CONVERSATION_SERVICE_REQUESTS_LIMIT),
}).strict()
export type CommsConversationServiceRequests = z.infer<typeof CommsConversationServiceRequestsSchema>
