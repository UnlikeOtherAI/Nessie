import type { TaskLabelRecord } from '@nessie/schemas'

/** Two boards, with an optional second provider on the first board. */
export const createFixtureLabels = (
  projectId: TaskLabelRecord['projectId'], homeBoard: string, otherBoard: string, sourceId: string, createdAt: string,
  sourceOwned: boolean, foreign: boolean,
) => {
  const label = (n: number, name: string, color: string, external = false, boardId = homeBoard): TaskLabelRecord => ({
    boardId,
    color,
    createdAt,
    external,
    id: `50000000-0000-4000-8000-00000000000${n}`,
    name,
    projectId,
    source: external ? { externalId: `lin-${n}`, provider: 'linear', sourceId } : null,
    taskCount: [12, 3, 1, 0, 5, 2, 0][n - 1] ?? 0,
    updatedAt: createdAt,
  })

  const imported = (name: string, n: number): TaskLabelRecord => ({
    ...label(n, name, '#ec4899', true),
    source: { provider: 'jira', sourceId: '10000000-0000-4000-8000-000000000011', externalId: 'jira-' + n },
  })

  // Settings shows the source-owned case too: the name is Linear's, the colour Nessie's.
  const labels: TaskLabelRecord[] = [
    label(1, 'Bug', '#ef4444', sourceOwned),
    label(2, 'Frontend', '#3b82f6', sourceOwned),
    label(3, 'Performance', '#f97316'),
    label(4, 'Design', '#8b5cf6'),
    label(5, 'Backend', '#22c55e'),
    label(6, 'Needs review', '#eab308'),
    foreign ? imported('Customer', 7) : label(7, 'Customer', '#ec4899'),
  ]
  // Another board's vocabulary: listed project-wide, never on this ticket.
  const otherBoardLabels: TaskLabelRecord[] = [
    label(8, 'Research', '#14b8a6', false, otherBoard),
    label(9, 'Interview', '#64748b', false, otherBoard),
  ]

  return { labels, otherBoardLabels, imported }
}
