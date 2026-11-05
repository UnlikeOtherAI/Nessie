import { CrmObjectSchema, CrmRecordDetailSchema, ClientsCrmRecordWriteInputSchema,
  ClientsCrmSchemaWriteInputSchema, decodeCrmRevisionFields, type CommsContactAgentRequest } from '@nessie/schemas'
import type { CrmWriteDisclosureCall } from './crm-write-disclosure.js'

/** Resolve labels and revisions through the canonical read grant, never model-provided descriptions. */
export const loadCrmWriteTarget = async (call: CrmWriteDisclosureCall,
  execute: (request: CommsContactAgentRequest) => Promise<unknown>) => {
  const input = call.toolName === 'clients_crm_record_write'
    ? ClientsCrmRecordWriteInputSchema.parse(call.args) : ClientsCrmSchemaWriteInputSchema.parse(call.args)
  if (!('object' in input)) throw new Error('This CRM operation has no structured target.')
  const read = input.action === 'update' ? { action: 'get' as const, record: input.object }
    : { action: 'schema' as const, object: input.object }
  const result = await execute({ agentId: call.agentId, runId: call.runId,
    actorContext: { ...call.actorContext, actionContext: { ...call.actorContext.actionContext,
      toolId: 'clients_crm_read' } },
    action: { operation: 'client_management', management: { tool: 'clients_crm_read', input: read } } })
  const detail = input.action === 'update' ? CrmRecordDetailSchema.parse(result) : null
  const schema = detail?.schema ?? CrmObjectSchema.parse(result)
  const versions = decodeCrmRevisionFields('record' in input ? input.record
    : 'field' in input ? input.field : input.archive)
  if (schema.teamId !== call.teamId || schema.provider !== 'deepcrm' || schema.kind !== input.object.kind
    || schema.authorityVersion !== versions.authorityVersion || schema.schemaVersion !== versions.schemaVersion
    || input.object.objectId !== undefined && schema.objectId !== input.object.objectId
    || input.action === 'update' && (detail?.record.id !== input.object.recordId
      || detail.record.version !== decodeCrmRevisionFields(input.record).version))
    throw new Error('The CRM target changed.')
  const keys = new Set('record' in input ? Object.keys(input.record.values)
    : 'field' in input ? [input.field.field.key] : [input.fieldKey])
  return { schema: { ...schema, fields: schema.fields.filter(field => keys.has(field.key)) },
    ...(detail ? { record: { id: detail.record.id, displayName: detail.record.displayName,
    version: detail.record.version } } : {}) }
}
