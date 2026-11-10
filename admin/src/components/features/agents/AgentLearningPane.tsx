import { PaginationFooter } from '../../shared/PaginationFooter'
import { usePagedListReset } from '../../../facades/pagination/usePagedList'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { AGENT_MEMORY_SCOPES, type AgentMemoryItem, type AgentMemoryScope } from '@nessie/schemas'
import {
  useAgentMemories,
  useAgentMemory,
  useAgentMemorySettings,
  useUpdateAgentMemorySettings,
} from '../../../facades/memory/hooks'
import { useViewport } from '../../../hooks/useViewport'
import { useTabParam } from '../../../navigation/useTabParam'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { TabBar } from '../../primitives/TabBar'
import { EmptyState } from '../../shared/EmptyState'
import { PageBody, PageFooter } from '../../shared/PageBody'
import { AgentMemoryDetail } from './AgentMemoryDetail'
import { memoryErrorText, memoryStateLabel } from './memory-labels'

/** Memory's own page in Apps › Integrations: the connection and Check connection. */
export const MEMORY_SETTINGS_PATH = '/admin/apps/integrations/memory'

const MemoryRow = ({ item, onSelect, selected }: {
  item: AgentMemoryItem
  onSelect: (revisionId: string) => void
  selected: boolean
}) => {
  const { t } = useTranslation('agents')
  return (
    <li>
      <button
        aria-pressed={selected}
        className={[
          'grid w-full gap-1 rounded-[var(--radius-md)] border p-3 text-left',
          selected
            ? 'border-[color:var(--accent)] bg-[color:var(--overlay-weak)]'
            : 'border-[color:var(--sep)] hover:bg-[color:var(--overlay-weak)]',
        ].join(' ')}
        onClick={() => onSelect(item.revisionId)}
        type="button"
      >
        {item.slot ? <span className="text-xs font-medium text-[color:var(--tx3)]">{t(`memories.slots.${item.slot}`)}</span> : null}
        <span className="line-clamp-3 text-sm text-[color:var(--tx)]">{item.text}</span>
        <span className="text-xs text-[color:var(--tx3)]">
          {t(`memories.roles.${item.role}`)} · {memoryStateLabel(item, t)}
          {item.otherAgent ? ` · ${t('memories.byAnotherAgent')}` : ''}
        </span>
      </button>
    </li>
  )
}

const RowGroup = ({ items, label, onSelect, selected }: {
  items: AgentMemoryItem[]
  label: string
  onSelect: (revisionId: string) => void
  selected: string | null
}) => items.length === 0 ? null : (
  <section className="grid gap-1.5">
    <h3 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">{label}</h3>
    <ul aria-label={label} className="grid gap-1.5">
      {items.map((item) => (
        <MemoryRow item={item} key={item.revisionId} onSelect={onSelect} selected={selected === item.revisionId} />
      ))}
    </ul>
  </section>
)

/**
 * The agent profile's Memories tab (docs/standards/agent-memories.md):
 * the agent's memory switch, then what it
 * keeps — the person's own card and what it learned with them, or what it
 * keeps for the team — each readable whole with where it was learned, and
 * correctable or forgettable by whoever may change it. Everything is read as
 * the person looking, so it holds only what they could open anyway.
 */
