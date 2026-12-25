import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LiveVerificationAuthority as Authority, LiveVerificationAuthorityChange } from '@nessie/schemas'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { useApiMutation } from '../../../facades/shared/api-hooks'

type Props = {
  path: string
  settings: Authority | null
  agents: { id: string; name: string }[]
  standaloneMergeAllowed: boolean
  refresh: () => void
}

export function LiveVerificationAuthority({ path, settings, agents, standaloneMergeAllowed, refresh }: Props) {
  const { t } = useTranslation('projects')
  const [pullRequestUrl, setPullRequestUrl] = useState(settings?.merge?.pullRequestUrl ?? '')
  const [mergedSha, setMergedSha] = useState(settings?.merge?.mergedSha ?? '')
  const [writerAgentId, setWriterAgentId] = useState(settings?.tester?.writerAgentId ?? '')
  const [agentId, setAgentId] = useState(settings?.tester?.agentId ?? '')
  const save = useApiMutation({
    mutationFn: (api, change: LiveVerificationAuthorityChange) => api.put(`${path}/authority`, change),
    onSuccess: refresh,
  })
  return <details className="grid min-w-0 gap-2 text-sm">
    <summary className="cursor-pointer">{t('verification.authority.title')}</summary>
    <div className="mt-3 grid gap-4">
      {standaloneMergeAllowed ? <form className="grid gap-2" onSubmit={event => {
        event.preventDefault()
        save.mutate({ action: 'record_merge', pullRequestUrl, mergedSha: mergedSha.trim().toLowerCase() })
      }}>
        <p>{t('verification.authority.hostUnconfirmed')}</p>
        <FormField label={t('verification.authority.pullRequest')} required>
          <Input type="url" value={pullRequestUrl} onChange={event => setPullRequestUrl(event.target.value)} />
        </FormField>
        <FormField label={t('verification.merged')} required>
          <Input value={mergedSha} maxLength={40} spellCheck={false}
            onChange={event => setMergedSha(event.target.value)} />
        </FormField>
        <div><button className="admin-button admin-button-secondary" type="submit"
          disabled={!pullRequestUrl || !/^[a-f0-9]{40}$/iu.test(mergedSha.trim()) || save.isPending}>
          {t(settings?.merge ? 'verification.authority.recordReplacement' : 'verification.authority.recordMerge')}</button></div>
      </form> : null}
      <form className="grid gap-2" onSubmit={event => {
        event.preventDefault()
        save.mutate({ action: 'assign_tester', agentId, writerAgentId: writerAgentId || null })
      }}>
        <FormField label={t('verification.authority.writer')}>
          <Select value={writerAgentId} onChange={event => setWriterAgentId(event.target.value)}>
            <option value="">{t('verification.authority.externalWriter')}</option>
            {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
          </Select>
        </FormField>
        <FormField label={t('verification.authority.tester')} required>
          <Select value={agentId} onChange={event => setAgentId(event.target.value)}>
            <option value="">{t('verification.none')}</option>
            {agents.filter(agent => agent.id !== writerAgentId).map(agent =>
              <option key={agent.id} value={agent.id}>{agent.name}</option>)}
          </Select>
        </FormField>
        <div className="flex flex-wrap gap-2">
          <button className="admin-button admin-button-secondary" type="submit" disabled={!agentId || agentId === writerAgentId || save.isPending}>
            {t('verification.authority.assign')}</button>
          {settings?.tester ? <button className="admin-button admin-button-secondary" type="button" disabled={save.isPending}
            onClick={() => save.mutate({ action: 'remove_tester' }, { onSuccess: () => setAgentId('') })}>
            {t('verification.authority.remove')}</button> : null}
        </div>
      </form>
      {save.isSuccess ? <p role="status">{t('boardSettings.saved')}</p> : null}
      {save.isError ? <p role="alert" className="text-[color:var(--danger-text)]">{t('verification.authority.saveError')}</p> : null}
    </div>
  </details>
}
