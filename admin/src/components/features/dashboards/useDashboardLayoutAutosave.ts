import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import type { DashboardLayout } from '@nessie/schemas'
import { useSaveLayout, useSealDashboardLayout, type DashboardRecord } from '../../../facades/dashboards/hooks'
import { dashboardKeys } from '../../../facades/dashboards/keys'
import { useAutosave } from '../../../hooks/useAutosave'

type Patch = { layout?: DashboardLayout; seal?: true }

/** Two layouts are the same arrangement whatever order their rects or keys arrived in. */
export const layoutSignature = (layout: DashboardLayout): string => JSON.stringify(
  (['lg', 'md', 'sm'] as const).map((breakpoint) => layout[breakpoint]
    .map((rect) => [rect.widgetId, rect.x, rect.y, rect.w, rect.h] as const)
    .sort(([left], [right]) => left.localeCompare(right))),
)

/**
 * Edit mode on a dashboard, wherever it is drawn: the full page and a
 * conversation's workspace panel share this one implementation
 * (docs/dashboard-designer.md → "Live edits").
 *
 * The arrangement saves at the end of each drag or resize, one request at a
 * time, with the revision last read as `If-Match`; the server keeps one
 * version per sitting. Leaving edit mode seals it behind the last save. While
 * nothing of this editor's is unsent, a dashboard that moved on — the
 * person's own new widget, an agent's edit — is adopted as it arrives; a save
 * somebody else beat reloads the dashboard and the status line says so.
 */
export const useDashboardLayoutAutosave = (dashboard: DashboardRecord | undefined) => {
  const dashboardId = dashboard?.id ?? ''
  const queryClient = useQueryClient()
  const saveLayout = useSaveLayout(dashboardId)
  const sealLayout = useSealDashboardLayout(dashboardId)
  const [editing, setEditing] = useState(false)
  const [layout, setLayout] = useState<DashboardLayout | null>(null)
  const [conflict, setConflict] = useState(false)
  const revision = useRef<number | null>(null)
  const current = useRef<DashboardLayout | null>(null)
  const unsealed = useRef(false)

  const send = useCallback(async (patch: Patch) => {
    if (patch.layout) {
      const saved = await saveLayout.mutateAsync({ layout: patch.layout, revision: revision.current ?? undefined })
      revision.current = Math.max(revision.current ?? 0, saved.revision)
    }
    if (patch.seal) await sealLayout.mutateAsync()
  }, [saveLayout, sealLayout])
  const { retry, save, state } = useAutosave<Patch>(send, (_patch, error) => {
    if (!(error instanceof ApiClientError && error.code === 'DASHBOARD_REVISION_CONFLICT')) return
    setConflict(true)
    revision.current = null
    void queryClient.invalidateQueries({ queryKey: dashboardKeys.detail(dashboardId) })
  })
  const idle = state !== 'saving'

  useEffect(() => {
    if (!editing || !dashboard || !idle) return
    if (revision.current !== null && dashboard.revision <= revision.current) return
    revision.current = dashboard.revision
    current.current = dashboard.layout
    setLayout(dashboard.layout)
  }, [dashboard, editing, idle])

  const begin = useCallback(() => {
    if (!dashboard) return
    revision.current = dashboard.revision
    current.current = dashboard.layout
    unsealed.current = false
    setConflict(false)
    setLayout(dashboard.layout)
    setEditing(true)
  }, [dashboard])

  const finish = useCallback(() => {
    if (unsealed.current) save({ seal: true })
    unsealed.current = false
    setEditing(false)
  }, [save])
  // Leaving the page while arranging is leaving edit mode too.
  const finishOnLeave = useRef(finish)
  finishOnLeave.current = finish
  useEffect(() => () => {
    if (unsealed.current) finishOnLeave.current()
  }, [])

  const change = useCallback((next: DashboardLayout) => {
    current.current = next
    setLayout(next)
  }, [])
  const commit = useCallback((next: DashboardLayout) => {
    const previous = current.current
    current.current = next
    setLayout(next)
    if (previous && layoutSignature(previous) === layoutSignature(next)) return
    unsealed.current = true
    setConflict(false)
    save({ layout: next })
  }, [save])

  return {
    begin,
    commit,
    conflict,
    change,
    editing,
    finish,
    layout: editing ? layout ?? dashboard?.layout : dashboard?.layout,
    retry,
    state,
  }
}