export const AgentLearningPane = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('agents')
  const switchDescription = useId()
  const settings = useAgentMemorySettings(agentId)
  const update = useUpdateAgentMemorySettings(agentId)
  const [scope, setScope] = useTabParam<AgentMemoryScope>('memoryScope', AGENT_MEMORY_SCOPES, 'personal')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<{ revisionId: string; scope: AgentMemoryScope } | null>(null)
  const [notice, setNotice] = useState<'saved' | 'corrected' | 'forgotten' | null>(null)
  const selected = selection?.scope === scope ? selection.revisionId : null
  const connection = settings.data?.connection
  const ready = Boolean(connection?.configured && connection.identityReady)
  const memories = useAgentMemories(agentId, scope, query, ready)
  const personal = useAgentMemories(agentId, scope, query, true, 'local')
  const procedures = useAgentMemories(agentId, scope, query, true, 'learned')
  const resetSaved = usePagedListReset('saved-')
  const resetLearned = usePagedListReset('learned-')
  const resetProcedures = usePagedListReset('procedures-')
  const resetPages = () => { resetSaved(); resetLearned(); resetProcedures() }
  const detail = useAgentMemory(agentId, selected)
  const detailRef = useRef<HTMLDivElement>(null)
  const sideBySide = useViewport().atLeast.lg

  // On a narrow screen the reading pane sits under the list: bring it into view.
  useEffect(() => {
    if (!selected || sideBySide) return
    detailRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [selected, sideBySide])

  const select = (revisionId: string) => {
    setNotice(null)
    setSelection({ revisionId, scope })
  }
  const chooseScope = (next: AgentMemoryScope) => {
    resetPages()
    setScope(next)
    setSearch('')
    setQuery('')
    setNotice(null)
  }
  const card = memories.query.data?.data.card ?? null
  const records = memories.items
  const saved = personal.items
  const nothing = personal.query.isSuccess && (!ready || memories.query.isSuccess) && saved.length === 0
    && procedures.query.isSuccess && procedures.items.length === 0
    && records.length === 0 && !card?.slots.length && !card?.entries.length

  return (
    <section aria-label={t('memories.title')} className="flex h-full min-h-0 flex-col" data-testid="agent-memories">
      <PageBody className="gap-4">
        <p className="max-w-2xl text-sm text-[color:var(--tx3)]">{t('memories.description')}</p>
        {settings.data ? (
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Switch
                checked={settings.data.enabled}
                describedBy={switchDescription}
                disabled={!settings.data.canChange || update.isPending}
                label={t('memories.switchLabel')}
                onChange={(enabled) => {
                  // A refusal stays on screen below the switch (`update.error`).
                  void update.mutateAsync(enabled).catch(() => undefined)
                }}
              />
              <span className="font-medium text-[color:var(--tx)]">{t('memories.switchLabel')}</span>
              <span className="text-[color:var(--tx3)]">
                {t(settings.data.enabled ? 'memories.switchOn' : 'memories.switchOff')}
              </span>
            </div>
            <p className="text-xs text-[color:var(--tx3)]" id={switchDescription}>
              {settings.data.canChange ? t('memories.switchDescription') : settings.data.refusal}
            </p>
          </div>
        ) : null}
        <p className="text-sm text-[color:var(--tx3)]">{t('memories.localAvailable')}</p>
        {update.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{memoryErrorText(update.error, t)}</p> : null}
        {settings.isPending ? <p role="status">{t('memories.loading')}</p> : null}
        {settings.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{memoryErrorText(settings.error, t)}</p> : null}
        {connection && !connection.configured ? (
          <Notice data-testid="memory-not-configured" size="sm" tone="warning">
            {t('memories.notConfigured')}{' '}
            <Link className="text-[color:var(--lnk)] hover:underline" to={MEMORY_SETTINGS_PATH}>{t('memories.openSettings')}</Link>
          </Notice>
        ) : null}
        {connection?.configured && !connection.identityReady ? (
          <Notice size="sm" tone="warning">{t('memories.identityRequired')}</Notice>
        ) : null}
        {settings.data ? (
          <>
            <TabBar
              ariaLabel={t('memories.scope')}
              items={[
                { label: t('memories.personal'), value: 'personal' },
                { label: t('memories.shared'), value: 'shared' },
              ]}
              onChange={chooseScope}
              size="sm"
              value={scope}
            />
            <p className="-mt-2 text-sm text-[color:var(--tx3)]">
              {t(scope === 'personal' ? 'memories.personalDescription' : 'memories.sharedDescription')}
            </p>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                resetPages()
                setQuery(search.trim())
              }}
              role="search"
            >
              <input
                aria-label={t('memories.search')}
                className="admin-input min-w-0 flex-1"
                maxLength={2000}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('memories.search')}
                value={search}
              />
              <button className="admin-button admin-button-secondary" disabled={memories.query.isFetching} type="submit">
                {t('memories.searchButton')}
              </button>
              {query ? (
                <button className="admin-button admin-button-secondary" onClick={() => { resetPages(); setSearch(''); setQuery('') }} type="button">
                  {t('memories.clearSearch')}
                </button>
              ) : null}
            </form>
            {notice === 'forgotten' ? <Notice role="status" size="sm" tone="success">{t('memories.forgotten')}</Notice> : null}
            <div className="grid gap-4 lg:grid-cols-[minmax(14rem,2fr)_minmax(0,3fr)]">
              <div className="grid content-start gap-4" data-testid="memory-list">
                {personal.query.isPending ? <p role="status">{t('memories.loading')}</p> : null}
                {personal.query.isError ? (
                  <p className="text-sm text-[color:var(--danger-text)]" role="alert">{memoryErrorText(personal.query.error, t)}</p>
                ) : null}
                <RowGroup items={saved} label={t('memories.savedPreferences')} onSelect={select} selected={selected} />
                {procedures.query.isError ? (
                  <p className="text-sm text-[color:var(--danger-text)]" role="alert">
                    {memoryErrorText(procedures.query.error, t)}
                  </p>
                ) : null}
                <RowGroup items={procedures.items} label={t('memories.procedures')} onSelect={select} selected={selected} />
                {ready && memories.query.isPending ? <p role="status">{t('memories.loading')}</p> : null}
                {ready && memories.query.isError ? (
                  <p className="text-sm text-[color:var(--danger-text)]" role="alert">{memoryErrorText(memories.query.error, t)}</p>
                ) : null}
                {nothing ? <EmptyState>{t(query ? 'memories.emptySearch' : 'memories.empty')}</EmptyState> : null}
                {card ? (
                  <>
                    <RowGroup items={card.slots} label={t('memories.card')} onSelect={select} selected={selected} />
                    <RowGroup items={card.entries} label={t('memories.cardEntries')} onSelect={select} selected={selected} />
                    {card.omitted > 0 ? <p className="text-xs text-[color:var(--tx3)]">{t('memories.cardOmitted')}</p> : null}
                  </>
                ) : null}
                <RowGroup
                  items={records}
                  label={t(scope === 'personal' ? 'memories.learned' : 'memories.keptForTeam')}
                  onSelect={select}
                  selected={selected}
                />
              </div>
              {/* Beside a long list the reading pane stays in view; under it, it is scrolled to. */}
              <div className="min-w-0 scroll-mt-4 lg:sticky lg:top-0 lg:self-start" ref={detailRef}>
                {!selected && !nothing && personal.query.isSuccess ? (
                  <p className="text-sm text-[color:var(--tx3)]">{t('memories.select')}</p>
                ) : null}
                {selected && detail.isPending ? <p role="status">{t('memories.loading')}</p> : null}
                {selected && detail.isError ? (
                  <p className="text-sm text-[color:var(--danger-text)]" role="alert">{memoryErrorText(detail.error, t)}</p>
                ) : null}
                {notice === 'saved' || notice === 'corrected' ? (
                  <Notice className="mb-3" role="status" size="sm" tone="success">
                    {t(notice === 'corrected' ? 'memories.corrected' : 'memories.saved')}
                  </Notice>
                ) : null}
                {detail.data && selected ? (
                  <AgentMemoryDetail
                    agentId={agentId}
                    key={detail.data.revisionId}
                    memory={detail.data}
                    onChanged={({ forgotten, revisionId, state }) => {
                      setNotice(forgotten ? 'forgotten' : state === 'active' ? 'corrected' : 'saved')
                      setSelection(revisionId ? { revisionId, scope } : null)
                    }}
                  />
                ) : null}
              </div>
            </div>
          </>
        ) : null}
      </PageBody>
      {settings.data ? <PageFooter>
        <PaginationFooter compact {...procedures} label={`${t('memories.procedures')} · ${procedures.label}`} />
        {scope === 'personal' ? <PaginationFooter compact {...personal}
          label={`${t('memories.savedPreferences')} · ${personal.label}`} /> : null}
        {ready ? <PaginationFooter compact {...memories}
          label={`${t(scope === 'personal' ? 'memories.learned' : 'memories.keptForTeam')} · ${memories.label}`} /> : null}
      </PageFooter> : null}
    </section>
  )
}
