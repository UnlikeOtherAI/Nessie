import { useState } from 'react'
import type { MandatoryScope } from '@nessie/schemas'
import { useMandatoryAppSettings } from '../../../facades/apps/mandatory-actions'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useProjects } from '../../../facades/projects/hooks'
import { appText } from '../../../i18n/apps'

export function useMandatoryControls(appId: string) {
  const { settings, save } = useMandatoryAppSettings(appId)
  const [projectId, setProjectId] = useState('')
  const projects = useProjects(settings.data?.manageOrganization === true)
  const state = settings.data

  const control = (scopeType: MandatoryScope) => {
    const project = scopeType === 'project'
    const rule = state?.rules.find(r => r.scopeType === scopeType && (!project || r.scopeId === projectId))
    const update = (required: boolean, sortOrder: number) =>
      save.mutate({ scopeType, ...(project ? { projectId } : {}), required, sortOrder })
    return { project, rule, update }
  }
  return { save, state, control, projects, projectId, setProjectId }
}

export function MandatoryAppSettings({ appId }: { appId: string }) {
  const { save, state, control: describe, projects, projectId, setProjectId } = useMandatoryControls(appId)
  if (!state?.manageTeam && !state?.manageOrganization) return null
  const control = (scopeType: MandatoryScope) => {
    const { project, rule, update } = describe(scopeType)
    return (
      <div className="flex flex-wrap items-center gap-3" key={scopeType}>
        <label className="flex items-center gap-2">
          <input checked={Boolean(rule)} disabled={save.isPending || (project && !projectId)}
            onChange={e => update(e.target.checked, rule?.sortOrder ?? 100)} role="switch" type="checkbox" />
          {appText('mandatory.' + scopeType)}
        </label>
        {project && <select aria-label={appText('connect.chooseProject')} className="admin-select" value={projectId}
          onChange={e => setProjectId(e.target.value)}>
          <option value="">{appText('connect.chooseProject')}</option>
          {projects.data?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        {rule && <label className="flex items-center gap-2 text-xs">{appText('mandatory.order')}
          <input className="admin-input w-20" defaultValue={rule.sortOrder} disabled={save.isPending}
            key={rule.scopeId + '-' + rule.sortOrder} max={10000} min={0} type="number"
            onBlur={e => {
              const rank = e.currentTarget.valueAsNumber
              if (Number.isInteger(rank) && rank >= 0 && rank <= 10000 && rank !== rule.sortOrder) update(true, rank)
              else e.currentTarget.value = String(rule.sortOrder)
            }} />
        </label>}
      </div>
    )
  }
  return <div className="grid gap-3 text-sm">
    {state.manageTeam && control('team')}
    {state.manageOrganization && control('organization')}
    {state.manageOrganization && control('project')}
    <p className="text-xs text-[color:var(--tx2)]">{appText('mandatory.personal')}</p>
    {save.isError && <p role="alert">{formErrorMessage(save.error, appText('mandatory.saveError'))}</p>}
  </div>
}
