import { z } from 'zod'
import { CrmMutationResultSchema, CrmRecordWriteSchema, type CrmObject } from '@nessie/schemas'
import { draftKey, useDraft } from '../../../../navigation/useDraft'

// The attempt is persisted before dispatch, so a remount can only replay its exact body.
const CreateBody = CrmRecordWriteSchema.extend({ idempotencyKey: z.string().uuid() })
const CreateDraft = z.object({ values: z.record(z.unknown()), attempt: z.object({
  body: CreateBody,
  result: CrmMutationResultSchema.nullable(),
  reconcile: z.boolean().default(true),
}).strict().nullable() }).strict()
export type CrmCreateDraft = z.infer<typeof CreateDraft>

export const useCrmCreateDraft = (identity: string, schema: CrmObject,
  initialValues: Record<string, unknown> = {}, context = 'global') => useDraft<CrmCreateDraft>(
  draftKey('client-record',
    `${identity}:${schema.provider}:${schema.teamId}:${schema.kind}:${schema.authorityId}:${schema.objectId}:new:${context}`),
  {
    initial: { values: initialValues, attempt: null },
    isEmpty: (value) => value.attempt === null && Object.keys(value.values).length === 0,
    revive: (stored) => {
      const parsed = CreateDraft.safeParse(stored)
      if (!parsed.success) return null
      // Pending attempts retain their original schema/body even if the live schema changes.
      if (parsed.data.attempt) return { ...parsed.data, values: parsed.data.attempt.body.values }
      return Object.keys(parsed.data.values).every((key) =>
        schema.fields.some((field) => field.key === key && !field.readOnly)) ? parsed.data : null
    },
  },
)
