import type { Prisma } from '@prisma/client'
import { canonicalHash, projectWorkbook } from '@nessie/spreadsheet'
import { writeSpreadsheetHead } from './create.js'
import { exportXlsxBytes } from './engine.js'
import { assertEngineMatches, loadHead, lockSpreadsheetPage, modelAtHead } from './head.js'
import { createSpreadsheetModelCache } from './model-cache.js'

/** Copy the current locked workbook, including edits since the last durable version.
 * A fresh head has no source journal, history, collaborators or inference authority.
 */
export const copySpreadsheetHead = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; sourcePageId: string; pageId: string },
) => {
  await lockSpreadsheetPage(tx as never, input.sourcePageId)
  const head = await loadHead(tx as never, input.organizationId, input.sourcePageId)
  assertEngineMatches(head)
  const workbook = await modelAtHead({ cache: createSpreadsheetModelCache() }, tx as never, head)
  await writeSpreadsheetHead(tx, { organizationId: input.organizationId, pageId: input.pageId, workbook })
  await tx.spreadsheetHead.update({
    where: { pageId: input.pageId }, data: { filters: head.filters as Prisma.InputJsonValue },
  })
  return { body: projectWorkbook(workbook.model), sourceContentHash: canonicalHash(workbook.model),
    xlsx: exportXlsxBytes(workbook) }
}
