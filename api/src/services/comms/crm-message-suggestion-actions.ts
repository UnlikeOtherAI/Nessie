import type { CommsCrmMessageSuggestion, PrismaClient } from '@prisma/client'
import { ClientProfileMappingSchema, type AuthorizedActionContext,
  type CrmObject } from '@nessie/schemas'

import { CrmRecordError, validateCrmValues } from './crm-records/provider.js'
import { personSuggestionEmail, personSuggestionHasEmailValue, suggestionAuthorityMatches,
  type SuggestionCrmService } from './crm-message-suggestions.js'

type DecisionResult =
  | { state: 'done'; row: CommsCrmMessageSuggestion }
  | { state: 'confirmation'; row: CommsCrmMessageSuggestion; message: string; continuation: string }

/** Only an explicit refusal known to have made no mutation can reopen a claimed card. */
const definitiveRefusals = new Set([
  'CRM_FIELD_REQUIRED', 'CRM_FIELD_VALUE_INVALID', 'CRM_FIELD_NOT_WRITABLE',
  'CRM_SCHEMA_CHANGED', 'CRM_SCHEMA_CONFLICT', 'CRM_AUTHORITY_CHANGED', 'CRM_RECORD_CHANGED',
  'CRM_UNAUTHORIZED', 'CRM_SCOPE_NOT_FOUND', 'CRM_RECORD_NOT_FOUND',
  'CRM_REFERENCE_INVALID', 'CRM_REFERENCE_CHANGED', 'CRM_MODEL_INCOMPLETE',
  'CRM_AFFILIATION_MODEL_UNCONFIGURED', 'CRM_ADDRESS_MODEL_UNCONFIGURED',
  'CRM_ADDRESS_LINK_UNAVAILABLE', 'CRM_CONTACT_POINT_TARGET_REQUIRED',
  'CRM_CONTACT_POINT_NOT_WRITABLE', 'CRM_CONTACT_POINT_OCCUPIED',
  'CRM_CONFIRMATION_INVALID', 'CRM_CONFIRMATION_CHANGED', 'CRM_NOT_CONFIGURED',
  'CRM_EMAIL_ALREADY_EXISTS', 'CRM_EMAIL_LOOKUP_UNAVAILABLE',
  'CRM_DUPLICATE_FOUND',
])

const assertPersonEmailAvailable = async (crm: SuggestionCrmService,
  actor: AuthorizedActionContext, row: CommsCrmMessageSuggestion,
  provider: 'deepcrm' | 'hubspot') => {
  if (row.kind !== 'person' || row.providerRecordId) return
  const email = personSuggestionEmail(row)
  if (!personSuggestionHasEmailValue(row) && row.sourceKind !== 'cc') return
  if (!email) throw new CrmRecordError(409, 'CRM_EMAIL_LOOKUP_UNAVAILABLE')
  let matches: string[]
  try {
    matches = await crm.findExactEmail(actor, { provider, teamId: row.teamId,
      kind: 'contacts' }, email)
  } catch {
    throw new CrmRecordError(503, 'CRM_EMAIL_LOOKUP_UNAVAILABLE')
  }
  if (matches.length) throw new CrmRecordError(409, 'CRM_EMAIL_ALREADY_EXISTS')
}

export const restoreDefinitiveRefusal = async (prisma: PrismaClient, id: string,
  error: unknown): Promise<boolean> => {
  if (!(error instanceof CrmRecordError) || !definitiveRefusals.has(error.code)) return false
  const changed = await prisma.commsCrmMessageSuggestion.updateMany({ where: { id, status: 'unknown' },
    data: { status: 'open', continuation: null, continuationStage: null,
      confirmationMessage: null, confirmationOriginRunId: null, decidedByUserId: null } })
  return changed.count === 1
}

const scopeFor = (row: CommsCrmMessageSuggestion, provider: 'deepcrm' | 'hubspot',
  mapping: ReturnType<typeof ClientProfileMappingSchema.safeParse>) => {
  const role = row.kind === 'business' || row.kind === 'contact_point' && row.targetKind === 'business'
    ? 'business' : row.kind === 'location'
    ? row.businessRecordId ? 'address' : 'location' : 'person'
  const mapped = mapping.success ? mapping.data.objects[role] : undefined
  return { provider, teamId: row.teamId,
    kind: role === 'business' ? 'businesses' as const : role === 'person' ? 'contacts' as const
      : 'objects' as const, ...(mapped ? { objectId: mapped } : {}) }
}

