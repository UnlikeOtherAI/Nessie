import { useState } from 'react'
import { Button } from '../../primitives/Button'
import { useTranslation } from 'react-i18next'
import { ScreenHeader, type ScreenHeaderProps } from '../../shared/ScreenHeader'
import { T3ProviderIcon } from './T3ProviderIcons'
import type { T3RespondPayload } from './T3RuntimeRequestCard'
import { T3SessionDrawerPanel, type T3HeaderDrawer } from './T3SessionDrawers'
import {
  T3SessionTimeline,
  type T3LocalMessageItem,
  type T3ProjectedTurnItemRow,
  type T3RuntimeRequestSummary,
} from './T3SessionTimeline'

export type { T3HeaderDrawer, T3LocalMessageItem, T3ProjectedTurnItemRow, T3RuntimeRequestSummary }

export type T3LocalProviderOption = {
  provider: string
  label?: string
  models: string[]
}

const PROVIDER_LABELS: Record<string, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex (OpenAI)',
  openai: 'OpenAI',
  claudeAgent: 'Claude Code',
  claude: 'Claude Code',
  acpRegistry: 'ACP Agent',
  gemini: 'Gemini',
}

const providerDisplayName = (provider: string, label?: string): string =>
  label || PROVIDER_LABELS[provider] || provider

export type T3SessionSurfaceProps = {
  title: string
  projectTitle?: string | null
  statusLabel?: string
  organizeAction?: NonNullable<ScreenHeaderProps['actions']>[number]
  machineLabel: string
  threadId: string
  branch?: string | null
  worktreePath?: string | null
  pullRequestCount?: number
  messages: readonly T3LocalMessageItem[]
  pendingSteers?: readonly T3LocalMessageItem[]
  items?: readonly T3ProjectedTurnItemRow[]
  hydratedItems?: Readonly<Record<string, Record<string, unknown>>>
  runtimeRequests?: readonly T3RuntimeRequestSummary[]
  historyCursor?: string | null
  hasMoreHistory?: boolean
  loadingEarlier?: boolean
  historyError?: string | null
  onLoadEarlier?: () => void
  onLoadItem?: (sourceThreadId: string, itemId: string) => Promise<void>
  onLoadWork?: (anchor: T3ProjectedTurnItemRow) => Promise<void>
  onRespond?: (payload: T3RespondPayload) => Promise<void>
  responding?: boolean
  activeRunId?: string | null
  interrupting?: boolean
  onInterrupt?: () => void
  bridgeReady?: boolean
  bridgeError?: string | null
  onInspect?: (kind: 'diff' | 'workspace') => Promise<unknown>
  providers: readonly T3LocalProviderOption[]
  selectedProvider: string
  selectedModel?: string | null
  onSelectProvider: (provider: string, model?: string) => void
  launchingAgentName?: string | null
  canSend?: boolean
  sendError?: string | null
  draft: string
  onDraftChange: (value: string) => void
  onSend: () => void
  onQueue?: () => void
  retrying?: boolean
  sending?: boolean
  onBack: () => void
  onOpenExternal?: () => void
  onOpenComputer?: () => void
  initialPickerOpen?: boolean
  initialDrawer?: T3HeaderDrawer
}

