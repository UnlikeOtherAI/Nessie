import { appDocumentPath } from './team-path'

/** Stable, selected-team link. The recipient still needs access to the item. */
export const internalDocumentLink = (path: string): string => {
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  return `${origin}${appDocumentPath(path)}`
}

export const pageLink = (spaceId: string, pageId: string, folder: boolean): string => {
  const base = internalDocumentLink(`/knowledge-base/spaces/${encodeURIComponent(spaceId)}`)
  return `${base}?${folder ? 'folder' : 'pageId'}=${encodeURIComponent(pageId)}`
}

/** Some browser contexts omit the clipboard API, others reject its write. */
export const copyInternalLink = async (link: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(link)
    return true
  } catch {
    return false
  }
}

export const copyDocumentLink = (spaceId: string, pageId: string, folder: boolean): Promise<boolean> =>
  copyInternalLink(pageLink(spaceId, pageId, folder))