const addressValues = (row: CommsCrmMessageSuggestion, schema: CrmObject,
  mapping: ReturnType<typeof ClientProfileMappingSchema.safeParse>): Record<string, unknown> => {
  const values = writeValues(row, schema)
  if (row.kind !== 'location' || !row.businessRecordId) return values
  const businessObjectId = mapping.success ? mapping.data.objects.business : undefined
  const addressObjectId = mapping.success ? mapping.data.objects.address : undefined
  if (!businessObjectId || !addressObjectId || schema.objectId !== addressObjectId) {
    throw new CrmRecordError(409, 'CRM_ADDRESS_MODEL_UNCONFIGURED')
  }
  if (!schema.fields.some((field) => field.key === 'entity' && !field.readOnly)) {
    throw new CrmRecordError(409, 'CRM_ADDRESS_LINK_UNAVAILABLE')
  }
  values.entity = { objectId: businessObjectId, recordId: row.businessRecordId,
    ...(row.companyName ? { displayName: row.companyName } : {}) }
  return values
}

/** Keep extracted values inside the live writable CRM schema. */
const writeValues = (row: CommsCrmMessageSuggestion, schema: CrmObject): Record<string, unknown> => {
  const raw = row.values && typeof row.values === 'object' && !Array.isArray(row.values)
    ? row.values as Record<string, unknown> : {}
  const output: Record<string, unknown> = {}
  const nameField = schema.fields.find((field) => field.key === schema.nameField)
  if (nameField && !nameField.readOnly) {
    if (nameField.type === 'personal_name') {
      output[nameField.key] = row.displayName.includes(' ')
        ? { full: row.displayName } : { first: row.displayName }
    } else output[nameField.key] = row.displayName
  }
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'name' || key === schema.nameField || value == null) continue
    const exact = schema.fields.find((item) => item.key === key && !item.readOnly)
    const type = key === 'address' ? 'location' : key === 'email' || key === 'phone' ? key : null
    const typed = type ? schema.fields.filter((item) => item.type === type && !item.readOnly) : []
    const field = exact ?? (typed.length === 1 ? typed[0] : undefined)
    if (!field) continue
    output[field.key] = field.multiple && !Array.isArray(value) ? [value] : value
  }
  // CRM adapters reject every missing required field or invalid composite.
  return output
}

const contactPointValues = (row: CommsCrmMessageSuggestion, schema: CrmObject,
  current: Awaited<ReturnType<SuggestionCrmService['get']>>['record']): Record<string, unknown> => {
  const raw = row.values && typeof row.values === 'object' && !Array.isArray(row.values)
    ? row.values as Record<string, unknown> : {}
  const values: Record<string, unknown> = {}
  for (const key of ['email', 'phone'] as const) {
    const value = raw[key]
    if (typeof value !== 'string' || !value.trim()) continue
    const exact = schema.fields.find((item) => item.key === key && item.type === key && !item.readOnly)
    const typed = schema.fields.filter((item) => item.type === key && !item.readOnly)
    const field = exact ?? (typed.length === 1 ? typed[0] : undefined)
    if (!field || current.redactedKeys.includes(field.key)) continue
    const old = current.values[field.key]
    if (field.multiple) {
      const previous = Array.isArray(old) ? old : old == null ? [] : [old]
      if (!previous.includes(value)) values[field.key] = [...previous, value]
    } else if (old == null || old === '') values[field.key] = value
    else if (old !== value) throw new CrmRecordError(409, 'CRM_CONTACT_POINT_OCCUPIED')
  }
  if (!Object.keys(values).length) throw new CrmRecordError(409, 'CRM_CONTACT_POINT_NOT_WRITABLE')
  return values
}

const affiliationValues = async (crm: SuggestionCrmService, actor: AuthorizedActionContext,
  row: CommsCrmMessageSuggestion, provider: 'deepcrm' | 'hubspot',
  mapping: ReturnType<typeof ClientProfileMappingSchema.safeParse>, personId: string) => {
  const personObjectId = mapping.success ? mapping.data.objects.person : undefined
  const businessObjectId = mapping.success ? mapping.data.objects.business : undefined
  const affiliationObjectId = mapping.success ? mapping.data.objects.affiliation : undefined
  if (!personObjectId || !businessObjectId || !affiliationObjectId || !row.businessRecordId) {
    throw new CrmRecordError(409, 'CRM_AFFILIATION_MODEL_UNCONFIGURED')
  }
  const scope = { kind: 'objects' as const, provider, teamId: row.teamId, objectId: affiliationObjectId }
  const schema = await crm.schema(actor, scope)
  const values = {
    [schema.nameField]: row.displayName,
    person: { objectId: personObjectId, recordId: personId, displayName: row.displayName },
    business: { objectId: businessObjectId, recordId: row.businessRecordId,
      ...(row.companyName ? { displayName: row.companyName } : {}) },
  }
  return { scope, schema, values }
}

