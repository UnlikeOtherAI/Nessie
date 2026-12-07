import { enqueueQueueJob } from '@nessie/db'
import { stageSpreadsheetImport } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

export const SPREADSHEET_IMPORT_TOPIC = 'spreadsheet.import'

export const enqueueSpreadsheetImport = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  staged: { page: { id: string }; attachmentId: string },
  filename: string,
): Promise<void> => {
  await enqueueQueueJob(prisma, {
    idempotencyKey: `sheet-import:${staged.page.id}:${staged.attachmentId}`,
    topic: SPREADSHEET_IMPORT_TOPIC,
    payload: {
      organizationId: actorContext.tenant.organizationId,
      pageId: staged.page.id,
      attachmentId: staged.attachmentId,
      filename,
      actorId: actorContext.actor.actorId,
      actorType: actorContext.actor.actorType === 'agent' ? 'agent' : 'user',
    },
  })
}


/** Stage the upload and hand parsing to the worker for both UI and paired MCP. */
export const importSpreadsheetUpload = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  service: Parameters<typeof stageSpreadsheetImport>[0],
  input: Parameters<typeof stageSpreadsheetImport>[1],
) => {
  const staged = await stageSpreadsheetImport(service, input)
  await enqueueSpreadsheetImport(prisma, actor, staged, input.filename)
  return staged
}
