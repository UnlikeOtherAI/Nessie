import {
  COMMS_SERVICE_LIMITS,
  COMMS_SERVICE_RATE_CAPS,
  COMMS_SERVICE_RATE_DEFAULTS,
  CommsEndpointServiceInputSchema,
  defaultServiceApproval,
  exactHttpsOrigin,
  type CommsEndpointServiceInputBody,
  type CommsEndpointServiceRecord,
  type CommsServiceApproval,
  type CommsServiceCalendarOperation,
  type CommsServiceCapabilityKind,
  type CommsServiceEffect,
  type CommsServiceField,
  type CommsServiceFieldType,
  type CommsServiceIdentity,
} from '@nessie/schemas'

/*
 * The service form's working copy and the one way it becomes the writer's
 * input (docs/standards/clients-services.md → "Admin surface"). Pure, so the
 * rules the form shows inline are tested rather than eyeballed; the shared
 * schema is still the last word before anything is sent.
 */

export type FieldDraft = {
  /** A client-only key, so rows keep their identity while names are typed. */
  key: string
  name: string
  type: CommsServiceFieldType
  required: boolean
  /** A text field's longest answer, as typed. */
  maxLength: string
  /** An enum field's choices, one per line. */
  options: string
}

export type ServiceDraft = {
  name: string
  procedure: string
  fields: FieldDraft[]
  kind: CommsServiceCapabilityKind
  /** Websites a team-browser service may open, one per line. */
  origins: string
  instanceId: string
  connectorContext?: CommsEndpointServiceRecord['connectorContext']
  toolNames: string[]
  accountId: string
  calendarId: string
  operations: CommsServiceCalendarOperation[]
  effect: CommsServiceEffect
  identity: CommsServiceIdentity
  approval: CommsServiceApproval
  /** Until a person chooses, the approval follows what the service does. */
  approvalChosen: boolean
  perCustomerPerDay: string
  perEndpointPerHour: string
}

export type DraftIssueAt = 'name' | 'procedure' | 'fields' | 'capability' | 'identity' | 'limits' | 'form'
export type DraftIssue = { at: DraftIssueAt; code: string; fieldKey?: string; value?: string }
export type DraftCheck = { ok: true; input: CommsEndpointServiceInputBody } | { ok: false; issues: DraftIssue[] }

export const newFieldKey = (): string => globalThis.crypto.randomUUID()

export const emptyField = (): FieldDraft => ({
  key: newFieldKey(), name: '', type: 'text', required: true,
  maxLength: String(COMMS_SERVICE_LIMITS.fieldTextCharacters), options: '',
})

/**
 * The approval a new service starts with: what the service does decides, as
 * the Decisions default it, except that only someone holding the channel's
 * manager grant may let it run without asking.
 */
export const startingApproval = (effect: CommsServiceEffect, canRunAutomatically: boolean): CommsServiceApproval =>
  canRunAutomatically ? defaultServiceApproval(effect) : 'ask'

/** A new service: a lookup that runs on its own, as the Decisions default it. */
export const emptyServiceDraft = (provider: string, canRunAutomatically = true): ServiceDraft => ({
  name: '', procedure: '', fields: [emptyField()],
  kind: 'team_browser', origins: '', instanceId: '', toolNames: [], accountId: '', calendarId: 'primary',
  operations: ['freebusy'],
  effect: 'read',
  // A website visitor is anonymous, so a website chat only ever offers services for anyone.
  identity: provider === 'web' ? 'none' : 'sender',
  approval: startingApproval('read', canRunAutomatically), approvalChosen: false,
  perCustomerPerDay: String(COMMS_SERVICE_RATE_DEFAULTS.perCustomerPerDay),
  perEndpointPerHour: String(COMMS_SERVICE_RATE_DEFAULTS.perEndpointPerHour),
})

const fieldDraft = (field: CommsServiceField): FieldDraft => ({
  key: newFieldKey(), name: field.name, type: field.type, required: field.required,
  maxLength: String(field.type === 'text' ? field.maxLength : COMMS_SERVICE_LIMITS.fieldTextCharacters),
  options: field.type === 'enum' ? field.options.join('\n') : '',
})

export const draftFromRecord = (record: CommsEndpointServiceRecord): ServiceDraft => {
  const { capability } = record
  return {
    name: record.name, procedure: record.procedure, fields: record.fields.map(fieldDraft),
    kind: capability.kind,
    origins: capability.kind === 'team_browser' ? capability.origins.join('\n') : '',
    instanceId: capability.kind === 'connector' ? capability.instanceId : '',
    connectorContext: record.connectorContext,
    toolNames: capability.kind === 'connector' ? [...capability.toolNames] : [],
    accountId: capability.kind === 'calendar' ? capability.accountId : '',
    calendarId: capability.kind === 'calendar' ? capability.calendarId : 'primary',
    operations: capability.kind === 'calendar' ? [...capability.operations] : ['freebusy'],
    effect: record.effect, identity: record.identity, approval: record.approval, approvalChosen: true,
    perCustomerPerDay: String(record.limits.perCustomerPerDay),
    perEndpointPerHour: String(record.limits.perEndpointPerHour),
  }
}

