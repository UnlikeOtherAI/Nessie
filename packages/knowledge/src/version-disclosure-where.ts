import type { Prisma } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'

/** A viewer whose scopes decide a basis: a person's or an agent's, never a denied or an autonomous one. */
type ScopedViewer = Exclude<DisclosureViewer, { kind: 'autonomous' } | { kind: 'denied' }>

/** The condition under which one version carries a basis this viewer cannot satisfy. */
const unreadableVersion = (viewer: ScopedViewer): Prisma.KnowledgePageVersionWhereInput => {
  const reachable = viewer.scopes.map(scope => ({
    scopeId: scope.scopeId,
    scopeType: scope.scopeType,
  }))
  const channels = viewer.scopes.filter(scope => scope.scopeType === 'channel').map(scope => scope.scopeId)
  return {
    OR: [
      { disclosureSources: { some: { sourceChannelId: { notIn: channels } } } },
      { basisScopes: { some: { NOT: { OR: reachable } } } },
    ],
  }
}

/**
 * Conservative query-time companion to `canReadKnowledgePageVersion`.
 *
 * Page cards expose title and summary before a caller can choose an individual
 * version, so every retained version must be readable here. This intentionally
 * hides a page with an unreadable historical version until annotations and
 * metadata are version-bound; it keeps cursors and counts from advertising a
 * row the post-read gate would remove.
 */
export const readableKnowledgePageVersionsWhere = (
  viewer: DisclosureViewer | undefined,
): Prisma.KnowledgePageWhereInput => {
  if (!viewer) return {}
  if (viewer.kind === 'denied') return { id: { in: [] } }
  if (viewer.kind === 'autonomous') {
    return {
      versions: {
        none: {
          OR: [
            { basisScopes: { some: {} } },
            { disclosureSources: { some: {} } },
          ],
        },
      },
    }
  }
  return { versions: { none: unreadableVersion(viewer) } }
}

/**
 * The version half of the same gate, for a list that pages over versions
 * themselves (a document's history): the version a reader may read, asked in
 * the query so an unreadable one takes no slot and moves no cursor. It is the
 * condition `readableKnowledgePageVersionsWhere` holds a page to, negated per
 * version; `canReadKnowledgePageVersion` stays the predicate a read answers.
 */
export const readableKnowledgeVersionWhere = (
  viewer: DisclosureViewer | undefined,
): Prisma.KnowledgePageVersionWhereInput => {
  if (!viewer) return {}
  if (viewer.kind === 'denied') return { id: { in: [] } }
  if (viewer.kind === 'autonomous') {
    return { AND: [{ basisScopes: { none: {} } }, { disclosureSources: { none: {} } }] }
  }
  return { NOT: unreadableVersion(viewer) }
}
