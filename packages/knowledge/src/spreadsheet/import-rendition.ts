import { Readable } from 'node:stream'
import type { LedgerAttribution } from '@nessie/runtime'
import { lockSpreadsheetPage } from './head.js'
import { SPREADSHEET_ICALC_MIME } from './snapshot.js'
import type { SpreadsheetServiceDeps, SpreadsheetWriteActor } from './deps.js'

class RenditionExists extends Error {}

export const hasImportEngineRendition = async (deps: SpreadsheetServiceDeps, input: {
  organizationId: string; pageId: string; versionId: string
}): Promise<boolean> => Boolean(await deps.prisma.attachment.findFirst({ where: {
  organizationId: input.organizationId, knowledgePageId: input.pageId, mime: SPREADSHEET_ICALC_MIME,
  filename: { endsWith: `@${input.versionId}.icalc` },
}, select: { id: true } }))

/** A failed optional engine rendition is retryable without replaying the committed import. */
export const ensureImportEngineRendition = async (deps: SpreadsheetServiceDeps, input: {
  organizationId: string; pageId: string; versionId: string; bytes: Buffer
  actor: SpreadsheetWriteActor; attribution: LedgerAttribution
}): Promise<void> => {
  if (await hasImportEngineRendition(deps, input)) return
  try {
    await deps.fileService.store({ organizationId: input.organizationId, attribution: input.attribution,
      uploaderId: input.actor.type === 'user' ? input.actor.id : null,
      knowledgePageId: input.pageId, filename: `spreadsheet@${input.versionId}.icalc`,
      mime: SPREADSHEET_ICALC_MIME, body: Readable.from([input.bytes]),
      onStored: async (tx, attachment) => {
        await lockSpreadsheetPage(tx as never, input.pageId)
        const exists = await tx.attachment.count({ where: {
          knowledgePageId: input.pageId, organizationId: input.organizationId, mime: SPREADSHEET_ICALC_MIME,
          filename: { endsWith: `@${input.versionId}.icalc` }, id: { not: attachment.id },
        } })
        if (exists) throw new RenditionExists()
        await tx.knowledgePageVersion.findFirstOrThrow({ where: { id: input.versionId, pageId: input.pageId,
          page: { organizationId: input.organizationId, deletedAt: null, status: { not: 'archived' } } }, select: { id: true } })
      },
    })
  } catch (error) {
    if (!(error instanceof RenditionExists)) throw error
  }
}
