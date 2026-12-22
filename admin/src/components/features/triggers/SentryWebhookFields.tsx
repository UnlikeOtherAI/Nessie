import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type { SentryWebhookSettings } from '@nessie/schemas'
import { useProjects } from '../../../facades/projects/hooks'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { useBoardTaskTypes } from '../../../facades/task-types/hooks'
import { useUpdateTrigger } from '../../../facades/triggers/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { TaskEpicField } from '../projects/kanban/TaskEpicField'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import { getDefaultWebhookState } from './webhook-trigger-form'

export type SentryWebhookFieldProps = {
  form: TriggerFormState
  setForm: Dispatch<SetStateAction<TriggerFormState>>
  secret: string
  setSecret: (value: string) => void
  trigger?: AgentTriggerRecord
  webhookUrl: string
}

/** The existing webhook editor owns mode and destinations; credentials stay in ephemeral component state. */
export const useSentryFields = ({
  form, setForm, trigger, webhookUrl,
}: Pick<SentryWebhookFieldProps, 'form' | 'setForm' | 'trigger' | 'webhookUrl'>) => {
  const { t } = useTranslation('triggers')
  const settings = (form.webhook ?? getDefaultWebhookState()).settings
  const { data: projects = [] } = useProjects(true)
  const { data: boards = [] } = useProjectBoards(settings.projectId || undefined)
  const { data: types = [] } = useBoardTaskTypes(settings.projectId, settings.boardId)
  const update = useUpdateTrigger()
  const [secretResult, setSecretResult] = useState<string | null>(null)
  const patch = (next: Partial<SentryWebhookSettings>) => setForm(current => ({ ...current,
    webhook: { source: 'sentry', settings: { ...(current.webhook ?? getDefaultWebhookState()).settings, ...next } } }))
  const patchRoute = (index: number, next: Partial<SentryWebhookSettings['routes'][number]>) =>
    patch({ routes: settings.routes.map((route, at) => at === index ? { ...route, ...next } : route) })

  useEffect(() => {
    if (!boards.length || boards.some(board => board.id === settings.boardId)) return
    const board = boards.find(candidate => candidate.isDefault && !candidate.managedSourceId)
    if (!board) return
    setForm(current => ({ ...current, webhook: { source: 'sentry', settings: {
      ...(current.webhook ?? getDefaultWebhookState()).settings,
      boardId: board.id, bugTypeId: '', routes: settings.routes.map(route => ({ ...route, epicId: '' })),
    } } }))
  }, [boards, setForm, settings.boardId, settings.routes])
  useEffect(() => {
    if (settings.bugTypeId || !types.length) return
    const bug = types.find(type => type.systemNameKey === 'bug' && type.role === 'standard')
    if (bug) setForm(current => ({ ...current, webhook: { source: 'sentry', settings: {
      ...(current.webhook ?? getDefaultWebhookState()).settings, bugTypeId: bug.id,
    } } }))
  }, [setForm, settings.bugTypeId, types])

  const saveSecret = async (secret: string, clear: () => void) => {
    if (!trigger) return
    try {
      await update.mutateAsync({ triggerId: trigger.id, webhookSigningSecret: secret.trim() })
      clear()
      setSecretResult(t('sentry.secretUpdated'))
    } catch (error) { setSecretResult(formErrorMessage(error, t('sentry.secretFailed'))) }
  }
  const endpoint = trigger ? webhookUrl.replace(/\/webhook$/, '/' + trigger.id + '/webhook') : ''
  return { t, settings, projects, boards, types, update, secretResult, setSecretResult, patch, patchRoute,
    saveSecret, endpoint }
}

