import { TaskTypeRecordSchema } from '@nessie/schemas'
import { board, createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

/** Real board header with its type-filter and managed-source conditions. */
export const createBoardHeaderFixture = ({ types = true, managed = false } = {}) => {
  const fallback = createReadCacheFixtures({ navigationStyle: 'classic' })
  const current = { ...board, managedSourceId: managed ? '71000000-0000-4000-8000-000000000777' : null }
  const type = TaskTypeRecordSchema.parse({ id: '71000000-0000-4000-8000-000000000778',
    boardId: board.id, name: 'Delivery', systemNameKey: null, role: 'standard',
    color: '#7c3aed', icon: 'task', position: 0, taskCount: 1 })
  return {
    path: `/projects/${ids.project}/board?board=${ids.board}`,
    respond: async (route, request = route.request()) => {
      const path = new URL(request.url()).pathname
      const json = data => route.fulfill({ json: { data } })
      if (path === `/api/v1/tasks/projects/${ids.project}/boards`) return json([current])
      if (path === `/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/types`) return json({ types: types ? [type] : [] })
      return fallback.respond(route)
    },
  }
}
