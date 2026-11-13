import { Skeleton } from '../../../primitives/Skeleton'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { CrmWatchConfigSchema, type CrmRecordWatch, type CrmWatchConfig } from '@nessie/schemas'
import { useAgents } from '../../../../facades/agents/queries'
import type { useCrmRecordWatch } from '../../../../facades/comms-crm/watch'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Select, Textarea } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { RecipientBar } from '../../../shared/RecipientBar'

type WatchSource = ReturnType<typeof useCrmRecordWatch>
const defaults: CrmWatchConfig = { enabled: true, level: 'any', criteria: '', target: 'me', agentId: null }
const WatchForm = ({ watch, update, targets, canEnable, recordLoading, onClose, onReload }: {
  watch: CrmRecordWatch | null;
  canEnable: boolean; recordLoading: boolean;
  targets: WatchSource['targets']; update: WatchSource['update']; onClose: () => void; onReload: () => void }) => {
  const { t } = useTranslation('commsCrm')
  const { t: commonT } = useTranslation('common')
  const { token } = useAuthSession()
  const [draft, setDraft] = useState<CrmWatchConfig>(() => watch ? { enabled: watch.enabled,
    level: watch.level, criteria: watch.criteria, target: watch.target, agentId: watch.agentId } : defaults)
  const [revision] = useState(watch?.revision ?? null)
  const actions = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (update.isError || !canEnable) actions.current?.scrollIntoView({ block: 'nearest' })
  }, [canEnable, update.error, update.isError])
  const agents = useAgents({ enabled: draft.target === 'agent' })
  const eligible = (agents.data ?? []).filter(agent => agent.agentKind === 'shared'
    && targets.data?.agentIds.includes(agent.id))
  const save = async (config = draft) => {
    const { enabled, level, criteria, target, agentId } = config
    try { await update.mutateAsync({ enabled, level, criteria, target, agentId,
      expectedRevision: revision }); onClose() } catch { /* Keep the form. */ }
  }
  const changed = update.error instanceof ApiClientError
    && ['CRM_WATCH_CHANGED', 'CRM_SCHEMA_CHANGED', 'CRM_AUTHORITY_CHANGED'].includes(update.error.code ?? '')
  return <form id="crm-record-watch-form" className="grid gap-5" onSubmit={event => {
    event.preventDefault(); void save({ ...draft, enabled: true })
  }}>
    {!canEnable ? <div role="status" className="grid gap-2 text-sm text-[color:var(--tx2)]">
      {recordLoading ? <Skeleton label={t('watch.recordLoading')} variant="detail" />
        : <p>{t(!watch ? 'watch.recordUnavailableNew' : watch.enabled
          ? 'watch.recordUnavailable' : 'watch.recordUnavailablePaused')}</p>}
      {!recordLoading ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
        onClick={onReload}>{commonT('retry')}</button> : null}
    </div> : null}
    <fieldset disabled={update.isPending || !canEnable} className="grid gap-5">
      <FormField label={t('watch.changes')} help={t(`watch.levelHelp.${draft.level}`)}>
        <Select value={draft.level} onChange={event => setDraft(current => ({ ...current,
          level: event.target.value as CrmWatchConfig['level'] }))}>
          {(['any', 'structure', 'significant', 'custom'] as const).map(level =>
            <option key={level} value={level}>{t(`watch.levels.${level}`)}</option>)}
        </Select>
      </FormField>
      {draft.level === 'custom' ? <FormField label={t('watch.criteria')} required>
        <Textarea value={draft.criteria} rows={3} maxLength={2000} required
          placeholder={t('watch.criteriaPlaceholder')}
          onChange={event => setDraft(current => ({ ...current, criteria: event.target.value }))} />
      </FormField> : null}
      {draft.level === 'significant' || draft.level === 'custom'
        ? <p className="text-sm text-[color:var(--tx3)]">{t('watch.modelHelp')}</p> : null}
      <FormField label={t('watch.destination')} help={t(draft.target === 'me' ? 'watch.messageHelp' : 'watch.agentHelp')}>
        <Select value={draft.target} onChange={event => setDraft(current => ({ ...current,
          target: event.target.value as CrmWatchConfig['target'], agentId: null }))}>
          <option value="me">{t('watch.messageMe')}</option>
          <option value="agent">{t('watch.tellAgent')}</option>
        </Select>
      </FormField>
      {draft.target === 'agent' ? <QueryState query={targets}
        loadingLabel={t('loading')} errorLabel={t('watch.agentsFailed')}>
        {() => <QueryState query={agents} isEmpty={agents.isSuccess && targets.isSuccess && eligible.length === 0}
        emptyLabel={t('watch.noAgents')} loadingLabel={t('loading')} errorLabel={t('watch.agentsFailed')}>
        {() => <RecipientBar agents={eligible} users={[]} token={token}
          label={t('watch.agent')} placeholder={t('watch.chooseAgent')} closeAfterSelection single
          disabled={update.isPending || !canEnable}
          recipients={draft.agentId ? [{ kind: 'agent', id: draft.agentId }] : []}
          onChange={recipients => setDraft(current => ({ ...current,
            agentId: recipients.at(-1)?.id ?? null }))} />}
      </QueryState>}
      </QueryState> : null}
    </fieldset>
    {!watch || watch.enabled ? <p className="text-sm text-[color:var(--tx3)]">
      {t(watch ? 'watch.fromNow' : 'watch.startHelp')}</p> : null}
    {update.isError ? <div role="alert" className="grid gap-2 text-sm text-[color:var(--danger)]">
      <p>{t(changed ? 'watch.changedElsewhere' : 'watch.saveFailed')}</p>
      {changed ? <button type="button" className="admin-button admin-button-primary justify-self-start"
        onClick={onReload}>{t('watch.reload')}</button> : null}
    </div> : null}
    <div ref={actions} className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary" disabled={update.isPending
        || !canEnable || changed || !CrmWatchConfigSchema.safeParse({ ...draft, enabled: true }).success}>
        {t(watch ? watch.enabled ? watch.health === 'ok' || watch.health === 'unavailable'
          ? 'watch.save' : 'watch.restart' : 'watch.resume' : 'watch.start')}</button>
      {watch?.enabled ? <button type="button" className="admin-button admin-button-secondary"
        disabled={update.isPending || changed} onClick={() => void save({ ...watch, enabled: false })}>
        {t('watch.pause')}</button> : null}
      <button type="button" className="admin-button admin-button-secondary"
        disabled={update.isPending} onClick={onClose}>{t('fields.cancel')}</button>
    </div>
  </form>
}

export const CrmRecordWatchDialog = ({ source, recordLoading, onClose }: {
  source: WatchSource; recordLoading: boolean; onClose: () => void }) => {
  const { t } = useTranslation('commsCrm')
  const [generation, setGeneration] = useState(0)
  const watch = source.query.data?.watch
  return <Dialog open title={t('watch.title')} onClose={onClose} dismissDisabled={source.update.isPending}>
    <div className="grid gap-4">
      {watch ? <p role="status" className="text-sm text-[color:var(--tx2)]">
        {t(!watch.enabled ? 'watch.paused' : `watch.health.${watch.health}`)}</p> : null}
      <QueryState query={source.query} loadingLabel={t('loading')} errorLabel={t('watch.loadFailed')}>
        {() => <WatchForm key={generation} watch={source.query.data?.watch ?? null}
          update={source.update} targets={source.targets} canEnable={source.canEnable} recordLoading={recordLoading}
          onClose={onClose} onReload={() => { void source.reload().then(() => {
            source.update.reset(); setGeneration(value => value + 1)
          }) }} />}
      </QueryState>
    </div>
  </Dialog>
}
