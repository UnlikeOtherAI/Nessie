import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import type { BoardCardDisplayRecord, BoardEpicDisplayRecord, DashboardLayout, DashboardWidgetKind } from '@nessie/schemas'
import { TaskIdSchema } from '@nessie/schemas'
import { DashboardGrid } from '../../src/components/features/dashboards/DashboardGrid'
import { KanbanBoard } from '../../src/components/features/projects/kanban/KanbanBoard'
import { BoardEpicsProvider } from '../../src/components/features/projects/kanban/board-epics'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { installCanvasBridge } from './bridge'
import { WorkflowPortsFixture } from './workflow-fixture'
import '../../src/styles.css'

const id = (n: number) => `17000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const params = new URLSearchParams(location.search)
const readOnly = params.get('readonly') === '1'
const calls: unknown[] = []
const columns = [
  { id: id(1), name: 'To do', systemNameKey: null, category: 'todo' as const },
  { id: id(2), name: 'Doing', systemNameKey: null, category: 'in_progress' as const },
]
const ticket = (n: number, title: string, epic = false): BoardCardDisplayRecord => ({
  id: id(n), title, purpose: null, detail: null, status: 'inbox', columnId: columns[0]!.id, boardId: id(30),
  projectId: id(31), parentTaskId: null, archivedAt: null, priority: 'medium', labels: [], fieldValues: {},
  attachmentCount: 0, commentCount: 0, assigneeUserId: null, assigneeAgentId: null, externalLink: null,
  type: epic ? { id: id(40), name: 'Epic', systemNameKey: null, role: 'epic', color: '#666666', icon: 'epic' } : null,
} as unknown as BoardCardDisplayRecord)
const initialTasks: BoardCardDisplayRecord[] = params.has('long') ? Array.from({ length: 60 }, (_, index) => ({
  ...ticket(100 + index, `Ticket ${index + 1}`), columnId: columns[index < 30 ? 0 : 1]!.id,
})) : [ticket(10, 'First ticket'), ticket(11, 'Second ticket'), ticket(12, 'Visible epic', true)]
if (params.has('archived')) initialTasks.push(...Array.from({ length: 30 }, (_, index) => ({
  ...ticket(300 + index, `Archived ticket ${index + 1}`), columnId: null, archivedAt: '2026-11-07T00:00:00.000Z',
})))
const initialLayout: DashboardLayout = {
  lg: [{ widgetId: id(20), x: 0, y: 0, w: 4, h: 5 }, { widgetId: id(21), x: 4, y: 0, w: 4, h: 5 }],
  md: [{ widgetId: id(20), x: 0, y: 0, w: 4, h: 5 }, { widgetId: id(21), x: 4, y: 0, w: 4, h: 5 }],
  sm: [{ widgetId: id(20), x: 0, y: 0, w: 4, h: 5 }, { widgetId: id(21), x: 0, y: 5, w: 4, h: 5 }],
}
const Fixture = () => {
  const [layout, setLayout] = useState(initialLayout)
  const [tasks, setTasks] = useState(initialTasks)
  const client = {
    get: async () => [],
    post: async (path: string, body: { parentTaskId?: string | null }) => {
      calls.push({ path, body })
      const taskId = path.split('/')[3]
      if (path.endsWith('/group')) {
        const parentTaskId = body.parentTaskId == null ? null : TaskIdSchema.parse(body.parentTaskId)
        setTasks((current) => current.map((task) => task.id === taskId ? { ...task, parentTaskId } : task))
      }
      return { projectId: id(31), previousParentTaskId: null }
    },
  } as unknown as ApiClient
  Object.assign(window, { __canvasFixture: { calls, tasks, layout } })
  const epics = tasks.filter((task) => task.type?.role === 'epic').map((task) => ({
    ...task, progress: { total: tasks.filter((child) => child.parentTaskId === task.id).length, done: 0 },
  } as unknown as BoardEpicDisplayRecord))
  return <ApiClientProvider client={client}><main className="h-screen p-4" data-ready="true">
    {params.get('surface') === 'dashboard' ? <DashboardGrid layout={layout}
      widgetKinds={new Map<string, DashboardWidgetKind>([[id(20), 'stat'], [id(21), 'stat']])} editable={!readOnly}
      onLayoutChange={(next) => { calls.push({ kind: 'change', layout: next }); setLayout(next) }}
      onLayoutCommit={(next) => { calls.push({ kind: 'commit', layout: next }); setLayout(next) }}>
      {[20, 21].map((n) => <div key={id(n)} data-dashboard-widget-id={id(n)} className="admin-card p-4">
        <h3 data-dashboard-widget-title>{n === 20 ? 'First widget' : 'Second widget'}</h3>
        <div className="dashboard-widget-handle h-6">Widget handle</div>
      </div>)}
    </DashboardGrid> : <BoardEpicsProvider epics={epics}><KanbanBoard tasks={tasks} orderedTasks={tasks}
      columns={columns} boardId={id(30)} readOnly={readOnly} showArchived={params.has('archived')} showProject={false} projectNameById={{}}
      managedSourceId={params.has('managed') ? 'fixture-managed-source' : undefined}
      onOpenTask={({ id: taskId }) => { calls.push({ kind: 'open', taskId }) }} onMoveTask={(taskId, columnId, position) => {
        calls.push({ kind: 'move', taskId, columnId, position })
        setTasks((current) => {
          const task = current.find((candidate) => candidate.id === taskId)
          if (!task) return current
          const rest = current.filter((candidate) => candidate.id !== taskId)
          const destination = rest.filter((candidate) => candidate.columnId === columnId)
          const before = destination[position]
          const index = before ? rest.indexOf(before) : rest.length
          return [...rest.slice(0, index), { ...task, columnId }, ...rest.slice(index)]
        })
      }} /></BoardEpicsProvider>}
    {params.has('crowded') ? <section aria-label="Other page actions">
      {Array.from({ length: 240 }, (_, index) => <button key={index} type="button">Other action {index}</button>)}
    </section> : null}
  </main></ApiClientProvider>
}
activateTeamContent({ apiOrigin: location.origin, userId: id(50), organizationId: id(51), teamId: id(52) })
installCanvasBridge()
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient()}>
  <MemoryRouter>{params.get('surface') === 'ports' ? <WorkflowPortsFixture /> : <Fixture />}</MemoryRouter>
</QueryClientProvider>)
