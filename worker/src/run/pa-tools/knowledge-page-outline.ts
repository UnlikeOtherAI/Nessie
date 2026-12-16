import type { KnowledgePageRecord, KnowledgePageTreeNode } from '@nessie/knowledge'
import { formatNessieResourceLink } from '../nessie-resource-link.js'

// A published-only projection deliberately hides mutable draft titles. An empty
// published body still has a readable page, but no caption to use as its link.
export const knowledgePageCaption = (page: Pick<KnowledgePageRecord, 'title' | 'publishedReadOnly'>): string =>
  page.publishedReadOnly && !page.title.trim() ? 'Untitled published page' : page.title

// Renders a page tree as an indented outline, depth-first, following the
// provider's own ordering (parentPageId, then position, then title) for
// sibling order at every level.
export const renderPageTree = (nodes: KnowledgePageTreeNode[], spaceId: string): string => {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const roots = nodes.filter((node) => !node.parentPageId || !byId.has(node.parentPageId))
  const lines: string[] = []
  const walk = (node: KnowledgePageTreeNode, depth: number): void => {
    lines.push(`${'  '.repeat(depth)}- `
      + `${formatNessieResourceLink({ kind: 'document', id: node.id, name: knowledgePageCaption(node), spaceId })} `
      + `(pageId=${node.id}, kind=${node.kind}, status=${node.status}, `
      + `publishedVersionId=${node.publishedVersionId ?? 'none'})`)
    for (const childId of node.childPageIds) {
      const child = byId.get(childId)
      if (child) walk(child, depth + 1)
    }
  }
  for (const root of roots) walk(root, 0)
  return lines.join('\n')
}
