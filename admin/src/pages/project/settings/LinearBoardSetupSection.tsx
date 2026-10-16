import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LinearBoardSetupRecord, PutLinearBoardConfigBody } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { ChoiceGroup } from '../../../components/shared/ChoiceGroup'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { useLinearBoardSetup, usePutLinearBoardSetup } from '../../../facades/board-sources/linear-boards'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useProjects } from '../../../facades/projects/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import { LinearBoardDestinationFields } from './LinearBoardDestinationFields'
import {
  createLinearBoardDraft, linearBoardDraftBody, linearBoardDraftReady, withCreatedBoards, type LinearBoardDraft,
} from './linear-board-draft'

const REFUSALS: Record<string, string> = {
  LINEAR_DESTINATION_NATIVE_DEFAULT: 'nativeDefault',
  LINEAR_DESTINATION_HAS_NATIVE_TICKETS: 'nativeTickets',
  LINEAR_DESTINATION_CHANGED: 'changed', LINEAR_SOURCE_CHANGED_RETRY: 'changed',
  LINEAR_PROJECT_NOT_ACTIVE: 'inactive', LINEAR_PUBLICATION_PENDING: 'publicationPending',
  LINEAR_DESTINATION_FORBIDDEN: 'permission', LINEAR_OWNER_ACCESS_REVOKED: 'permission',
}

/**
 * Where Linear work lands. The first setup is created with one button, because
 * it makes boards and starts the import; after that every route saves as it
 * changes — a pick when it is made, a board name when typing rests or the
 * field is left — and what a change does is said above the controls before
 * anything is touched. A setup that could not be stored (no project chosen, a
 * board used twice, a nameless board) is held, with its rule shown, and sent
 * once it holds; a refusal puts the routes back to the stored ones.
 */
