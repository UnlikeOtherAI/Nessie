/** Uploaded ticket documents settle through the existing Knowledge route. */
export const createTaskDocumentsFixture = (
  taskId: string,
  calls: { body?: unknown; method: string; path: string }[],
  longTitle = false,
) => {
  const documents = [
    { id: '70000000-0000-4000-8000-000000000001', kind: 'note', spaceId: '70000000-0000-4000-8000-000000000009',
      status: 'draft', title: 'Profiling notes' },
  ]
  if (longTitle) documents.push({ ...documents[0]!,
    id: '70000000-0000-4000-8000-000000000002', status: 'published',
    title: 'Statistics exports: returned vouchers and deposits — September reconciliation, '
      + 'verification checklist and published delivery evidence',
  })
  const uploaded = (page: typeof documents[number]) => {
    documents.push(page)
    calls.push({ method: 'POST', path: `/api/knowledge-base/tasks/${taskId}/files`, body: { title: page.title } })
  }
  return { get: () => structuredClone(documents), uploaded,
    copied: (page: typeof documents[number]) => { documents.push(page) } }
}
