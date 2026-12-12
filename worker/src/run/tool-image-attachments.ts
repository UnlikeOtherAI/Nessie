import { Prisma } from '@prisma/client'
import type { StoreFileInput } from '@nessie/runtime'

/** Link a presented tool image to the exact run that may later render its bytes. */
export const reserveRunToolImageAttachment = (
  input: { organizationId: string; runId: string; toolCallId: string },
): NonNullable<StoreFileInput['admit']> => async (tx, attachmentId) => {
  const runsJson = JSON.stringify([{
    runId: input.runId,
    toolCallId: input.toolCallId,
    createdAt: new Date().toISOString(),
  }])
  await tx.$executeRaw(Prisma.sql`INSERT INTO tool_image_attachments
    (attachment_id, organization_id, tool_call_id, runs, run_ids)
    VALUES (${attachmentId}::uuid, ${input.organizationId}::uuid, ${input.toolCallId}, ${runsJson}::jsonb, ARRAY[${input.runId}::uuid])`)
}

/** Grant a newly authorized continuation run access to an existing stored image. */
export const linkExistingRunToolImageAttachment = async (
  tx: Prisma.TransactionClient,
  input: { attachmentId: string; organizationId: string; runId: string; toolCallId: string },
): Promise<void> => {
  const entryJson = JSON.stringify([{
    runId: input.runId,
    toolCallId: input.toolCallId,
    createdAt: new Date().toISOString(),
  }])
  const updated = await tx.$executeRaw(Prisma.sql`
    UPDATE tool_image_attachments
    SET runs = CASE
          WHEN ${input.runId}::uuid = ANY(run_ids) THEN runs
          ELSE runs || ${entryJson}::jsonb
        END,
        run_ids = CASE
          WHEN ${input.runId}::uuid = ANY(run_ids) THEN run_ids
          ELSE array_append(run_ids, ${input.runId}::uuid)
        END
    WHERE attachment_id = ${input.attachmentId}::uuid
      AND organization_id = ${input.organizationId}::uuid
  `)
  if (updated === 0) {
    throw new Error('The browser image is no longer available.')
  }
}
