/**
 * Clean document-scoped query parameters when the Docs drill path changes.
 * Legacy deep-link keys (`pageId`, `spaceId`, `folder`) are always stripped
 * once normalized into the path. `versionId`, `wfPackage`, `wfFile`, and
 * `wfFullscreen` belong to the open document or wireframe package and are
 * removed whenever leaving that package (such as deleting an open wireframe
 * or returning to the space root).
 */
export const cleanKnowledgeDocumentSearch = (
  currentSearch: string,
  currentPageId: string | undefined,
  nextPageId: string | undefined,
): string => {
  const search = new URLSearchParams(currentSearch)
  for (const key of ['pageId', 'spaceId', 'folder']) search.delete(key)
  if (currentPageId !== nextPageId) {
    search.delete('versionId')
    search.delete('wfFullscreen')
  }
  const wfPackage = search.get('wfPackage')
  if ((wfPackage && wfPackage !== nextPageId) || (!wfPackage && search.has('wfFile') && currentPageId !== nextPageId)) {
    search.delete('wfPackage')
    search.delete('wfFile')
  }
  return search.toString()
}
