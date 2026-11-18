import type { TableCardRef, TableDetailResponse } from '@nessie/schemas'
import { isTableNotAvailable } from '../refusals'

// What the table card in a conversation shows, decided from the viewer's own
// read of the table right now: the table, the project it is limited to when
// this viewer is not in it, or that it is gone.
// docs/plans/2026-11-17-team-databases/interface.md → "10. The table card in a conversation"

export type TableCardForm =
  | { kind: 'loading' }
  | {
    kind: 'table'
    tableId: string
    name: string
    rowCount: number
    /** The project's name, or null for the whole team. */
    projectName: string | null
    /** The view the card points at, when it still exists. */
    view: { id: string; name: string } | null
  }
  /** The viewer cannot use a project's table: which project it is for. */
  | { kind: 'projectOnly'; projectName: string }
  | { kind: 'deleted' }
  /** The read failed for another reason: the refusal's own sentence. */
  | { kind: 'failed'; error: unknown }

type CardInput = {
  pointer: TableCardRef
  detail: TableDetailResponse | undefined
  error: unknown
  pending: boolean
  /** The projects the viewer's team lists: a protected project's name is one a non-member may read. */
  projects: ReadonlyArray<{ id: string; name: string }>
  /** The projects are still being read, after the table answered that it is not this viewer's. */
  projectsPending: boolean
}

export const tableCardForm = (input: CardInput): TableCardForm => {
  const { detail, error, pending, pointer, projects, projectsPending } = input
  if (detail) {
    if (detail.table.deletedAt) return { kind: 'deleted' }
    const view = pointer.viewId ? detail.views.find((candidate) => candidate.id === pointer.viewId) : undefined
    return {
      kind: 'table', tableId: detail.table.id, name: detail.table.name, rowCount: detail.table.rowCount,
      projectName: detail.table.project ? detail.table.project.name ?? '' : null,
      view: view ? { id: view.id, name: view.name } : null,
    }
  }
  if (pending) return { kind: 'loading' }
  if (isTableNotAvailable(error)) {
    if (pointer.projectId && projectsPending) return { kind: 'loading' }
    // A project the viewer's list does not name says nothing about the table existing.
    const project = pointer.projectId ? projects.find((candidate) => candidate.id === pointer.projectId) : undefined
    return project ? { kind: 'projectOnly', projectName: project.name } : { kind: 'deleted' }
  }
  return { kind: 'failed', error }
}
