export const createFixtureBoard = (BOARD: string, PROJECT: string, COLUMN_TODO: string, COLUMN_DOING: string) => ({
  columns: [
    { boardId: BOARD, category: 'todo' as const, iconEmoji: null as string | null, id: COLUMN_TODO, name: 'To do', position: 0, stateBindings: [], systemNameKey: null },
    { boardId: BOARD, category: 'in_progress' as const, iconEmoji: null as string | null, id: COLUMN_DOING, name: 'In progress', position: 1, stateBindings: [], systemNameKey: null },
  ],
  filter: {}, iconEmoji: null, id: BOARD, isDefault: true, name: 'Engineering', position: 0,
  projectId: PROJECT, systemNameKey: null,
})

/** Column create/change persistence for Board settings in the dialog harness. */
export const createColumnsFixture = <T extends { id: string; name: string; position: number }>(
  projectId: string,
  boardId: string,
  board: { columns: T[] },
) => ({
  handles: (path: string) => path.startsWith(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/columns`),
  mutate: (method: string, route: string, body?: Record<string, unknown>) => {
    const columnMatch = new RegExp(`^/api/v1/tasks/projects/${projectId}/boards/${boardId}/columns/([^/]+)$`).exec(route)
    if (method === 'PATCH' && columnMatch) {
      board.columns = board.columns.map((column) => column.id === columnMatch[1] ? { ...column, ...body } : column)
      return board.columns.find((column) => column.id === columnMatch[1])
    }
    if (method === 'POST' && route === `/api/v1/tasks/projects/${projectId}/boards/${boardId}/columns`) {
      const column = { ...board.columns[0]!, ...body,
        id: `10000000-0000-4000-8000-${String(board.columns.length + 20).padStart(12, '0')}`,
        position: board.columns.length,
      }
      board.columns.push(column)
      return column
    }
    return null
  },
})
