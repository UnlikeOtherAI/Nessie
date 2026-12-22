import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useProjects } from '../../../../facades/projects/hooks'
import { useProjectSources } from '../../../../facades/board-sources/hooks'
import { fieldLabelClass } from '../trigger-config'
import { TriggerFieldError, triggerFieldErrorAria } from '../TriggerFieldParts'
import type { InternalEventFormProps } from './index'
import { InternalEventInstructionsField, instructionsOf, withInstructions } from './InternalEventInstructionsField'

export function useIssueArrival(values: InternalEventFormProps['values']) {
  const { t } = useTranslation('triggers')
  const projects = useProjects()
  const projectId = typeof values['projectId'] === 'string' ? values['projectId'] : ''
  const sources = useProjectSources(projectId || undefined)
  const sourceId = typeof values['sourceId'] === 'string' ? values['sourceId'] : ''
  const writable = (sources.data ?? []).filter((source) => source.provider === 'github'
    && source.writeMode === 'read_write' && source.healthState !== 'paused' && source.container['kind'] === 'repository')
  return { t, projects, projectId, sources, sourceId, writable }
}

export const BoardIssueArrivedForm = ({ errors, onChange, values }: InternalEventFormProps) => {
  const { t, projects, projectId, sources, sourceId, writable } = useIssueArrival(values)
  return <div className="grid gap-4">
    <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="issue-arrival-project">{t('fields.issueProject')}</label>
      <select className="admin-input" id="issue-arrival-project" value={projectId}
        {...triggerFieldErrorAria('projectId', errors['projectId'])}
        onChange={(event) => onChange({ ...values, projectId: event.target.value, sourceId: '' })}>
        <option value="">{t('fields.issueProjectPlaceholder')}</option>
        {(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
      <TriggerFieldError field="projectId" message={errors['projectId']} />
    </div>
    <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="issue-arrival-source">{t('fields.issueSource')}</label>
      <select className="admin-input" id="issue-arrival-source" value={sourceId}
        disabled={!projectId || sources.isLoading} {...triggerFieldErrorAria('sourceId', errors['sourceId'])}
        onChange={(event) => onChange({ ...values, sourceId: event.target.value })}>
        <option value="">{t('fields.issueSourcePlaceholder')}</option>
        {writable.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
      </select>
      <p className="text-xs text-[color:var(--tx3)]">{t(projectId && !sources.isLoading && writable.length === 0
        ? 'fields.issueSourceNone' : 'fields.issueArrivalHelp')}</p>
      {projectId && !sources.isLoading && writable.length === 0 ? <Link
        className="text-sm underline" to={`/projects/${projectId}/board`} target="_blank" rel="noreferrer">
        {t('fields.issueOpenBoard')}
      </Link> : null}
      <TriggerFieldError field="sourceId" message={errors['sourceId']} />
    </div>
    <InternalEventInstructionsField error={errors['instructions']} id="issue-arrival-instructions"
      help={t('fields.issueInstructionsHelp')} placeholder={t('fields.issueInstructionsExample')} rows={4}
      onChange={(general) => onChange(withInstructions(values, general))} value={instructionsOf(values)} />
  </div>
}
