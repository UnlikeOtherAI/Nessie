import { Link } from 'react-router-dom'
import { useAuthSession } from '../../../providers/auth-session-context'
import { useTeamSectionPolicy } from '../../../facades/users/section-access'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { DataTable } from '../../../components/shared/DataTable'
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { useNavigationSections } from '../../../facades/auth/navigation-sections'
import { useProjects } from '../../../facades/projects/hooks'
import { orderedNavigation } from '../../../navigation/section-order'
import { useSectionFeatures } from '../../../providers/useSectionFeatures'
import { useNavLabel } from '../../../navigation/useNavLabel'
import { isReactNativeWebView, readNativeShellInfo } from '../../../lib/native-shell'
import { Notice } from '../../../components/primitives/Notice'
import { ProjectShortcutDialog } from './ProjectShortcutDialog'
import { SectionDragHandle, SortableSectionRow } from './SortableSectionRow'
import { NavigationItemIcon } from '../../../components/shared/NavigationItemIcon'

const controlClass = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-[color:var(--tx3)] '
  + 'hover:bg-[color:var(--main-hover)] disabled:opacity-30'

function SectionAdministrationLink({ teamId }: { teamId: string }) {
  const { t } = useTranslation('settings')
  const { policy } = useTeamSectionPolicy(teamId)
  return policy.isSuccess ? <Link className="admin-button admin-button-secondary justify-self-start" to="/admin/people">
    {t('team.openPeople')}
  </Link> : null
}

export const useSectionsPanel = () => {
  const { t } = useTranslation('settings')
  const label = useNavLabel()
  const { me } = useAuthSession()
  const { items, enabled } = useSectionFeatures()
  const projectsAllowed = enabled('projects')
  const preferences = useNavigationSections()
  const { data: projects, isError, isPending, refetch } = useProjects(projectsAllowed)
  const [adding, setAdding] = useState(false)
  const rows = orderedNavigation(items, preferences.order)
  const ids = rows.map(row => row.id)
  const loadingProjects = projectsAllowed && isPending
  const busy = preferences.saving || loadingProjects || (projectsAllowed && isError)
  const retained = (preferences.order ?? ids).filter(id => !id.startsWith('project:') || ids.includes(id as typeof ids[number]))
  // Hidden rollout sections keep their saved positions when the visible rows move.
  const saveOrder = (next: string[]) => {
    const remaining = [...next]
    const full = [...new Set([...retained, ...ids])]
    const merged = full.map(id => ids.includes(id as typeof ids[number]) ? remaining.shift()! : id)
    preferences.save([...merged, ...remaining])
  }
  const move = (from: number, to: number) => {
    if (from >= 0 && to >= 0 && to < rows.length && from !== to) saveOrder(arrayMove(ids, from, to))
  }
  const available = (projects ?? []).filter(project => !project.archivedAt && !ids.includes(`project:${project.id}`))
  const add = (id: string) => {
    if (busy || !available.some(project => project.id === id)) return
    preferences.save([...new Set([...retained, `project:${id}`])])
    setAdding(false)
  }
  const remove = (id: string) => preferences.save(retained.filter(value => value !== id))
  return { t, label, me, enabled, projectsAllowed, preferences, isError, isPending, refetch, adding, setAdding,
    rows, ids, loadingProjects, busy, move, available, add, remove }
}