/** What the service does changes its approval too, until a person picked one. */
export const withEffect = (
  draft: ServiceDraft, effect: CommsServiceEffect, canRunAutomatically = true,
): ServiceDraft => ({
  ...draft, effect, approval: draft.approvalChosen ? draft.approval : startingApproval(effect, canRunAutomatically),
})

export const lines = (value: string): string[] => value.split('\n').map((line) => line.trim()).filter(Boolean)

const wholeNumber = (value: string, min: number, max: number): number | null => {
  const number = Number(value.trim())
  return Number.isInteger(number) && number >= min && number <= max ? number : null
}

const checkFields = (draft: ServiceDraft, issues: DraftIssue[]): CommsServiceField[] => {
  const seen = new Set<string>()
  return draft.fields.map((field) => {
    const name = field.name.trim()
    const folded = name.normalize('NFC').toLocaleLowerCase()
    if (!name) issues.push({ at: 'fields', code: 'nameMissing', fieldKey: field.key })
    else if (seen.has(folded)) issues.push({ at: 'fields', code: 'nameTwice', fieldKey: field.key })
    seen.add(folded)
    if (field.type === 'enum') {
      const options = lines(field.options)
      if (options.length === 0) issues.push({ at: 'fields', code: 'optionsMissing', fieldKey: field.key })
      return { name, required: field.required, type: 'enum', options }
    }
    if (field.type === 'text') {
      const maxLength = wholeNumber(field.maxLength, 1, COMMS_SERVICE_LIMITS.fieldTextCharacters)
      if (maxLength === null) issues.push({ at: 'fields', code: 'maxLength', fieldKey: field.key })
      return { name, required: field.required, type: 'text', maxLength: maxLength ?? 1 }
    }
    return { name, required: field.required, type: field.type }
  })
}

const checkCapability = (draft: ServiceDraft, issues: DraftIssue[]): CommsEndpointServiceInputBody['capability'] => {
  if (draft.kind === 'team_browser') {
    const typed = lines(draft.origins)
    const origins = typed.map((line) => exactHttpsOrigin(line))
    const bad = typed.find((_line, index) => origins[index] === null)
    if (typed.length === 0) issues.push({ at: 'capability', code: 'originsMissing' })
    else if (bad !== undefined) issues.push({ at: 'capability', code: 'originInvalid', value: bad })
    else if (new Set(origins).size !== origins.length) issues.push({ at: 'capability', code: 'originTwice' })
    else if (origins.length > COMMS_SERVICE_LIMITS.origins) issues.push({ at: 'capability', code: 'originsTooMany' })
    return { kind: 'team_browser', origins: origins.filter((origin): origin is string => origin !== null) }
  }
  if (draft.kind === 'connector') {
    if (!draft.instanceId) issues.push({ at: 'capability', code: 'connectorMissing' })
    else if (draft.toolNames.length === 0) issues.push({ at: 'capability', code: 'toolsMissing' })
    return { kind: 'connector', instanceId: draft.instanceId, toolNames: draft.toolNames }
  }
  if (!draft.accountId) issues.push({ at: 'capability', code: 'calendarMissing' })
  else if (draft.operations.length === 0) issues.push({ at: 'capability', code: 'operationsMissing' })
  return { kind: 'calendar', accountId: draft.accountId, calendarId: draft.calendarId.trim() || 'primary',
    operations: draft.operations }
}

/**
 * The writer's input, or every rule the draft breaks. A website chat refuses a
 * service for the customer writing, since its visitors are anonymous.
 */
export const checkServiceDraft = (draft: ServiceDraft, provider: string): DraftCheck => {
  const issues: DraftIssue[] = []
  const name = draft.name.trim()
  if (!name) issues.push({ at: 'name', code: 'missing' })
  else if ([...name].length > COMMS_SERVICE_LIMITS.nameCharacters) issues.push({ at: 'name', code: 'tooLong' })
  const procedure = draft.procedure.trim()
  if (!procedure) issues.push({ at: 'procedure', code: 'missing' })
  else if (procedure.length > COMMS_SERVICE_LIMITS.procedureCharacters) issues.push({ at: 'procedure', code: 'tooLong' })
  const fields = checkFields(draft, issues)
  const capability = checkCapability(draft, issues)
  if (provider === 'web' && draft.identity === 'sender') issues.push({ at: 'identity', code: 'webSender' })
  const perCustomerPerDay = wholeNumber(draft.perCustomerPerDay, 1, COMMS_SERVICE_RATE_CAPS.perCustomerPerDay)
  const perEndpointPerHour = wholeNumber(draft.perEndpointPerHour, 1, COMMS_SERVICE_RATE_CAPS.perEndpointPerHour)
  if (perCustomerPerDay === null || perEndpointPerHour === null) issues.push({ at: 'limits', code: 'range' })
  if (issues.length > 0) return { ok: false, issues }
  const input: CommsEndpointServiceInputBody = {
    name, procedure, fields, capability, effect: draft.effect, identity: draft.identity, approval: draft.approval,
    limits: { perCustomerPerDay: perCustomerPerDay!, perEndpointPerHour: perEndpointPerHour! },
  }
  // The shared contract is the last word: anything it still refuses is a rule this form has not drawn.
  return CommsEndpointServiceInputSchema.safeParse(input).success
    ? { ok: true, input } : { ok: false, issues: [{ at: 'form', code: 'invalid' }] }
}
