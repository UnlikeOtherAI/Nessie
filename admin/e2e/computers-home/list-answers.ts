/** Fail the page read once, independently of the count of computers the viewer owns. */
export const createListAnswer = (mode: string | null, teamId: string, ownerUserId: string) => {
  if (mode !== 'retry' && mode !== 'empty') return null
  const id = '11111111-0000-4000-8000-000000000001'
  const timestamp = '2026-10-01T00:00:00.000Z'
  let refused = false
  return (path: string, params: URLSearchParams): Response => {
    if (path === '/api/v1/executors') {
      if (!refused && !params.has('ownership')) {
        refused = true
        return Response.json({ error: { code: 'BAD_REQUEST', message: 'List unavailable' } }, { status: 400 })
      }
      const older = params.get('cursor') === 'older'
      const data = mode === 'empty' ? [] : [{
        id, label: older ? 'Archive Mac' : 'Studio Mac', pairedByViewer: true, profiles: ['workspace_sandbox'],
        scope: { kind: 'private', organizationId: 'aaaaaaaa-0000-4000-8000-000000000001' },
        status: 'online', viewerAccess: { kind: 'owner' }, authorizationRevision: 1,
        createdAt: timestamp, updatedAt: timestamp,
      }]
      const meta = {
        total: older ? 26 : data.length, hasMore: false, prevCursor: older ? 'newer' : null, nextCursor: null,
      }
      return Response.json({ data, meta })
    }
    if (path === `/api/v1/executors/${id}/sharing`) {
      return Response.json({ data: { executorId: id, teamId, ownerUserId, everyone: false,
        people: [], projects: [], availablePeople: [], availableProjects: [] } })
    }
    if (path === '/api/v1/executors/folder-sync') return Response.json({ data: { computers: [] } })
    if (path === '/api/v1/executors/executor-sessions'
      || path === '/api/v1/executors/executor-workspace-reviews/mine') {
      return Response.json({ data: [] })
    }
    return Response.json({ error: { code: 'NOT_FOUND', message: 'Unknown fixture read' } }, { status: 404 })
  }
}
