/** Uploaded ticket documents settle through the existing Knowledge route. */
export const createTaskDocumentsFixture = (
  taskId: string,
  calls: { body?: unknown; method: string; path: string }[],
  longTitle = false,
  empty = false,
  legacyFolder = false,
  legacyTitle = 'Ticket documents',
) => {
  const documents = [
    { id: '70000000-0000-4000-8000-000000000001', kind: 'note', spaceId: '70000000-0000-4000-8000-000000000009',
      status: 'draft', title: 'Profiling notes' },
  ]
  if (empty) documents.splice(0)
  if (legacyFolder) documents.push({
    id: '70000000-0000-4000-8000-000000000080', kind: 'folder', status: 'published',
    spaceId: '70000000-0000-4000-8000-000000000009', title: legacyTitle,
  })
  if (longTitle) documents.push({ ...documents[0]!,
    id: '70000000-0000-4000-8000-000000000002', status: 'published',
    title: 'Statistics exports: returned vouchers and deposits — September reconciliation, '
      + 'verification checklist and published delivery evidence',
  })
  const uploaded = (page: typeof documents[number]) => {
    documents.push(page)
    calls.push({ method: 'POST', path: `/api/knowledge-base/tasks/${taskId}/files`, body: { title: page.title } })
  }
  const handlesMutation = (path: string) => path === `/api/knowledge-base/tasks/${taskId}/pages`
    || /^\/api\/knowledge-base\/projects\/[^/]+\/documents$/.test(path)
    || /^\/api\/knowledge-base\/spaces\/[^/]+\/spreadsheets$/.test(path)
  const mutate = (path: string, body?: Record<string, unknown>) => {
    const spaceId = '70000000-0000-4000-8000-000000000009'
    if (path.endsWith('/documents')) return { id: spaceId }
    const spreadsheet = body?.kind === 'spreadsheet' || path.endsWith('/spreadsheets')
    const created = { id: crypto.randomUUID(), kind: spreadsheet ? 'spreadsheet' : 'document',
      spaceId, title: String(body?.title), status: spreadsheet ? 'published' : 'draft' }
    documents.push(created)
    return created
  }
  return { handlesMutation, mutate, get: () => structuredClone(documents), uploaded,
    copied: (page: typeof documents[number]) => { documents.push(page) } }
}
