import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LiveVerificationTarget } from '@nessie/schemas'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { useAdmittedQuery, useApiMutation } from '../../../facades/shared/api-hooks'
import { FormField } from '../../../components/shared/FormField'
import { FormError, FormSuccess } from '../../../components/shared/FormActions'
import { Input, Select } from '../../../components/shared/FormControls'
import { Section } from '../../../components/shared/PageBody'

type Settings = { target: LiveVerificationTarget | null; required: boolean; canManage?: boolean }

export function ProjectVerificationSection({ projectId, canModify }: { projectId: string; canModify: boolean }) {
  const { t } = useTranslation('projects')
  const path = `/api/v1/tasks/projects/${projectId}/live-verification`
  const settings = useAdmittedQuery<Settings>({
    queryKey: generation => ['project-live-verification', generation, projectId],
    path,
  })
  if (settings.isError) return <FormError>{t('verification.loadError')}</FormError>
  if (!settings.data) return <p role="status">{t('projectSettings.loading')}</p>
  return <VerificationForm canModify={canModify && settings.data.canManage !== false}
    path={path} settings={settings.data} />
}

function VerificationForm({ path, settings, canModify }: { path: string; settings: Settings; canModify: boolean }) {
  const { t } = useTranslation('projects')
  const [url, setUrl] = useState(settings.target?.url ?? '')
  const [forgejoRepository, setForgejoRepository] = useState(settings.target?.forgejoRepository ?? '')
  const [sandboxProjectId, setSandboxProjectId] = useState(settings.target?.sandbox?.projectId ?? '')
  const [boardId, setBoardId] = useState(settings.target?.sandbox?.boardId ?? '')
  const projects = useProjects()
  const boards = useProjectBoards(sandboxProjectId || undefined)
  const save = useApiMutation({
    mutationFn: (api, target: LiveVerificationTarget | null) => api.put<Settings>(path, { target }),
  })
  const required = save.data?.required ?? settings.required
  return <Section title={t('verification.title')} description={t('verification.settingsHelp')}>
    {required ? <p className="text-sm text-[color:var(--tx2)]">{t('verification.required')}</p> : null}
    <form className="grid max-w-2xl gap-4" onSubmit={event => {
      event.preventDefault()
      save.mutate({ url, ...(forgejoRepository.trim() ? { forgejoRepository: forgejoRepository.trim() } : {}),
        ...(sandboxProjectId && boardId ? { sandbox: { projectId: sandboxProjectId, boardId } } : {}) })
    }}>
      <FormField label={t('verification.environment')} required>
        <Input disabled={!canModify} placeholder="https://api.nessie.works" onChange={event => setUrl(event.target.value)} type="url" value={url} />
      </FormField>
      <FormField label={t('verification.authority.repository')}>
        <Input disabled={!canModify} type="url" value={forgejoRepository} onChange={event => setForgejoRepository(event.target.value)} />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('verification.sandboxProject')}>
          <Select disabled={!canModify} value={sandboxProjectId}
            onChange={event => { setSandboxProjectId(event.target.value); setBoardId('') }}>
            <option value="">{t('verification.none')}</option>
            {(projects.data ?? []).map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
          </Select>
        </FormField>
        <FormField label={t('verification.sandboxBoard')}>
          <Select disabled={!canModify || !sandboxProjectId} value={boardId}
            onChange={event => setBoardId(event.target.value)}>
            <option value="">{t('verification.chooseBoard')}</option>
            {(boards.data ?? []).filter(board => !board.managedSourceId)
              .map(board => <option value={board.id} key={board.id}>{board.name}</option>)}
          </Select>
        </FormField>
      </div>
      {save.isError ? <FormError>{t('verification.saveError')}</FormError> : null}
      {save.isSuccess ? <FormSuccess>{t('boardSettings.saved')}</FormSuccess> : null}
      {canModify ? <div className="flex flex-wrap gap-2">
        <button type="submit" className="admin-button admin-button-primary"
          disabled={save.isPending || !url.trim() || Boolean(sandboxProjectId && !boardId)}>{t('verification.save')}</button>
        {(save.data?.target ?? (save.isSuccess ? null : settings.target)) ? <button type="button"
          disabled={save.isPending} className="admin-button admin-button-secondary" onClick={() => save.mutate(null, { onSuccess: () => {
            setUrl('')
            setForgejoRepository('')
            setSandboxProjectId('')
            setBoardId('')
          } })}>
          {t('verification.clear')}
        </button> : null}
      </div> : null}
    </form>
  </Section>
}
