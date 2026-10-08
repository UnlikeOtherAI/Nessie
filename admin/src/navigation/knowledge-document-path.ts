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
