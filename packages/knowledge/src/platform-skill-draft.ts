import type { PlatformSkillPage, PlatformSkillVersion, Prisma } from '@prisma/client'

type Page = PlatformSkillPage & { versions: PlatformSkillVersion[] }

/** The caller holds the bundle lock. Only the current editor's unsealed head is mutable.
 * Recheck release pins even during a rolling upgrade from a writer unaware of activeDraft. */
export async function savePlatformSkillDraft(tx: Prisma.TransactionClient, page: Page, actorId: string,
  body: string, changeComment: string | undefined, restore: boolean) {
  const head = page.versions[0]
  if (!restore && head?.body === body) return
  if (!restore && head?.activeDraft && head.id !== page.publishedVersionId
    && head.authorType === 'user' && head.authorId === actorId) {
    const [pin] = await tx.$queryRaw<{ pinned: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM platform_skill_releases r CROSS JOIN LATERAL jsonb_each(r.documents) AS entry
        WHERE r.skill_id = ${page.skillId}::uuid AND entry.value->>'versionId' = ${head.id}
      ) AS pinned`
    if (pin?.pinned === false) {
      await tx.platformSkillVersion.update({ where: { id: head.id }, data: {
        body, changeComment: changeComment ?? null, createdAt: new Date(),
      } })
      return
    }
  }
  // A change of editor or an explicit restore preserves the previous text as history.
  await tx.platformSkillVersion.updateMany({ where: { pageId: page.id, activeDraft: true },
    data: { activeDraft: false } })
  await tx.platformSkillVersion.create({ data: { pageId: page.id, authorId: actorId, activeDraft: true,
    body, changeComment, versionNumber: (head?.versionNumber ?? 0) + 1 } })
}