const SetupForm = ({ projectId, sourceId, setup }: {
  projectId: string; sourceId: string; setup: LinearBoardSetupRecord
}) => {
  const { t } = useTranslation('projects')
  const projectsQuery = useProjects()
  const { mutateAsync: put } = usePutLinearBoardSetup(projectId, sourceId)
  const names = { aggregate: t('linearBoards.all'), fallback: t('linearBoards.general') }
  const [draft, setDraft] = useState(() => createLinearBoardDraft(setup, projectId, names))
  const [error, setError] = useState<string>()
  const configured = Boolean(setup.configuration)
  const stored = useRef(setup)
  stored.current = setup
  const refusal = (cause: unknown) => {
    const key = cause instanceof ApiClientError && cause.code ? REFUSALS[cause.code] : undefined
    return key ? t(`linearBoards.errors.${key}`) : formErrorMessage(cause, t('linearBoards.saveError'))
  }
  const send = async (body: PutLinearBoardConfigBody) => {
    const saved = await put(body)
    setDraft((current) => withCreatedBoards(current, body, saved))
  }
  const autosave = useAutosave<{ body: PutLinearBoardConfigBody }>(({ body }) => send(body), (_patch, cause) => {
    setError(refusal(cause))
    // A refused change puts the stored routes back; a refused first setup keeps the choices to correct.
    if (stored.current.configuration) setDraft(createLinearBoardDraft(stored.current, projectId, names))
  })
  const ready = linearBoardDraftReady(draft)
  const creating = !configured && autosave.state === 'saving'
  const destinationProps = {
    disabled: !configured && creating, onCommit: autosave.flush, projects: projectsQuery.data ?? [], sourceId,
  }

  /** The setup as it now stands; once it exists, saved — now, or when typing rests. */
  const apply = (next: LinearBoardDraft, typed = false) => {
    setDraft(next)
    if (!configured || !linearBoardDraftReady(next)) return
    setError(undefined)
    const body = linearBoardDraftBody(next)
    if (typed) autosave.saveAfterRest({ body })
    else autosave.save({ body })
  }
  const updateRoute = (id: string, patch: Partial<LinearBoardDraft['routes'][number]>, typed?: boolean) =>
    apply({ ...draft, routes: draft.routes.map(route =>
      route.externalProjectId === id ? { ...route, ...patch } : route) }, typed)
  const create = () => {
    setError(undefined)
    autosave.save({ body: linearBoardDraftBody(draft) })
  }

  return <QueryState query={projectsQuery} loadingLabel={t('linearBoards.loading')}
    errorLabel={t('linearBoards.projectsError')} className="py-3">
    {() => <div className="grid min-w-0 gap-5">
      <p className="text-sm text-[color:var(--tx2)]">
        {t(configured ? 'linearBoards.changeHelp' : 'linearBoards.createHelp')}
      </p>
      <ChoiceGroup label={t('linearBoards.importScope')} value={draft.scope}
        onChange={(scope: 'team' | 'projects') => apply({ ...draft, scope })}
        options={[{ value: 'team', label: t('linearBoards.wholeTeam'), disabled: destinationProps.disabled },
          { value: 'projects', label: t('linearBoards.selectedProjects'), disabled: destinationProps.disabled }]} />
      <p className="text-sm text-[color:var(--tx2)]">{t('linearBoards.automaticStates')}</p>
      {draft.routes.length === 0 ? <p className="text-sm text-[color:var(--tx2)]">
        {t('linearBoards.noActiveProjects')}</p> : null}
      {draft.routes.map(route => <div className="grid min-w-0 gap-2" key={route.externalProjectId}>
        <label className="flex min-h-11 min-w-0 items-center gap-2 text-sm font-medium">
          {draft.scope === 'projects' && !route.inactive ? <input type="checkbox"
            checked={route.selected} disabled={destinationProps.disabled}
            onChange={event => updateRoute(route.externalProjectId, { selected: event.target.checked })} /> : null}
          <span className="min-w-0 break-words">{route.externalProjectName}</span>
        </label>
        {route.inactive ? <p className="text-sm text-[color:var(--tx3)]">{t('linearBoards.retained')}</p> : null}
        {route.inactive || draft.scope === 'team' || route.selected ? <LinearBoardDestinationFields
          {...destinationProps} disabled={destinationProps.disabled || route.inactive}
          label={route.externalProjectName}
          value={route} onChange={(value, typed) => updateRoute(route.externalProjectId, value, typed)} /> : null}
      </div>)}
      <div className="grid gap-2">
        <h4 className="text-sm font-medium">{t('linearBoards.general')}</h4>
        <p className="text-sm text-[color:var(--tx2)]">{t('linearBoards.generalHelp')}</p>
        <LinearBoardDestinationFields {...destinationProps} label={t('linearBoards.general')} value={draft.fallback}
          onChange={(fallback, typed) => apply({ ...draft, fallback }, typed)} />
      </div>
      <div className="grid gap-2">
        <h4 className="text-sm font-medium">{t('linearBoards.all')}</h4>
        <p className="text-sm text-[color:var(--tx2)]">{t('linearBoards.allHelp')}</p>
        <LinearBoardDestinationFields {...destinationProps} label={t('linearBoards.all')} value={draft.aggregate}
          onChange={(aggregate, typed) => apply({ ...draft, aggregate }, typed)} />
      </div>
      {configured && !ready ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
        {t('linearBoards.held')}</p> : null}
      {configured ? null : <div><button className="admin-button admin-button-primary" type="button" onClick={create}
        disabled={creating || !ready || projectsQuery.isFetching}>
        {creating ? t('linearBoards.creating') : t('linearBoards.create')}
      </button></div>}
      {/* No Retry: a refusal puts the stored routes back, and the change is made again from them. */}
      <SaveStatus error={error} state={autosave.state} />
    </div>}
  </QueryState>
}

/** Mounted only for the source connection owner, inside the existing Connected tools home. */
export const LinearBoardSetupSection = ({ projectId, sourceId }: { projectId: string; sourceId: string }) => {
  const { t } = useTranslation('projects')
  const query = useLinearBoardSetup(projectId, sourceId)
  return <Section title={t('linearBoards.title')} description={t('linearBoards.description')}>
    <QueryState query={query} loadingLabel={t('linearBoards.loading')} errorLabel={t('linearBoards.loadError')}
      className="py-3">
      {/* Keyed by the source alone: a save refetches the setup, and the form a
          person is typing in must not start again under them. */}
      {() => query.data ? <SetupForm projectId={projectId} sourceId={sourceId} setup={query.data}
        key={sourceId} /> : null}
    </QueryState>
  </Section>
}
