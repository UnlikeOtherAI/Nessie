import type { McpToolResult } from '@nessie/mcp-client'
import { z } from 'zod'
import type { DeepCrmHumanCall } from '@nessie/mcp-manage'
import { CrmRecordError, type CrmProviderMutation, type CrmProviderCreateAdmission } from './provider.js'

export const deepCrmPayload = (result: McpToolResult, createAdmission = false): unknown => {
  if (result.isError) {
    const parsed = z.object({ code: z.string() }).safeParse(result.structuredContent)
    const code = parsed.success ? parsed.data.code : ''
    if (createAdmission && ['TOOL_NOT_FOUND', 'UNKNOWN_TOOL', 'METHOD_NOT_FOUND'].includes(code))
      throw new CrmRecordError(409, 'CRM_CREATE_ADMISSION_UNSUPPORTED')
    if (code === 'DUPLICATE_FOUND') throw new CrmRecordError(409, 'CRM_DUPLICATE_FOUND')
    if (code === 'DELETE_RESTRICTED') throw new CrmRecordError(409, 'CRM_DELETE_RESTRICTED')
    if (code === 'RESTORE_CONFLICT') throw new CrmRecordError(409, 'CRM_RESTORE_CONFLICT')
    // A definition or metadata conflict, never a stale record version.
    if (code === 'SCHEMA_CONFLICT') throw new CrmRecordError(409, 'CRM_SCHEMA_CONFLICT')
    const status = ['NOT_FOUND', 'MERGED', 'UNKNOWN_OBJECT_TYPE'].includes(code) ? 404
      : ['POLICY_DENIED', 'ACCESS_DENIED', 'ROLE_REQUIRED'].includes(code) ? 403
        : code === 'VERSION_CONFLICT' ? 409
          : ['VALIDATION_FAILED', 'UNKNOWN_ATTRIBUTE'].includes(code) ? 400 : 502
    throw new CrmRecordError(status, status === 404 ? 'CRM_RECORD_NOT_FOUND'
      : status === 403 ? 'CRM_UNAUTHORIZED' : status === 409 ? 'CRM_RECORD_CHANGED'
        : status === 400 ? 'CRM_FIELD_VALUE_INVALID' : 'CRM_UPSTREAM_ERROR')
  }
  return result.structuredContent
}

const CreateAdmission = z.object({
  object_type_id: z.string().uuid(),
  schema_version: z.number().int().nonnegative(),
  create: z.enum(['allowed', 'approval_required', 'denied']),
  observed_at: z.string().datetime({ offset: true }),
}).strict()

/** Uses the same signed human call and payload classifier as all canonical CRM reads.
 * Approval/elicitation errors cannot stand in for a complete object-bound policy observation.
 */
export const deepCrmCreateAdmission = async (call: DeepCrmHumanCall,
  objectType: string): Promise<CrmProviderCreateAdmission> => {
  const result = await call('crm_record_create_admission', { object_type: objectType })
  if (result.resultType === 'input_required') throw new CrmRecordError(503, 'CRM_CREATE_ADMISSION_UNAVAILABLE')
  const value = CreateAdmission.parse(deepCrmPayload(result, true))
  return { objectId: value.object_type_id, schemaVersion: value.schema_version,
    create: value.create, observedAt: value.observed_at }
}

/** One native result/approval boundary for record, definition and relation writes. */
export const deepCrmMutation = (call: DeepCrmHumanCall) => async (
  tool: string, args: Record<string, unknown>, continuation?: Parameters<DeepCrmHumanCall>[2],
): Promise<CrmProviderMutation> => {
  const result = await call(tool, args, continuation)
  if (result.resultType === 'input_required') {
    const request = result.inputRequests?.confirm
    if (!request || Object.keys(result.inputRequests ?? {}).length !== 1) return { state: 'approval_required' }
    const parsed = z.object({ message: z.string(), requestedSchema: z.object({
      type: z.literal('object'), properties: z.object({ confirmed: z.object({ type: z.literal('boolean') }) }).strict(),
      required: z.tuple([z.literal('confirmed')]),
    }) }).safeParse(request.params)
    if (!parsed.success || !result.requestState) return { state: 'approval_required' }
    return { state: 'confirmation', message: parsed.data.message, tool, args, requestState: result.requestState }
  }
  const refused = z.object({ code: z.literal('APPROVAL_REQUIRED') }).safeParse(result.structuredContent)
  if (result.isError && refused.success) return { state: 'approval_required' }
  const value = deepCrmPayload(result)
  if (tool === 'crm_record_create') {
    const created = z.object({ record: z.object({ id: z.string(), object_type: z.string() }) }).parse(value)
    if (created.record.object_type !== args.object_type) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
    return { state: 'done', recordId: created.record.id }
  }
  if (tool === 'crm_record_delete') {
    z.object({ deleted: z.literal(true) }).parse(value)
  }
  if (tool === 'crm_record_restore') {
    const restored = z.object({ record: z.object({ id: z.string(), deleted_at: z.null().optional() }) }).parse(value)
    if (restored.record.id !== args.id) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
  }
  if (tool === 'crm_object_type_define') {
    const created = z.object({ id: z.string(), slug: z.string() }).parse(value)
    if (created.slug !== args.slug) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
    return { state: 'done', objectId: created.id }
  }
  return { state: 'done' }
}