export const SentryWebhookFields = (props: SentryWebhookFieldProps) => {
  const { secret, setSecret, trigger } = props
  const { t, settings, projects, boards, types, update, secretResult, setSecretResult, patch, patchRoute,
    saveSecret, endpoint } = useSentryFields(props)
  return <div className="grid gap-4" data-testid="sentry-webhook-fields">
    <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="sentry-webhook-mode">{t('sentry.mode')}</label>
      <select className="admin-input" id="sentry-webhook-mode" value={settings.mode}
        onChange={event => patch({ mode: event.target.value as SentryWebhookSettings['mode'] })}>
        <option value="new_issues">{t('sentry.newIssues')}</option>
        <option value="every_event">{t('sentry.everyEvent')}</option>
      </select>
      <p className="text-xs text-[color:var(--tx3)]">{t('sentry.costHint')}</p>
      {settings.mode === 'every_event' ? <p className="text-xs text-[color:var(--tx3)]">{t('sentry.businessHint')}</p> : null}
    </div>
    <div className="grid gap-4 md:grid-cols-2">
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="sentry-webhook-org">{t('sentry.organisation')}</label>
        <input className="admin-input" id="sentry-webhook-org" value={settings.organizationSlug}
          onChange={event => patch({ organizationSlug: event.target.value })} autoCapitalize="none" spellCheck={false} />
      </div>
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="sentry-webhook-project">{t('sentry.project')}</label>
        <select className="admin-input" id="sentry-webhook-project" value={settings.projectId}
          onChange={event => patch({ projectId: event.target.value, boardId: '', bugTypeId: '',
            routes: settings.routes.map(route => ({ ...route, epicId: '' })) })}>
          <option value="">{t('sentry.chooseProject')}</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      </div>
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="sentry-webhook-board">{t('sentry.board')}</label>
        <select className="admin-input" id="sentry-webhook-board" value={settings.boardId}
          onChange={event => patch({ boardId: event.target.value, bugTypeId: '',
            routes: settings.routes.map(route => ({ ...route, epicId: '' })) })}>
          <option value="">{t('sentry.chooseBoard')}</option>
          {boards.filter(board => !board.managedSourceId).map(board =>
            <option key={board.id} value={board.id}>{board.name}</option>)}
        </select>
      </div>
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="sentry-webhook-type">{t('sentry.type')}</label>
        <select className="admin-input" id="sentry-webhook-type" value={settings.bugTypeId}
          onChange={event => patch({ bugTypeId: event.target.value })}>
          <option value="">{t('sentry.chooseType')}</option>
          {types.filter(type => type.role === 'standard').map(type =>
            <option key={type.id} value={type.id}>{type.name}</option>)}
        </select>
      </div>
    </div>
    <fieldset className="grid gap-3">
      <legend className={fieldLabelClass}>{t('sentry.routes')}</legend>
      {settings.routes.map((route, index) => <div className="grid items-start gap-3 md:grid-cols-[1fr_1fr_auto]" key={index}>
        <div className="grid gap-1.5">
          <label className={fieldLabelClass} htmlFor={'sentry-route-' + index}>{t('sentry.projectSlug')}</label>
          <input className="admin-input" id={'sentry-route-' + index} value={route.projectSlug} spellCheck={false}
            autoCapitalize="none" onChange={event => patchRoute(index, { projectSlug: event.target.value })} />
        </div>
        <TaskEpicField boardId={settings.boardId || null} projectId={settings.projectId || null}
          draftIsEpic={false} task={null} id={'sentry-route-epic-' + index} value={route.epicId || null}
          onChange={epicId => patchRoute(index, { epicId: epicId ?? '' })} waitingForBoard={!settings.boardId} />
        <button className="admin-button admin-button-secondary md:mt-6" type="button" disabled={settings.routes.length === 1}
          onClick={() => patch({ routes: settings.routes.filter((_, at) => at !== index) })}>{t('sentry.removeRoute')}</button>
      </div>)}
      <button className="admin-button admin-button-secondary justify-self-start" type="button"
        onClick={() => patch({ routes: [...settings.routes, { projectSlug: '', epicId: '' }] })}>{t('sentry.addRoute')}</button>
    </fieldset>
    <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="sentry-webhook-secret">{t('sentry.secret')}</label>
      <input className="admin-input" id="sentry-webhook-secret" type="password" autoComplete="new-password"
        value={secret} onChange={event => { setSecret(event.target.value); setSecretResult(null) }} />
      <p className="text-xs text-[color:var(--tx3)]">{t(trigger ? 'sentry.secretSaved' : 'sentry.secretNeeded')}</p>
      {trigger ? <button className="admin-button admin-button-secondary justify-self-start" type="button"
        disabled={secret.trim().length < 16 || update.isPending} onClick={() => { void saveSecret(secret, () => setSecret('')) }}>{t('sentry.saveSecret')}</button> : null}
      {secretResult ? <p className="text-sm" role="status">{secretResult}</p> : null}
    </div>
    <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="sentry-webhook-endpoint">{t('sentry.endpoint')}</label>
      <input className="admin-input admin-input-mono" id="sentry-webhook-endpoint" readOnly value={endpoint}
        placeholder={t('sentry.endpointAfterSave')} />
      <p className="text-xs text-[color:var(--tx3)]">{t('sentry.setup')}</p>
    </div>
  </div>
}
