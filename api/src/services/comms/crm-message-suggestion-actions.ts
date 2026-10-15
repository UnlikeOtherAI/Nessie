import type { CommsCrmMessageSuggestion, Prisma } from '@prisma/client'
import { ClientProfileMappingSchema, type AuthorizedActionContext,
  type CrmObject } from '@nessie/schemas'

import { CrmRecordError } from './crm-records/provider.js'
import type { SuggestionCrmService } from './crm-message-suggestions.js'

type DecisionResult =
  | { state: 'done'; row: CommsCrmMessageSuggestion }
  | { state: 'confirmation'; row: CommsCrmMessageSuggestion; message: string; continuation: string }

const scopeFor = (row: CommsCrmMessageSuggestion, provider: 'deepcrm' | 'hubspot',
  mapping: ReturnType<typeof ClientProfileMappingSchema.safeParse>) => {
  const role = row.kind === 'business' ? 'business' : row.kind === 'location' ? 'location' : 'person'
  const mapped = mapping.success ? mapping.data.objects[role] : undefined
  return { provider, teamId: row.teamId,
    kind: role === 'business' ? 'businesses' as const : role === 'person' ? 'contacts' as const
      : 'objects' as const, ...(mapped ? { objectId: mapped } : {}) }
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
    const field = schema.fields.find((item) => item.key === key && !item.readOnly)
    if (!field) continue
    output[key] = field.multiple && !Array.isArray(value) ? [value] : value
  }
  // CRM adapters reject every missing required field or invalid composite.
  return output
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

/** A successful person creation continues into its explicitly evidenced employment. */
const finishPerson = async (prisma: Prisma.TransactionClient, crm: SuggestionCrmService,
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
      data: { continuation: created.continuation, continuationStage: 'affiliation' } })
    return { state: 'confirmation', row: pending, message: created.message,
      continuation: created.continuation }
  }
  if (created.state !== 'done') throw new CrmRecordError(409, 'CRM_AFFILIATION_INCOMPLETE')
  return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
    data: { status: 'created', continuation: null, continuationStage: null,
      decidedByUserId: actor.actor.actorId, decidedAt: new Date() } }) }
}

/** CRM writes remain on the existing human, schema, revision and confirmation path. */
export const createSuggestionRecord = async (prisma: Prisma.TransactionClient, crm: SuggestionCrmService,
  actor: AuthorizedActionContext, row: CommsCrmMessageSuggestion): Promise<DecisionResult> => {
  const authority = await prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
    organizationId: row.organizationId, teamId: row.teamId } } })
  if (!authority) throw new CrmRecordError(409, 'CRM_NOT_CONFIGURED')
  const mapping = ClientProfileMappingSchema.safeParse(authority.profileModel)
  const scope = scopeFor(row, authority.provider, mapping)
  if (row.continuation) throw new CrmRecordError(409, 'CRM_CONFIRMATION_PENDING')
  if (row.providerRecordId && row.kind === 'person') {
    return finishPerson(prisma, crm, actor, row, authority.provider, mapping, row.providerRecordId)
  }
  const schema = await crm.schema(actor, scope)
  const result = await crm.write(actor, scope, { operation: 'create',
    authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
    values: writeValues(row, schema) })
  if (result.state === 'confirmation') {
    const pending = await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { continuation: result.continuation, continuationStage: 'record' } })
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

export const confirmSuggestionRecord = async (prisma: Prisma.TransactionClient, crm: SuggestionCrmService,
  actor: AuthorizedActionContext, row: CommsCrmMessageSuggestion,
  continuation: string): Promise<DecisionResult> => {
  if (!row.continuation || row.continuation !== continuation || !row.continuationStage) {
    throw new CrmRecordError(409, 'CRM_CONFIRMATION_CHANGED')
  }
  const authority = await prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
    organizationId: row.organizationId, teamId: row.teamId } } })
  if (!authority) throw new CrmRecordError(409, 'CRM_NOT_CONFIGURED')
  const mapping = ClientProfileMappingSchema.safeParse(authority.profileModel)
  const scope = row.continuationStage === 'affiliation' && mapping.success && mapping.data.objects.affiliation
    ? { provider: authority.provider, teamId: row.teamId, kind: 'objects' as const,
      objectId: mapping.data.objects.affiliation }
    : scopeFor(row, authority.provider, mapping)
  const result = await crm.confirm(actor, scope, continuation)
  if (result.state === 'confirmation') {
    const pending = await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { continuation: result.continuation } })
    return { state: 'confirmation', row: pending, message: result.message,
      continuation: result.continuation }
  }
  if (result.state !== 'done') throw new CrmRecordError(409, 'CRM_CREATE_INCOMPLETE')
  if (row.continuationStage === 'affiliation') {
    return { state: 'done', row: await prisma.commsCrmMessageSuggestion.update({ where: { id: row.id },
      data: { status: 'created', continuation: null, continuationStage: null,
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