export const SectionsPanel = () => {
  const { t, label, me, enabled, projectsAllowed, preferences, isError, isPending, refetch, adding, setAdding,
    rows, ids, loadingProjects, busy, move, available, add, remove } = useSectionsPanel()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  return <div className="grid gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="max-w-2xl text-sm text-[color:var(--tx2)]">{t('appearance.sections.description')}</p>
      {projectsAllowed && <div className="grid gap-1">
        <button className="admin-button admin-button-secondary" disabled={busy || !available.length}
          onClick={() => setAdding(true)} title={!available.length ? t('appearance.sections.allProjectsAdded') : undefined}
          type="button"><Plus aria-hidden="true" size={18} />{t('appearance.sections.addProject')}</button>
        {!isPending && !isError && !available.length ? <span className="text-xs text-[color:var(--tx3)]">
          {t('appearance.sections.allProjectsAdded')}</span> : null}
      </div>}
    </div>
    {!enabled('admin') && me?.context.teamId && me.context.teamInterface !== 'family'
      && <SectionAdministrationLink teamId={me.context.teamId} />}
    {projectsAllowed && isError ? <Notice tone="danger">{t('appearance.sections.loadFailed')}{' '}
      <button className="underline" onClick={() => void refetch()} type="button">{t('common.retry')}</button></Notice> : null}
    {isReactNativeWebView() && !readNativeShellInfo()?.navigationTabs ? <Notice tone="info">
      {t('appearance.sections.nativeUpdate')}</Notice> : null}
    <SaveStatus error={preferences.error ? t('appearance.sections.saveFailed') : null} onRetry={preferences.retry}
      state={preferences.saving ? 'saving' : preferences.error ? 'failed' : preferences.saved ? 'saved' : 'idle'} />
    <DndContext accessibility={{ screenReaderInstructions: { draggable: t('appearance.sections.dragInstructions') }, announcements: {
      onDragStart: ({ active }) => t('appearance.sections.dragging', { name: label(rows.find(row => row.id === active.id)!.id,
        rows.find(row => row.id === active.id)!.label) }),
      onDragOver: ({ over }) => over ? t('appearance.sections.position', {
        position: ids.indexOf(String(over.id) as typeof ids[number]) + 1,
      }) : undefined,
      onDragEnd: () => t('appearance.sections.orderUpdated'), onDragCancel: () => t('appearance.sections.cancelled'),
    } }} collisionDetection={closestCenter} sensors={sensors}
      onDragEnd={({ active, over }) => {
        if (over) move(
          ids.indexOf(String(active.id) as typeof ids[number]), ids.indexOf(String(over.id) as typeof ids[number]),
        )
      }}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <DataTable columns={[
          { key: 'section', header: t('appearance.sections.section'), render: row => {
            return <div className="flex min-w-0 items-center gap-3">
              <span className="flex shrink-0 text-[color:var(--tx2)]"><NavigationItemIcon item={row} /></span>
              <span className="min-w-0 break-words">{label(row.id, row.label)}</span></div>
          } },
          { key: 'order', header: t('appearance.sections.order'), headerSrOnly: true, align: 'right', compact: true, width: '1px',
            render: row => <div className="flex items-center justify-end">
              {row.section ? <button aria-label={t('appearance.sections.remove', { name: row.label })} className={controlClass}
                title={t('appearance.sections.remove', { name: row.label })}
                disabled={busy} onClick={() => remove(row.id)}
                type="button"><X aria-hidden="true" size={16} /></button> : null}
              <button aria-label={t('appearance.sections.moveUp', { name: label(row.id, row.label) })} className={controlClass}
                disabled={busy || ids.indexOf(row.id) === 0}
                onClick={() => move(ids.indexOf(row.id), ids.indexOf(row.id) - 1)}
                type="button"><ArrowUp aria-hidden="true" size={17} /></button>
              <button aria-label={t('appearance.sections.moveDown', { name: label(row.id, row.label) })} className={controlClass}
                disabled={busy || ids.indexOf(row.id) === rows.length - 1}
                onClick={() => move(ids.indexOf(row.id), ids.indexOf(row.id) + 1)}
                type="button"><ArrowDown aria-hidden="true" size={17} /></button>
              <SectionDragHandle disabled={busy}
                label={t('appearance.sections.reorder', { name: label(row.id, row.label) })} />
            </div> },
        ]} expandable={false} label={t('appearance.sections.table')} loading={loadingProjects} rowKey={row => row.id} rows={rows}
          wrapRow={(row, element) => <SortableSectionRow disabled={busy} element={element} id={row.id} />} />
      </SortableContext>
    </DndContext>
    {adding ? <ProjectShortcutDialog onClose={() => setAdding(false)} projects={available} onAdd={add} /> : null}
  </div>
}
