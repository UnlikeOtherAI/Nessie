import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MemoryRevision } from '@remember-ninja/learning'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTabParam } from '../../../navigation/useTabParam'
import { useTeams } from '../../../facades/projects/hooks'
import { useLearningActions, useLearningConfiguration, useLearningMemories,
  useLearningRevision, useLearningInventory } from '../../../facades/agents/learning'
import { Switch } from '../../primitives/Switch'
import { TabBar } from '../../primitives/TabBar'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { MessageMarkdown } from '../channels/MessageMarkdown'
import { LearningRevisionEditor } from './LearningRevisionEditor'

const scopes = ['personal', 'shared'] as const

/** One canonical-memory view, reused at both agent document doorways. */
export const AgentLearningPane = ({ agentId }: { agentId: string }) => {
  const { me } = useAuthSession()
  const identity = `${me?.user.id}:${me?.context.organizationId}:${me?.context.teamId}:${me?.session.sessionId}`
  return <ScopedAgentLearningPane key={identity} agentId={agentId} />
}

const ScopedAgentLearningPane = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('agents')
  const { t: conversationText } = useTranslation('agentConversations')
  const { me } = useAuthSession()
  const teams = useTeams()
  const teamId = me?.context.teamId ?? null
  const team = teams.data?.find(value => value.id === teamId)
  const [scope, setScope] = useTabParam('memoryScope', scopes, 'personal')
  const processorDescriptionId = useId()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<{ id: string; scope: typeof scope; teamId: string | null } | null>(null)
  const selected = selection?.scope === scope && selection.teamId === teamId ? selection.id : null
  const setSelected = (id: string | null) => setSelection(id ? { id, scope, teamId } : null)
  const [editing, setEditing] = useState<MemoryRevision | null>(null)
  const [forgetting, setForgetting] = useState<Pick<MemoryRevision, 'recordId'> | null>(null)
  const [failed, setFailed] = useState(false)
  const configuration = useLearningConfiguration(agentId, scope, teamId)
  const searching = configuration.data?.configuration.mode === 'remember'
    && configuration.data.configuration.processorId === 'jina' && query.trim().length > 0
  const memories = useLearningMemories(agentId, query, scope, searching)
  const inventory = useLearningInventory(agentId, scope, configuration.data?.configuration.mode === 'remember')
  const loaded = useLearningRevision(agentId, selected)
  const actions = useLearningActions(agentId)
  const revision = loaded.data?.status === 'materialised' && loaded.data.revision.cohort.scope === scope
    && loaded.data.revision.cohort.teamId === configuration.data?.externalTeamId
    ? loaded.data.revision : null
  const setting = configuration.data?.configuration
  const change = async (mode: 'legacy' | 'remember' | 'disabled', processorId: 'jina' | null) => {
    if (!setting) return
    setFailed(false)
    try { await actions.update.mutateAsync({ ...setting, mode, processorId }) } catch { setFailed(true) }
  }
  const chooseScope = (next: 'personal' | 'shared') => {
    setScope(next); setSelected(null); setQuery(''); setSearch(''); setFailed(false)
  }
  const forget = async () => {
    if (!forgetting) return
    setFailed(false)
    try { await actions.forget.mutateAsync(forgetting); setForgetting(null); setSelected(null) }
    catch { setFailed(true) }
  }
  const descriptors = memories.data?.descriptors.filter(value => value.cohort.scope === scope
    && value.cohort.teamId === configuration.data?.externalTeamId) ?? []
  const connectionCode = (actions.check.error as { code?: string } | null)?.code
  const connectionFailure = connectionCode === 'captured_uoa_identity_required' ? 'identityRequired'
    : ['signing_configuration_required', 'learning_setup_required'].includes(connectionCode ?? '') ? 'pairingRequired'
      : ['authority_revoked', 'learning_authority_denied', 'delegation_required', 'cohort_denied'].includes(connectionCode ?? '') ? 'connectionDenied'
        : 'connectionUnavailable'
  const rows = inventory.data?.pages.flatMap(page => page.records).filter(value => value.cohort.scope === scope
    && value.cohort.teamId === configuration.data?.externalTeamId) ?? []
  const writable = revision?.cohort.scope === 'personal' || (revision?.cohort.teamId === configuration.data?.externalTeamId && configuration.data?.canManage)
  return <section aria-label={t('learning.memories')} className="h-full overflow-auto p-4">
    <TabBar ariaLabel={t('learning.scope')} items={[
      { value: 'personal', label: t('learning.personal') },
      { value: 'shared', label: t('learning.shared'), disabled: !teamId },
    ]} onChange={chooseScope} value={scope} size="sm" />
    <p className="mt-2 text-sm text-[color:var(--tx3)]">{scope === 'personal'
      ? t('learning.personalDescription', { team: team?.name ?? '' }) : t('learning.sharedDescription', { team: team?.name ?? '' })}</p>
    {configuration.isPending ? <p role="status">{t('learning.loading')}</p> : null}
    {configuration.isError || failed ? <p role="alert" className="mt-3 text-sm text-[color:var(--danger-text)]">{t('learning.saveFailed')}</p> : null}
    <div className="mt-3 text-sm">
      <button className="admin-button admin-button-secondary" type="button" disabled={actions.check.isPending}
        onClick={() => void actions.check.mutateAsync().catch(() => undefined)}>{t('learning.checkConnection')}</button>
      {actions.check.isPending ? <p role="status">{t('learning.loading')}</p> : null}
      {actions.check.isSuccess ? <p role="status">{t('learning.connectionReady')}</p> : null}
      {actions.check.isError ? <p role="alert">{t(`learning.${connectionFailure}`)}</p> : null}
    </div>
    {setting ? <div className="mt-4 space-y-3 border-b border-[color:var(--sep)] pb-4">
      <label className="flex flex-wrap items-center gap-3 text-sm">
        <span>{t('learning.mode')}</span>
        <select className="admin-input" aria-label={t('learning.mode')} value={setting.mode}
          disabled={!configuration.data?.canManage || actions.update.isPending}
          onChange={event => { const mode = event.target.value as 'legacy' | 'remember' | 'disabled';
            void change(mode, mode === 'remember' ? setting.processorId : null) }}>
          <option value="remember">{t('learning.enabled')}</option>
          <option value="legacy">{t('learning.legacy')}</option>
          <option value="disabled">{t('learning.disabled')}</option>
        </select>
      </label>
      {setting.mode === 'remember' ? <div className="flex items-start gap-3">
        <Switch checked={setting.processorId === 'jina'} label={t('learning.semanticSearch')}
          describedBy={processorDescriptionId} disabled={!configuration.data?.canManage || actions.update.isPending}
          onChange={checked => void change('remember', checked ? 'jina' : null)} />
        <div className="text-sm"><p>{t('learning.semanticSearch')}</p>
          <p id={processorDescriptionId} className="text-[color:var(--tx3)]">{t('learning.processorDescription')}</p></div>
      </div> : null}
      {!configuration.data?.identityReady ? <p className="text-sm text-[color:var(--tx3)]">{t('learning.identityRequired')}</p> : null}
    </div> : null}
    {setting?.mode === 'remember' ? <>
      <form className="mt-4 flex gap-2" onSubmit={event => { event.preventDefault(); setQuery(search); setSelected(null) }}>
        <input className="admin-input min-w-0 flex-1" aria-label={t('learning.search')} value={search}
          maxLength={2000} disabled={!setting.processorId} onChange={event => setSearch(event.target.value)} />
        <button type="submit" className="admin-button admin-button-secondary" disabled={!setting.processorId || memories.isFetching}>{t('learning.search')}</button>
      </form>
      {!setting.processorId ? <p className="mt-2 text-sm text-[color:var(--tx3)]">{t('learning.searchConsent')}</p> : null}
      {(searching && memories.isPending) || inventory.isPending ? <p role="status" className="mt-4">{t('learning.loading')}</p> : null}
      {(searching && memories.isError) || inventory.isError ? <p role="alert" className="mt-4">{t('learning.loadFailed')}</p> : null}
      {inventory.isSuccess && !(searching ? descriptors : rows).length ? <p className="mt-4 text-sm text-[color:var(--tx3)]">{t('learning.empty')}</p> : null}
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
        <ul className="space-y-1" aria-label={t('learning.saved')}>
          {(searching ? descriptors : rows).map(value => <li key={value.revisionId} data-testid={`learning-memory-${value.recordId}`}><button type="button"
            aria-pressed={selected === value.revisionId} className="w-full rounded border border-[color:var(--sep)] p-3 text-left"
            onClick={() => setSelected(value.revisionId)}>
            <p className="text-sm">{'descriptor' in value && typeof value.descriptor === 'string' ? value.descriptor
              : descriptors.find(item => item.recordId === value.recordId)?.descriptor ?? t('learning.unavailableMemory')}</p>
            <p className="mt-1 text-xs text-[color:var(--tx3)]">{t(`learning.states.${value.state}`)}</p>
          </button>{configuration.data?.canManage ? <button type="button" className="admin-button admin-button-secondary mt-1"
            onClick={() => setForgetting(value)}>{t('learning.forget')}</button> : null}</li>)}
          {!searching && inventory.hasNextPage ? <li><button type="button"
            className="admin-button admin-button-secondary" disabled={inventory.isFetchingNextPage}
            onClick={() => void inventory.fetchNextPage()}>{conversationText('list.loadMore')}</button></li> : null}
        </ul>
        <div className="min-w-0">
          {selected && loaded.isPending ? <p role="status">{t('learning.loading')}</p> : null}
          {loaded.isError || loaded.data?.status === 'not_materialised' ? <p role="alert">{t('learning.loadFailed')}</p> : null}
          {revision ? <article data-testid="learning-revision">
            <p className="mb-3 text-sm text-[color:var(--tx3)]">{t(`learning.states.${revision.state}`)}</p>
            <MessageMarkdown allowRemoteImages={false} renderInlineText={text => text}>
              {revision.markdown}
            </MessageMarkdown>
            {writable ? <div className="mt-4 flex gap-2">
              <button className="admin-button admin-button-secondary" type="button" onClick={() => setEditing(revision)}>{t('learning.edit')}</button>
              <button className="admin-button admin-button-danger" type="button" onClick={() => setForgetting(revision)}>{t('learning.forget')}</button>
            </div> : null}
          </article> : null}
        </div>
      </div>
    </> : <p className="mt-4 text-sm text-[color:var(--tx3)]">{t('learning.enableDescription')}</p>}
    {editing ? <LearningRevisionEditor revision={editing} close={() => setEditing(null)} save={async markdown => {
      const result = await actions.edit.mutateAsync({ expectedRevisionId: editing.revisionId,
        markdown, requestId: crypto.randomUUID() })
      if (result.revisionId) setSelected(result.revisionId)
      return result
    }} /> : null}
    <ConfirmDialog open={Boolean(forgetting)} title={t('learning.forgetTitle')} body={t('learning.forgetDescription')}
      confirmLabel={t('learning.forget')} cancelLabel={t('learning.cancel')} destructive pending={actions.forget.isPending}
      onCancel={() => setForgetting(null)} onConfirm={() => void forget()} />
  </section>
}