export const T3SessionSurface = ({
  title,
  projectTitle,
  statusLabel,
  organizeAction,
  machineLabel,
  threadId,
  branch,
  worktreePath,
  pullRequestCount = 0,
  messages,
  pendingSteers = [],
  items = [],
  hydratedItems = {},
  runtimeRequests = [],
  historyCursor,
  hasMoreHistory = false,
  loadingEarlier = false,
  historyError = null,
  onLoadEarlier,
  onLoadItem,
  onLoadWork,
  onRespond,
  responding = false,
  activeRunId = null,
  interrupting = false,
  onInterrupt,
  bridgeReady = false,
  bridgeError = null,
  onInspect,
  providers,
  selectedProvider,
  selectedModel,
  onSelectProvider,
  launchingAgentName,
  canSend = true,
  sendError,
  draft,
  onDraftChange,
  onSend,
  onQueue,
  retrying = false,
  sending = false,
  onBack,
  onOpenExternal,
  onOpenComputer,
  initialPickerOpen = false,
  initialDrawer = null,
}: T3SessionSurfaceProps) => {
  const { t } = useTranslation('dev')
  const [pickerOpen, setPickerOpen] = useState(initialPickerOpen)
  const [drawer, setDrawer] = useState<T3HeaderDrawer>(initialDrawer)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const subtitle = [projectTitle, machineLabel && t('t3Session.drawers.onMachine', { machine: machineLabel }), statusLabel]
    .filter(Boolean).join(' · ')
  const providerList = providers.length
    ? providers
    : []

  const toggleDrawer = (target: Exclude<T3HeaderDrawer, null>) => {
    setPickerOpen(false)
    setDrawer(current => (current === target ? null : target))
  }

  const headerActions: ScreenHeaderProps['actions'] = [
    ...(organizeAction ? [organizeAction] : []),
    {
      id: 'terminal', label: t('t3Session.drawers.terminal'), icon: 'code',
      compact: true, priority: 3, pressed: drawer === 'terminal', onSelect: () => toggleDrawer('terminal'),
    },
    {
      id: 'branches', label: t('t3Session.drawers.branchesTitle'), icon: 'merge',
      compact: true, priority: 2, pressed: drawer === 'branches', onSelect: () => toggleDrawer('branches'),
    },
    {
      id: 'folder', label: t('t3Session.drawers.workspaceAndFiles'), icon: 'folder',
      compact: true, priority: 1, pressed: drawer === 'folder', onSelect: () => toggleDrawer('folder'),
    },
  ]

  const copyText = (id: string, value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).catch(() => undefined)
    }
    setCopiedId(id)
    setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 1500)
  }

  const readOnlyHint = bridgeReady ? t('t3Session.ticketPlaceholder')
    : t('t3Session.steering.readOnlyInfo', { machine: machineLabel })
  const emptyMessage = bridgeError
    ? bridgeError
    : canSend
      ? (launchingAgentName
        ? t('t3Session.steering.connectedWithAgent', { machine: machineLabel, agent: launchingAgentName })
        : t('t3Session.steering.connected', { machine: machineLabel }))
      : readOnlyHint

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-[var(--panel)] text-[color:var(--tx)]"
      data-t3-session-surface="true"
      data-private-content="true"
    >
      <ScreenHeader
        actions={headerActions}
        backLabel={t('t3Session.back')}
        flowOwnsBack
        onBack={onBack}
        subtitle={subtitle || undefined}
        title={title}
      />

      {drawer ? (
        <T3SessionDrawerPanel
          drawer={drawer}
          machineLabel={machineLabel}
          projectTitle={projectTitle}
          threadId={threadId}
          branch={branch}
          worktreePath={worktreePath}
          pullRequestCount={pullRequestCount}
          bridgeReady={bridgeReady}
          onInspect={onInspect}
          copiedId={copiedId}
          onCopy={copyText}
          onClose={() => setDrawer(null)}
          onOpenComputer={onOpenComputer}
          onOpenExternal={onOpenExternal}
        />
      ) : null}

      {launchingAgentName ? (
        <div className="shrink-0 border-b border-[color:var(--sep)] bg-[var(--panel)] px-4 py-1.5 text-xs text-[color:var(--tx2)]">
          {t('t3Session.steering.managedBy', { agent: launchingAgentName })}
        </div>
      ) : null}

      {bridgeError && (items.length > 0 || messages.length > 0) ? (
        <div role="status" className="shrink-0 px-4 py-2 text-sm text-[color:var(--tx2)]">{bridgeError}</div>
      ) : null}

      <T3SessionTimeline
        key={threadId}
        items={items}
        hydratedItems={hydratedItems}
        runtimeRequests={runtimeRequests}
        fallbackMessages={messages}
        pendingSteers={pendingSteers}
        historyCursor={historyCursor}
        hasMoreHistory={hasMoreHistory}
        loadingEarlier={loadingEarlier}
        historyError={historyError}
        onLoadEarlier={onLoadEarlier}
        onLoadItem={onLoadItem}
        onLoadWork={onLoadWork}
        onRespond={onRespond}
        responding={responding}
        emptyMessage={emptyMessage}
        copiedId={copiedId}
        onCopy={copyText}
      />

      <div className="relative shrink-0 px-3 pb-3 pt-1">
        {sendError ? (
          <div role="alert" className="mb-2 rounded-xl border border-[color:var(--danger-border)] bg-[var(--danger-soft)] px-3 py-1.5 text-xs text-[color:var(--danger-text)]">
            {sendError}
          </div>
        ) : null}

        {pickerOpen && canSend && !sending && !retrying ? (
          <div
            role="menu"
            className="absolute bottom-[74px] right-4 z-[var(--layer-popover)] max-h-[280px] min-w-[240px] overflow-y-auto rounded-2xl border border-[color:var(--sep)] bg-[var(--panel)] p-1.5 shadow-2xl"
          >
            <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
              {t('t3Session.availableProviders')}
            </div>
            {providerList.map(option => {
              const models = option.models.length ? option.models : [undefined]
              return models.map(model => {
                const active = option.provider === selectedProvider
                  && (model === undefined ? !selectedModel : model === selectedModel)
                return (
                  <button
                    key={`${option.provider}:${model ?? 'default'}`}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      onSelectProvider(option.provider, model)
                      setPickerOpen(false)
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm ${
                      active ? 'bg-[var(--panel-soft)] text-[color:var(--tx)]' : 'text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]'
                    }`}
                  >
                    <T3ProviderIcon provider={option.provider} model={model} size={16} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{providerDisplayName(option.provider, option.label)}</span>
                      {model ? (
                        <span className="block truncate text-[11px] text-[color:var(--tx3)]">{model}</span>
                      ) : null}
                    </span>
                    {active ? <span className="text-xs text-[color:var(--accent)]">✓</span> : null}
                  </button>
                )
              })
            })}
          </div>
        ) : null}

        <form
          onSubmit={event => {
            event.preventDefault()
            if (canSend && draft.trim() && !sending) onSend()
          }}
          className="flex items-center gap-2 rounded-3xl border border-[color:var(--sep)] bg-[var(--panel)] px-3 py-1.5 shadow-lg"
        >
          <textarea
            rows={1}
            value={draft}
            disabled={!canSend}
            onChange={event => onDraftChange(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                if (canSend && draft.trim() && !sending) onSend()
              }
            }}
            placeholder={canSend
              ? t(activeRunId ? 't3Session.steerPlaceholder' : 't3Session.askAnything')
              : t(bridgeReady ? 't3Session.ticketPlaceholder' : 't3Session.readOnlyPlaceholder')}
            aria-label={t('t3Session.composerLabel')}
            className="max-h-28 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[15px] text-[color:var(--tx)] placeholder-[var(--tx3)] focus:outline-none disabled:opacity-60"
          />
          <button
            type="button"
            disabled={!canSend || sending || retrying || !providers.length}
            onClick={() => {
              setDrawer(null)
              setPickerOpen(v => !v)
            }}
            aria-label={t('t3Session.chooseProvider')}
            aria-expanded={pickerOpen}
            title={
              selectedModel
                ? `${providerDisplayName(selectedProvider)} · ${selectedModel}`
                : providerDisplayName(selectedProvider)
            }
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 hover:bg-[var(--overlay-weak)]"
          >
            <T3ProviderIcon provider={selectedProvider} model={selectedModel} size={17} />
            <svg
              width="11"
              height="11"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m4 6 4 4 4-4" />
            </svg>
          </button>
          {onQueue && draft.trim() ? (
            <Button type="button" compact disabled={!canSend || sending} onClick={onQueue}>
              {t('t3Session.queue')}
            </Button>
          ) : null}
          {retrying ? (
            <Button type="submit" compact disabled={!canSend || sending}>
              {t('newSession.retry')}
            </Button>
          ) : activeRunId && onInterrupt && !draft.trim() ? (
            <button
              type="button"
              disabled={interrupting}
              onClick={onInterrupt}
              aria-label={t('t3Session.stop')}
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--danger-soft)] px-3 text-xs font-medium text-[color:var(--tx)] hover:bg-[var(--danger-border)] disabled:opacity-50"
            >
              <span className="size-2.5 rounded-[2px] bg-current" />
              {t('t3Session.stop')}
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend || !draft.trim() || sending}
              aria-label={t('t3Session.send')}
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                canSend && draft.trim() && !sending
                  ? 'bg-[var(--accent)] text-[color:var(--on-accent)] hover:bg-[var(--accent-hover)]'
                  : 'bg-[var(--panel-soft)] text-[color:var(--tx3)]'
              }`}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          )}
        </form>
      </div>
    </div>
  )
}
