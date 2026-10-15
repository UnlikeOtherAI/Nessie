import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LinearBoardSetupRecord } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { ChoiceGroup } from '../../../components/shared/ChoiceGroup'
import { FormError, FormSuccess } from '../../../components/shared/FormActions'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { useLinearBoardSetup, usePutLinearBoardSetup } from '../../../facades/board-sources/linear-boards'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useProjects } from '../../../facades/projects/hooks'
import { LinearBoardDestinationFields } from './LinearBoardDestinationFields'
import { createLinearBoardDraft, linearBoardDraftBody, linearBoardDraftReady } from './linear-board-draft'

const SetupForm = ({ projectId, sourceId, setup, onSaved }: {
  projectId: string; sourceId: string; setup: LinearBoardSetupRecord; onSaved: () => void
}) => {
  const { t } = useTranslation('projects')
  const projectsQuery = useProjects()
  const save = usePutLinearBoardSetup(projectId, sourceId, onSaved)
  const [draft, setDraft] = useState(() => createLinearBoardDraft(setup, projectId,
    { aggregate: t('linearBoards.all'), fallback: t('linearBoards.general') }))
  const [error, setError] = useState<string>()
  const destinationProps = { disabled: save.isPending, projects: projectsQuery.data ?? [], sourceId }
  const updateRoute = (id: string, patch: Partial<(typeof draft.routes)[number]>) => {
    setDraft(current => ({ ...current, routes: current.routes.map(route =>
      route.externalProjectId === id ? { ...route, ...patch } : route) }))
  }
  const submit = () => {
    setError(undefined)
    save.mutate(linearBoardDraftBody(draft), {
      onError: cause => {
        const keys: Record<string, string> = {
          LINEAR_DESTINATION_NATIVE_DEFAULT: 'nativeDefault',
          LINEAR_DESTINATION_HAS_NATIVE_TICKETS: 'nativeTickets',
          LINEAR_DESTINATION_CHANGED: 'changed', LINEAR_SOURCE_CHANGED_RETRY: 'changed',
          LINEAR_PROJECT_NOT_ACTIVE: 'inactive', LINEAR_PUBLICATION_PENDING: 'publicationPending',
          LINEAR_DESTINATION_FORBIDDEN: 'permission', LINEAR_OWNER_ACCESS_REVOKED: 'permission',
        }
        const key = cause instanceof ApiClientError && cause.code ? keys[cause.code] : undefined
        setError(key ? t(`linearBoards.errors.${key}`)
          : formErrorMessage(cause, t('linearBoards.saveError')))
      },
    })
  }
  return <QueryState query={projectsQuery} loadingLabel={t('linearBoards.loading')}
    errorLabel={t('linearBoards.projectsError')} className="py-3">
    {() => <div className="grid min-w-0 gap-5">
      <ChoiceGroup label={t('linearBoards.importScope')} value={draft.scope}
        onChange={(scope: 'team' | 'projects') => {
          setDraft(current => ({ ...current, scope }))
        }} options={[{ value: 'team', label: t('linearBoards.wholeTeam'), disabled: save.isPending },
          { value: 'projects', label: t('linearBoards.selectedProjects'), disabled: save.isPending }]} />
      <p className="text-sm text-[color:var(--tx2)]">{t('linearBoards.automaticStates')}</p>
      {draft.routes.length === 0 ? <p className="text-sm text-[color:var(--tx2)]">
        {t('linearBoards.noActiveProjects')}</p> : null}
      {draft.routes.map(route => <div className="grid min-w-0 gap-2" key={route.externalProjectId}>
        <label className="flex min-h-11 min-w-0 items-center gap-2 text-sm font-medium">
          {draft.scope === 'projects' && !route.inactive ? <input type="checkbox"
            checked={route.selected} disabled={save.isPending}
            onChange={event => updateRoute(route.externalProjectId, { selected: event.target.checked })} /> : null}
          <span className="min-w-0 break-words">{route.externalProjectName}</span>
        </label>
        {route.inactive ? <p className="text-sm text-[color:var(--tx3)]">{t('linearBoards.retained')}</p> : null}
        {route.inactive || draft.scope === 'team' || route.selected ? <LinearBoardDestinationFields
          {...destinationProps} disabled={save.isPending || route.inactive} label={route.externalProjectName}
          value={route} onChange={value => updateRoute(route.externalProjectId, value)} /> : null}
      </div>)}
      <div className="grid gap-2">
        <h4 className="text-sm font-medium">{t('linearBoards.general')}</h4>
        <p className="text-sm text-[color:var(--tx2)]">{t('linearBoards.generalHelp')}</p>
        <LinearBoardDestinationFields {...destinationProps} label={t('linearBoards.general')} value={draft.fallback}
          onChange={fallback => setDraft(current => ({ ...current, fallback }))} />
      </div>
      <div className="grid gap-2">
        <h4 className="text-sm font-medium">{t('linearBoards.all')}</h4>
        <p className="text-sm text-[color:var(--tx2)]">{t('linearBoards.allHelp')}</p>
        <LinearBoardDestinationFields {...destinationProps} label={t('linearBoards.all')} value={draft.aggregate}
          onChange={aggregate => setDraft(current => ({ ...current, aggregate }))} />
      </div>
      <FormError>{error}</FormError>
      <p className="text-sm text-[color:var(--tx2)]">{t('linearBoards.saveHelp')}</p>
      <div><button className="admin-button admin-button-primary" type="button" onClick={submit}
        disabled={save.isPending || !linearBoardDraftReady(draft) || projectsQuery.isFetching}>
        {save.isPending ? t('linearBoards.saving') : t('linearBoards.save')}
      </button></div>
    </div>}
  </QueryState>
}

/** Mounted only for the source connection owner, inside the existing Connected tools home. */
export const LinearBoardSetupSection = ({ projectId, sourceId }: { projectId: string; sourceId: string }) => {
  const { t } = useTranslation('projects')
  const query = useLinearBoardSetup(projectId, sourceId)
  const [saved, setSaved] = useState(false)
  return <Section title={t('linearBoards.title')} description={t('linearBoards.description')}>
    <FormSuccess>{saved ? t('linearBoards.saved') : undefined}</FormSuccess>
    <QueryState query={query} loadingLabel={t('linearBoards.loading')} errorLabel={t('linearBoards.loadError')}
      className="py-3">
      {() => query.data ? <SetupForm projectId={projectId} sourceId={sourceId} setup={query.data}
        onSaved={() => setSaved(true)}
        key={`${sourceId}:${JSON.stringify(query.data.configuration)}`} /> : null}
    </QueryState>
  </Section>
}
