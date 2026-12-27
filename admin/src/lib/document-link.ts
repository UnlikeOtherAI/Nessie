import { appDocumentPath } from './team-path'

/** Stable, selected-team link; opening it still requires the recipient's existing access. */
export const pageLink = (spaceId: string, pageId: string, folder: boolean): string => {
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const base = `${origin}${appDocumentPath(`/knowledge-base/spaces/${encodeURIComponent(spaceId)}`)}`
  return `${base}?${folder ? 'folder' : 'pageId'}=${encodeURIComponent(pageId)}`
}

/** Some browser contexts omit the clipboard API, others reject its write. */
export const copyDocumentLink = async (spaceId: string, pageId: string, folder: boolean): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(pageLink(spaceId, pageId, folder))
    return true
  } catch {
    return false
  }
}