/** Validate read-only prerequisites before the durable unknown-outcome claim. */
export const preflightSuggestionRecord = async (prisma: PrismaClient, crm: SuggestionCrmService,
  actor: AuthorizedActionContext, row: CommsCrmMessageSuggestion): Promise<void> => {
  const authority = await prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
    organizationId: row.organizationId, teamId: row.teamId } } })
  if (!authority) throw new CrmRecordError(409, 'CRM_NOT_CONFIGURED')
  if (!suggestionAuthorityMatches(row, authority)) throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
  await assertPersonEmailAvailable(crm, actor, row, authority.provider)
  const mapping = ClientProfileMappingSchema.safeParse(authority.profileModel)
  const scope = scopeFor(row, authority.provider, mapping)
  if (row.kind === 'contact_point') {
    if (!row.targetRecordId || !row.targetKind) throw new CrmRecordError(409, 'CRM_CONTACT_POINT_TARGET_REQUIRED')
    const { schema, record } = await crm.get(actor, scope, row.targetRecordId)
    validateCrmValues(schema, contactPointValues(row, schema, record), record)
    return
  }
  if (row.kind === 'location') {
    const values = row.values && typeof row.values === 'object' && !Array.isArray(row.values)
      ? row.values as Record<string, unknown> : {}
    if (!values.address || typeof values.address !== 'object') {
      throw new CrmRecordError(409, 'CRM_ADDRESS_VALUE_REQUIRED')
    }
  }
  if (!row.providerRecordId) {
    const schema = await crm.schema(actor, scope)
    validateCrmValues(schema, addressValues(row, schema, mapping))
  }
  if (row.kind === 'person' && row.businessRecordId) {
    const affiliation = await affiliationValues(crm, actor, row, authority.provider,
      mapping, row.providerRecordId ?? 'pending-person')
    validateCrmValues(affiliation.schema, affiliation.values)
  }
}

/** A successful person creation continues into its explicitly evidenced employment. */
const finishPerson = async (prisma: PrismaClient, crm: SuggestionCrmService,
  actor: AuthorizedActionContext, row: CommsCrmMessageSuggestion,
  provider: 'deepcrm' | 'hubspot', mapping: ReturnType<typeof ClientProfileMappingSchema.safeParse>,
  personId: string): Promise<DecisionResult> => {
  if (!row.businessRecordId) {
    return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { status: 'created', providerRecordId: personId, continuation: null,
        continuationStage: null, decidedByUserId: actor.actor.actorId, decidedAt: new Date() } }) }
  }
  // Person is already durable. Save its id before the second provider call so
  // a confirmation or an unknown outcome cannot create the person again.
  const withPerson = await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
    data: { providerRecordId: personId, continuation: null, continuationStage: null } })
  const affiliation = await affiliationValues(crm, actor, withPerson, provider, mapping, personId)
  const created = await crm.write(actor, affiliation.scope, { operation: 'create',
    authorityVersion: affiliation.schema.authorityVersion,
    schemaVersion: affiliation.schema.schemaVersion, values: affiliation.values })
  if (created.state === 'confirmation') {
    const pending = await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { status: 'open', continuation: created.continuation, continuationStage: 'affiliation',
        confirmationMessage: created.message, decidedByUserId: actor.actor.actorId } })
    return { state: 'confirmation', row: pending, message: created.message,
      continuation: created.continuation }
  }
  if (created.state !== 'done') throw new CrmRecordError(409, 'CRM_AFFILIATION_INCOMPLETE')
  return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
    data: { status: 'created', continuation: null, continuationStage: null,
      decidedByUserId: actor.actor.actorId, decidedAt: new Date() } }) }
}

