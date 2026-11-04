import { appDocumentPath } from './team-path'

/** Stable, selected-team link; opening it still requires the recipient's existing access. */
export const pageLink = (spaceId: string, pageId: string, folder: boolean): string => {
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const base = `${origin}${appDocumentPath(`/knowledge-base/spaces/${encodeURIComponent(spaceId)}`)}`
  return `${base}?${folder ? 'folder' : 'pageId'}=${encodeURIComponent(pageId)}`
}
