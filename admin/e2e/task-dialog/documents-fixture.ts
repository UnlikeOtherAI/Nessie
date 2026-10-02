/** Uploaded ticket documents settle through the existing Knowledge route. */
export const createTaskDocumentsFixture = (
  taskId: string,
  calls: { body?: unknown; method: string; path: string }[],
) => {
  const documents = [
    { id: '70000000-0000-4000-8000-000000000001', kind: 'note', spaceId: '70000000-0000-4000-8000-000000000009',
      status: 'draft', title: 'Profiling notes' },
  ]
  const uploaded = (page: typeof documents[number]) => {
    documents.push(page)
    calls.push({ method: 'POST', path: `/api/knowledge-base/tasks/${taskId}/files`, body: { title: page.title } })
  }
  return { get: () => structuredClone(documents), uploaded }
}