/** CRM writes remain on the existing human, schema, revision and confirmation path. */
export const createSuggestionRecord = async (prisma: PrismaClient, crm: SuggestionCrmService,
  actor: AuthorizedActionContext, row: CommsCrmMessageSuggestion): Promise<DecisionResult> => {
  const authority = await prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
    organizationId: row.organizationId, teamId: row.teamId } } })
  if (!authority) throw new CrmRecordError(409, 'CRM_NOT_CONFIGURED')
  if (!suggestionAuthorityMatches(row, authority)) throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
  await assertPersonEmailAvailable(crm, actor, row, authority.provider)
  const mapping = ClientProfileMappingSchema.safeParse(authority.profileModel)
  const scope = scopeFor(row, authority.provider, mapping)
  if (row.continuation) throw new CrmRecordError(409, 'CRM_CONFIRMATION_PENDING')
  if (row.kind === 'contact_point') {
    if (!row.targetRecordId || !row.targetKind) throw new CrmRecordError(409, 'CRM_CONTACT_POINT_TARGET_REQUIRED')
    const { schema, record } = await crm.get(actor, scope, row.targetRecordId)
    const result = await crm.write(actor, scope, { operation: 'update', recordId: record.id,
      version: record.version, authorityVersion: schema.authorityVersion,
      schemaVersion: schema.schemaVersion, values: contactPointValues(row, schema, record) })
    if (result.state === 'confirmation') {
      const pending = await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
        data: { status: 'open', continuation: result.continuation, continuationStage: 'record',
          confirmationMessage: result.message, decidedByUserId: actor.actor.actorId } })
      return { state: 'confirmation', row: pending, message: result.message,
        continuation: result.continuation }
    }
    if (result.state !== 'done') throw new CrmRecordError(409, 'CRM_CONTACT_POINT_INCOMPLETE')
    return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { status: 'created', providerRecordId: row.targetRecordId,
        decidedByUserId: actor.actor.actorId, decidedAt: new Date() } }) }
  }
  if (row.kind === 'location') {
    const values = row.values && typeof row.values === 'object' && !Array.isArray(row.values)
      ? row.values as Record<string, unknown> : {}
    if (!values.address || typeof values.address !== 'object') {
      throw new CrmRecordError(409, 'CRM_ADDRESS_VALUE_REQUIRED')
    }
  }
  if (row.providerRecordId && row.kind === 'person') {
    return finishPerson(prisma, crm, actor, row, authority.provider, mapping, row.providerRecordId)
  }
  const schema = await crm.schema(actor, scope)
  const result = await crm.write(actor, scope, { operation: 'create',
    authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
    values: addressValues(row, schema, mapping) })
  if (result.state === 'confirmation') {
    const pending = await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { status: 'open', continuation: result.continuation, continuationStage: 'record',
        confirmationMessage: result.message, decidedByUserId: actor.actor.actorId } })
    return { state: 'confirmation', row: pending, message: result.message,
      continuation: result.continuation }
  }
  if (result.state !== 'done' || !result.recordId) throw new CrmRecordError(409, 'CRM_CREATE_INCOMPLETE')
  if (row.kind === 'person') return finishPerson(prisma, crm, actor, row,
    authority.provider, mapping, result.recordId)
  return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
    data: { status: 'created', providerRecordId: result.recordId,
      decidedByUserId: actor.actor.actorId, decidedAt: new Date() } }) }
}

export const confirmSuggestionRecord = async (prisma: PrismaClient, crm: SuggestionCrmService,
  actor: AuthorizedActionContext, row: CommsCrmMessageSuggestion,
  continuation: string): Promise<DecisionResult> => {
  if (!row.continuation || row.continuation !== continuation || !row.continuationStage) {
    throw new CrmRecordError(409, 'CRM_CONFIRMATION_CHANGED')
  }
  const authority = await prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
    organizationId: row.organizationId, teamId: row.teamId } } })
  if (!authority) throw new CrmRecordError(409, 'CRM_NOT_CONFIGURED')
  if (!suggestionAuthorityMatches(row, authority)) throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
  if (row.continuationStage === 'record') {
    await assertPersonEmailAvailable(crm, actor, row, authority.provider)
  }
  const mapping = ClientProfileMappingSchema.safeParse(authority.profileModel)
  const scope = row.continuationStage === 'affiliation' && mapping.success && mapping.data.objects.affiliation
    ? { provider: authority.provider, teamId: row.teamId, kind: 'objects' as const,
      objectId: mapping.data.objects.affiliation }
    : scopeFor(row, authority.provider, mapping)
  const result = await crm.confirm(actor, scope, continuation)
  if (result.state === 'confirmation') {
    const pending = await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { status: 'open', continuation: result.continuation,
        confirmationMessage: result.message, decidedByUserId: actor.actor.actorId } })
    return { state: 'confirmation', row: pending, message: result.message,
      continuation: result.continuation }
  }
  if (result.state !== 'done') throw new CrmRecordError(409, 'CRM_CREATE_INCOMPLETE')
  if (row.continuationStage === 'affiliation') {
    return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { status: 'created', continuation: null, continuationStage: null,
        decidedByUserId: actor.actor.actorId, decidedAt: new Date() } }) }
  }
  if (row.kind === 'contact_point' && row.targetRecordId) {
    return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { status: 'created', providerRecordId: row.targetRecordId,
        continuation: null, continuationStage: null,
        decidedByUserId: actor.actor.actorId, decidedAt: new Date() } }) }
  }
  if (!result.recordId) throw new CrmRecordError(409, 'CRM_CREATE_INCOMPLETE')
  if (row.kind === 'person') return finishPerson(prisma, crm, actor, row,
    authority.provider, mapping, result.recordId)
  return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
    data: { status: 'created', providerRecordId: result.recordId,
      continuation: null, continuationStage: null,
      decidedByUserId: actor.actor.actorId, decidedAt: new Date() } }) }
}

