/** Opens "New website" over Documents, for the person's own documents: the Create menu's way in from anywhere. */
export const NEW_WEBSITE_PATH = '/knowledge-base?new=website'

/** Stable ids keep a document address valid when its title changes. */
export const knowledgeDocumentPath = (
  pathname: string,
  spaceId: string,
  path: readonly string[],
): string => {
  const project = /^(\/projects\/[^/]+\/docs)(?:\/|$)/.exec(pathname)
  const agent = /^(\/knowledge-base\/agents\/[^/]+)(?:\/|$)/.exec(pathname)
  const base = project
    ? `${project[1]}/spaces/${encodeURIComponent(spaceId)}`
    : agent?.[1] ?? `/knowledge-base/spaces/${encodeURIComponent(spaceId)}`
  return path.length ? `${base}/items/${path.map(encodeURIComponent).join('/')}` : base
}

export const readKnowledgeDocumentPath = (pathname: string): string[] | null => {
  const match = /\/items\/(.+)$/.exec(pathname)
  if (!match) return null
  try {
    return match[1]!.split('/').map(decodeURIComponent)
  } catch {
    return null
  }
}

/** Item paths are state inside one Docs owner; changing owners is a route swap. */
export const knowledgeDocumentOwnerPath = (pathname: string): string | null => {
  const owner = /^(\/knowledge-base\/(?:spaces|agents)\/[^/]+|\/projects\/[^/]+\/docs\/spaces\/[^/]+)/.exec(pathname)
  if (!owner) return null
  const suffix = pathname.slice(owner[1]!.length)
  const match = suffix === '' || /^\/items\/.+$/.test(suffix)
  return match ? owner[1]! : null
}

/** Retained Knowledge directories never own another route's selected reader. */
export const ownsKnowledgeDocumentStage = (pathname: string): boolean =>
  !/^\/knowledge-base(?:\/|$)/.test(pathname) || knowledgeDocumentOwnerPath(pathname) !== null

/** An in-pane Back pops or replaces the detail so browser Back cannot reopen it. */
export const isKnowledgeAncestorPath = (current: readonly string[], next: readonly string[]): boolean =>
  next.length < current.length && next.every((id, index) => current[index] === id)

/** Both item doorways can open a document without access to its home directory. */
export const knowledgeItemTarget = (pathname: string): { pageId: string; spaceId: string } | undefined => {
  const window = /^\/documents\/([^/]+)\/([^/]+)$/.exec(pathname)
  const spaceId = window?.[1] ?? /^\/knowledge-base\/spaces\/([^/]+)\/items\//.exec(pathname)?.[1]
  const pageId = window?.[2] ?? readKnowledgeDocumentPath(pathname)?.at(-1)
  return spaceId && pageId ? { spaceId, pageId } : undefined
}
