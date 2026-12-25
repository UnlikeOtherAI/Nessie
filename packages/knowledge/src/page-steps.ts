import type { PrismaClient } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import type { PageSteps } from '@nessie/schemas'
import { currentVersionOrder } from './version-order.js'
import { readableKnowledgeVersionWhere } from './version-disclosure-where.js'

/** How far back Undo reaches. */
const STEPS_READ = 200

type SavedStep = { content: string; id: string; note: string | null }

/**
 * Undo and Redo for a designed page, worked out from what was saved.
 *
 * Going back is itself a save: it writes the older content again as the
 * newest one. So the saves, oldest first, are replayed as an editor's undo
 * history. Content that is on the history already was gone back to, and moves
 * the place on it; anything new is written after that place, and what stood
 * there to be made again is given up.
 */
export const stepsFrom = (saves: readonly SavedStep[]): PageSteps => {
  let history: SavedStep[] = []
  let at = -1
  for (const save of saves) {
    const known = history.findIndex((step) => step.content === save.content)
    if (known >= 0) {
      at = known
      continue
    }
    history = [...history.slice(0, at + 1), save]
    at = history.length - 1
  }
  const here = history[at]
  const before = history[at - 1]
  const after = history[at + 1]
  return {
    undo: here && before ? { note: here.note, versionId: before.id } : null,
    redo: after ? { note: after.note, versionId: after.id } : null,
  }
}

/** The steps this viewer may go to. Content they may not read is not a step for them. */
export const readPageSteps = async (
  prisma: PrismaClient,
  input: { disclosureViewer: DisclosureViewer | null; organizationId: string; pageId: string },
): Promise<PageSteps> => {
  const saved = await prisma.knowledgePageVersion.findMany({
    where: {
      pageId: input.pageId,
      page: { organizationId: input.organizationId, deletedAt: null },
      ...readableKnowledgeVersionWhere(input.disclosureViewer ?? undefined),
    },
    orderBy: currentVersionOrder,
    take: STEPS_READ,
    select: { attachmentId: true, changeComment: true, id: true },
  })
  // A wireframe is written in the row itself, and is told apart by its digest rather than read back whole.
  const written = saved.filter((version) => version.attachmentId === null).map((version) => version.id)
  const digests = new Map(written.length ? (await prisma.$queryRaw<{ digest: string | null; id: string }[]>`
    SELECT id::text, md5(body) AS digest FROM knowledge_page_versions
    WHERE page_id = ${input.pageId}::uuid AND id = ANY(${written}::uuid[])
  `).map((row) => [row.id, row.digest]) : [])
  return stepsFrom(saved.reverse().map((version) => ({
    content: version.attachmentId ?? digests.get(version.id) ?? version.id, id: version.id, note: version.changeComment,
  })))
}