const matches = (expected: unknown, actual: unknown): boolean => {
  if (Array.isArray(expected)) return Array.isArray(actual)
    && expected.every((item) => actual.some((candidate) => matches(item, candidate)))
  if (typeof expected === 'string') {
    if (typeof actual === 'string') return expected.trim().toLowerCase() === actual.trim().toLowerCase()
    return Array.isArray(actual) && actual.some((item) => matches(expected, item))
  }
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false
    return Object.entries(expected).every(([key, value]) =>
      matches(value, (actual as Record<string, unknown>)[key]))
  }
  return expected === actual
}

/** A user names a provider record; a live read must prove this exact proposal reached it. */
export const reconcileSuggestionRecord = async (prisma: PrismaClient, crm: SuggestionCrmService,
  actor: AuthorizedActionContext, row: CommsCrmMessageSuggestion, recordId: string) => {
  if (row.status !== 'unknown') throw new CrmRecordError(409, 'CRM_SUGGESTION_NOT_UNKNOWN')
  const authority = await prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
    organizationId: row.organizationId, teamId: row.teamId } } })
  if (!authority) throw new CrmRecordError(409, 'CRM_NOT_CONFIGURED')
  if (!suggestionAuthorityMatches(row, authority)) throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
  const mapping = ClientProfileMappingSchema.safeParse(authority.profileModel)
  if (row.kind === 'person' && row.providerRecordId) {
    if (!row.businessRecordId || !mapping.success || !mapping.data.objects.affiliation
      || !mapping.data.objects.person || !mapping.data.objects.business) {
      throw new CrmRecordError(409, 'CRM_AFFILIATION_MODEL_UNCONFIGURED')
    }
    const affiliation = await crm.get(actor, { provider: authority.provider, teamId: row.teamId,
      kind: 'objects', objectId: mapping.data.objects.affiliation }, recordId)
    const person = affiliation.record.values.person
    const business = affiliation.record.values.business
    if (!matches({ objectId: mapping.data.objects.person, recordId: row.providerRecordId }, person)
      || !matches({ objectId: mapping.data.objects.business, recordId: row.businessRecordId }, business)) {
      throw new CrmRecordError(409, 'CRM_RECONCILIATION_MISMATCH')
    }
  } else {
    if (row.kind === 'contact_point' && recordId !== row.targetRecordId) {
      throw new CrmRecordError(409, 'CRM_RECONCILIATION_MISMATCH')
    }
    const { schema, record } = await crm.get(actor, scopeFor(row, authority.provider, mapping), recordId)
    if (row.kind !== 'contact_point' && !matches(row.displayName, record.displayName)) {
      throw new CrmRecordError(409, 'CRM_RECONCILIATION_MISMATCH')
    }
    const values = row.kind === 'contact_point'
      ? row.values && typeof row.values === 'object' && !Array.isArray(row.values)
        ? row.values as Record<string, unknown> : {}
      : addressValues(row, schema, mapping)
    for (const [key, value] of Object.entries(values)) {
      if (key === schema.nameField || key === 'name') continue
      const typed = schema.fields.filter((field) => field.type === key && !field.readOnly)
      const fieldKey = schema.fields.some((field) => field.key === key) ? key
        : typed.length === 1 ? typed[0]!.key : key
      if (!matches(value, record.values[fieldKey])) {
        throw new CrmRecordError(409, 'CRM_RECONCILIATION_MISMATCH')
      }
    }
  }
  const needsAffiliation = row.kind === 'person' && Boolean(row.businessRecordId) && !row.providerRecordId
  const changed = await prisma.commsCrmMessageSuggestion.updateMany({ where: {
    id: row.id, status: 'unknown', providerRecordId: row.providerRecordId,
  }, data: { status: needsAffiliation ? 'open' : 'created',
    providerRecordId: needsAffiliation ? recordId : row.providerRecordId ?? recordId,
    continuation: null, continuationStage: null,
    decidedByUserId: actor.actor.actorId, decidedAt: new Date() } })
  if (changed.count !== 1) throw new CrmRecordError(409, 'CRM_SUGGESTION_CHANGED')
  return prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: row.id } })
}
