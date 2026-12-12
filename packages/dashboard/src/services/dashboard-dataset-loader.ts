import type { FileService } from '@nessie/runtime'
import { DASHBOARD_MAX_DATASET_BYTES } from '@nessie/schemas'

/**
 * Reads a stored dataset blob back through the FileService chokepoint.
 *
 * The size cap is applied again on read: the blob was capped when written, but
 * this is the boundary where bytes become a parsed object in the API process,
 * and a stored file is untrusted input like any other.
 */
export const createDashboardDatasetLoader = (
  fileService: FileService,
  organizationId: string,
) => async (attachmentId: string): Promise<unknown> => {
  const opened = await fileService.openStream(attachmentId, organizationId)
  if (!opened) return null

  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of opened.stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    total += buffer.byteLength
    if (total > DASHBOARD_MAX_DATASET_BYTES) {
      opened.stream.destroy()
      throw new Error('stored dataset exceeds the size cap')
    }
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
