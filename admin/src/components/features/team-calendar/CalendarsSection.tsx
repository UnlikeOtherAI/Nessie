import { useState, type FormEvent } from 'react'
import { NESSIE_CALENDAR_NAME_MAX, type NessieCalendar } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useProjects } from '../../../facades/projects/hooks'
import { useCalendarDirectory, useNessieCalendarActions } from '../../../facades/team-calendar/nessie-calendars'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { QueryState } from '../../shared/QueryState'

/**
 * Calendars kept in Nessie, below the grid (docs/standards/nessie-calendars.md):
 * the team's and the projects' the reader can open, with a new one, a new name
 * and removal (which asks first), and the reader's own for somebody with no
 * Google or Outlook calendar. Their events are in the grid above.
 */
export const CalendarsSection = ({ calendars, teamId, calendarName, onAddEvent }: {
  calendars: readonly NessieCalendar[]
  teamId: string | null
  calendarName: (calendar: NessieCalendar) => string
  onAddEvent: (calendar: NessieCalendar) => void
}) => {
  const { t } = useTranslation('teamCalendar')
  const { createCalendar, renameCalendar, removeCalendar } = useNessieCalendarActions()
  const projects = useProjects()
  const [name, setName] = useState('')
  const [projectId, setProjectId] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const shared = calendars.filter((calendar) => calendar.kind !== 'person')
  const own = calendars.find((calendar) => calendar.mine)
  // Only a confirmed empty account list is a reason to offer a personal calendar.
  const directory = useCalendarDirectory(own ? null : teamId)
  const busy = createCalendar.isPending || renameCalendar.isPending || removeCalendar.isPending
  const openProjects = projects.isError ? [] : (projects.data ?? [])
    .filter(project => !project.archivedAt && project.viewerCanWrite !== false)
  // A select without its selected option would show the whole team while still sending a project ID.
  const unavailable = Boolean(projectId) && !openProjects.some(project => project.id === projectId)
  const canCreate = !busy && !projects.isPending && !unavailable && !(projectId && projects.isFetching)
    && Boolean(name.trim())

  /** Run one change; a refusal is said once, under the section, and the next change that works clears it. */
  const run = async (change: () => Promise<unknown>, after?: () => void) => {
    try {
      await change()
      setFailed(false)
      after?.()
    } catch {
      setFailed(true)
    }
  }
  const create = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!canCreate) return
    void run(() => createCalendar.mutateAsync(projectId
      ? { kind: 'project', name: trimmed, projectId } : { kind: 'team', name: trimmed }), () => setName(''))
  }

  return (
    <section aria-labelledby="tcal-calendars-title" className="tcal-calendars" data-nessie-calendars="">
      <div className="tcal-calendars-about">
        <h2 className="tcal-yours-title" id="tcal-calendars-title">{t('nessie.title')}</h2>
        <p className="tcal-yours-line">{t('nessie.intro')}</p>
        {own ? (
          <div className="tcal-yours-step">
            <p className="tcal-yours-line">{t('nessie.ownKept')}</p>
            <button className="admin-button" onClick={() => onAddEvent(own)} type="button">{t('nessie.addEvent')}</button>
          </div>
        ) : (
          <QueryState className="py-1" errorLabel={t('nessie.accountsFailed')} loadingLabel={t('nessie.accountsLoading')}
            query={{ isLoading: directory.isPending || directory.isFetching,
              isError: directory.isError || !Array.isArray(directory.data?.accounts), refetch: directory.refetch }}
            retryLabel={t('nessie.retryAccounts')}>
            {() => directory.data?.accounts.length === 0 ? (
              <div className="tcal-yours-step">
                <p className="tcal-yours-line">{t('nessie.keepOwnHelp')}</p>
                <button className="admin-button admin-button-primary" disabled={busy}
                  onClick={() => void run(() => createCalendar.mutateAsync({ kind: 'person' }))} type="button">
                  {t('nessie.keepOwn')}
                </button>
              </div>
            ) : null}
          </QueryState>
        )}
      </div>
      <div className="tcal-calendars-manage">
        {shared.length === 0 ? <p className="tcal-yours-line">{t('nessie.none')}</p> : (
          <ul className="tcal-calendars-list">
            {shared.map((calendar) => (
              <li data-calendar-id={calendar.id} key={calendar.id}>
                {renaming?.id === calendar.id ? (
                  <form className="tcal-calendars-row" onSubmit={(event) => {
                    event.preventDefault()
                    const next = renaming.name.trim()
                    if (!next) return
                    void run(() => renameCalendar.mutateAsync({ id: calendar.id, name: next }), () => setRenaming(null))
                  }}>
                    <Input
                      aria-label={t('nessie.name')}
                      maxLength={NESSIE_CALENDAR_NAME_MAX}
                      onChange={(event) => setRenaming({ id: calendar.id, name: event.target.value })}
                      value={renaming.name}
                    />
                    <button className="admin-button admin-button-primary" disabled={busy} type="submit">{t('nessie.save')}</button>
                    <button className="admin-button" onClick={() => setRenaming(null)} type="button">{t('nessie.cancel')}</button>
                  </form>
                ) : removing === calendar.id ? (
                  <div className="tcal-calendars-row" role="group">
                    <span className="tcal-calendars-ask">{t('nessie.removeAsk', { name: calendarName(calendar) })}</span>
                    <button className="admin-button" onClick={() => setRemoving(null)} type="button">{t('nessie.cancel')}</button>
                    <button className="admin-button admin-button-danger" disabled={busy}
                      onClick={() => void run(() => removeCalendar.mutateAsync(calendar.id), () => setRemoving(null))} type="button">
                      {t('nessie.removeConfirm')}
                    </button>
                  </div>
                ) : (
                  <div className="tcal-calendars-row">
                    <span className="tcal-calendars-name">
                      {calendarName(calendar)}
                      <span className="tcal-who-note">{t(`nessie.kind.${calendar.kind}`)}</span>
                    </span>
                    {calendar.canChange ? (
                      <>
                        <button className="admin-button" onClick={() => onAddEvent(calendar)} type="button">{t('nessie.addEvent')}</button>
                        <button className="admin-button" onClick={() => setRenaming({ id: calendar.id, name: calendar.name ?? '' })}
                          type="button">{t('nessie.rename')}</button>
                        <button className="admin-button" onClick={() => setRemoving(calendar.id)} type="button">{t('nessie.remove')}</button>
                      </>
                    ) : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <form className="tcal-calendars-new" onSubmit={create}>
          <label className="tcal-timeoff-field">
            <span>{t('nessie.new')}</span>
            <Input autoComplete="off" disabled={busy} maxLength={NESSIE_CALENDAR_NAME_MAX}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('nessie.name')} value={name} />
          </label>
          <FormField label={t('nessie.for')} error={unavailable ? t('nessie.projectMissing') : undefined}>
            <Select disabled={busy || projects.isPending} onChange={(event) => setProjectId(event.target.value)}
              value={projectId}>
              {unavailable ? <option disabled value={projectId}>{t('nessie.kind.project')}</option> : null}
              <option value="">{t('nessie.forTeam')}</option>
              {openProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </Select>
          </FormField>
          <button className="admin-button admin-button-primary" disabled={!canCreate} type="submit">
            {t('nessie.create')}
          </button>
        </form>
        <QueryState className="py-1" errorLabel={t('nessie.projectsFailed')} loadingLabel={t('nessie.projectsLoading')}
          query={projects} retryLabel={t('tryAgain')}>{() => null}</QueryState>
        {failed ? <p className="tcal-yours-line tcal-error" role="alert">{t('nessie.failed')}</p> : null}
      </div>
    </section>
  )
}
