import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { T3ProviderIcon } from './T3ProviderIcons'
import { T3SessionDrawerPanel, type T3HeaderDrawer } from './T3SessionDrawers'

export type { T3HeaderDrawer }

export type T3LocalProviderOption = {
  provider: string
  models: string[]
}

export type T3LocalMessageItem = {
  id: string
  kind: 'user' | 'assistant' | 'tool' | 'status'
  text: string
  at: string | null
  steered?: boolean
  notifiedAgent?: string | null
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

const providerDisplayName = (provider: string): string =>
  PROVIDER_LABELS[provider] ?? provider

const formatClockTime = (iso: string | null): string => {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date)
}

export type T3SessionSurfaceProps = {
  title: string
  projectTitle?: string | null
  machineLabel: string
  threadId: string
  branch?: string | null
  pullRequestCount?: number
  messages: readonly T3LocalMessageItem[]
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
  sending?: boolean
  onBack: () => void
  onOpenExternal?: () => void
  onOpenComputer?: () => void
  initialPickerOpen?: boolean
  initialDrawer?: T3HeaderDrawer
}

/**
 * T3 mobile-parity session interface: glass header bar with working Terminal,
 * Branches/Git and Folder drawers, conversation timeline with right-aligned
 * user bubbles + Steer timestamps + Copy, silent agent-steering indicator,
 * and floating composer pill with provider/model picker.
 */
export const T3SessionSurface = ({
  title,
  projectTitle,
  machineLabel,
  threadId,
  branch,
  pullRequestCount = 0,
  messages,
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
  const subtitle = [projectTitle, machineLabel].filter(Boolean).join(' · ')
  const providerList = providers.length
    ? providers
    : [{ provider: selectedProvider || 'antigravity', models: selectedModel ? [selectedModel] : [] }]

  const toggleDrawer = (target: Exclude<T3HeaderDrawer, null>) => {
    setPickerOpen(false)
    setDrawer(current => (current === target ? null : target))
  }

  const copyText = (id: string, value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).catch(() => undefined)
    }
    setCopiedId(id)
    setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 1500)
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-[#09090b] text-[#f4f4f5]"
      style={{
        '--tx': '#f4f4f5',
        '--tx2': '#a1a1aa',
        '--tx3': '#71717a',
        '--border': 'rgba(255,255,255,0.09)',
      } as CSSProperties}
      data-t3-session-surface="true"
      data-private-content="true"
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-white/10 px-3 py-2.5">
        <button
          type="button"
          onClick={onBack}
          aria-label={t('t3Session.back')}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-[#f4f4f5] hover:bg-white/10"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <div className="min-w-0 flex-1">
          <h1
            className="truncate text-[16px] font-semibold leading-tight text-[#f4f4f5]"
            title={title}
          >
            {title}
          </h1>
          {subtitle ? <p className="truncate text-xs text-[#71717a]">{subtitle}</p> : null}
        </div>
        <div className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[#d4d4d8]">
          <button
            type="button"
            onClick={() => toggleDrawer('terminal')}
            title={t('t3Session.drawers.terminal')}
            aria-label={t('t3Session.drawers.terminal')}
            aria-expanded={drawer === 'terminal'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
              drawer === 'terminal' ? 'bg-white/15 text-white' : 'hover:bg-white/10 hover:text-white'
            }`}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="2" y="3" width="12" height="10" rx="2" />
              <path d="m5 6.5 2 1.7-2 1.7M8.5 10h2.5" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => toggleDrawer('branches')}
            title={t('t3Session.drawers.branchesTitle')}
            aria-label={t('t3Session.drawers.branchesTitle')}
            aria-expanded={drawer === 'branches'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
              drawer === 'branches' ? 'bg-white/15 text-white' : 'hover:bg-white/10 hover:text-white'
            }`}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="4.5" cy="4" r="1.5" />
              <circle cx="4.5" cy="12" r="1.5" />
              <circle cx="11.5" cy="12" r="1.5" />
              <path d="M4.5 5.5v5M11.5 10.5V7a2 2 0 0 0-2-2H8" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => toggleDrawer('folder')}
            title={t('t3Session.drawers.workspaceAndFiles')}
            aria-label={t('t3Session.drawers.workspaceAndFiles')}
            aria-expanded={drawer === 'folder'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
              drawer === 'folder' ? 'bg-white/15 text-white' : 'hover:bg-white/10 hover:text-white'
            }`}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2.5 4.5a1.5 1.5 0 0 1 1.5-1.5h2.6l1.4 1.5H12a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5v-7Z" />
            </svg>
          </button>
        </div>
      </header>

      {drawer ? (
        <T3SessionDrawerPanel
          drawer={drawer}
          machineLabel={machineLabel}
          projectTitle={projectTitle}
          threadId={threadId}
          branch={branch}
          pullRequestCount={pullRequestCount}
          copiedId={copiedId}
          onCopy={copyText}
          onClose={() => setDrawer(null)}
          onOpenComputer={onOpenComputer}
          onOpenExternal={onOpenExternal}
        />
      ) : null}

      {launchingAgentName ? (
        <div className="shrink-0 border-b border-white/10 bg-[#18181b] px-4 py-1.5 text-xs text-[#a1a1aa]">
          {t('t3Session.steering.managedBy', { agent: launchingAgentName })}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <p className="text-sm text-[#71717a]">
            {canSend
              ? (launchingAgentName
                ? t('t3Session.steering.connectedWithAgent', {
                  machine: machineLabel,
                  agent: launchingAgentName,
                })
                : t('t3Session.steering.connected', { machine: machineLabel }))
              : t('t3Session.steering.readOnlyInfo', { machine: machineLabel })}
          </p>
        ) : (
          messages.map(item => {
            if (item.kind === 'user') {
              return (
                <div key={item.id} className="flex flex-col items-end gap-1">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-[#27272a] px-3.5 py-2.5 text-[14.5px] leading-relaxed text-[#f4f4f5]">
                    {item.text}
                  </div>
                  <div className="flex items-center gap-1.5 pr-1 text-[11px] text-[#71717a]">
                    {item.steered ? <span>{t('t3Session.steering.steerTag')}</span> : null}
                    {item.at ? <span>{formatClockTime(item.at)}</span> : null}
                    {item.notifiedAgent ? (
                      <span>{t('t3Session.steering.notified', { agent: item.notifiedAgent })}</span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => copyText(item.id, item.text)}
                      aria-label={t('t3Session.copyMessage')}
                      className="rounded px-1 text-[#71717a] hover:bg-white/10 hover:text-[#d4d4d8]"
                    >
                      {copiedId === item.id ? '✓' : t('t3Session.copy')}
                    </button>
                  </div>
                </div>
              )
            }
            return (
              <div key={item.id} className="flex flex-col gap-1.5">
                <div className="whitespace-pre-wrap text-[14.5px] leading-relaxed text-[#e4e4e7]">
                  {item.text}
                </div>
                <div className="flex items-center gap-3 text-[11px] text-[#71717a]">
                  {item.at ? <span>{formatClockTime(item.at)}</span> : null}
                  <button
                    type="button"
                    onClick={() => copyText(item.id, item.text)}
                    aria-label={t('t3Session.copyMessage')}
                    className="rounded px-1 text-[#71717a] hover:bg-white/10 hover:text-[#d4d4d8]"
                  >
                    {copiedId === item.id ? t('t3Session.copied') : t('t3Session.copy')}
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>

      <div className="relative shrink-0 px-3 pb-3 pt-1">
        {sendError ? (
          <div role="alert" className="mb-2 rounded-xl border border-red-500/30 bg-red-950/60 px-3 py-1.5 text-xs text-red-200">
            {sendError}
          </div>
        ) : null}

        {pickerOpen ? (
          <div
            role="menu"
            className="absolute bottom-[74px] right-4 z-[var(--layer-popover)] max-h-[280px] min-w-[240px] overflow-y-auto rounded-2xl border border-white/15 bg-[#18181b] p-1.5 shadow-2xl"
          >
            <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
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
                      active ? 'bg-white/10 text-white' : 'text-[#d4d4d8] hover:bg-white/5'
                    }`}
                  >
                    <T3ProviderIcon provider={option.provider} model={model} size={16} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{providerDisplayName(option.provider)}</span>
                      {model ? (
                        <span className="block truncate text-[11px] text-[#71717a]">{model}</span>
                      ) : null}
                    </span>
                    {active ? <span className="text-xs text-[#38bdf8]">✓</span> : null}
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
          className="flex items-center gap-2 rounded-3xl border border-white/15 bg-[#18181b] px-3 py-1.5 shadow-lg"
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
            placeholder={canSend ? t('t3Session.askAnything') : t('t3Session.readOnlyPlaceholder')}
            aria-label={t('t3Session.composerLabel')}
            className="max-h-28 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[15px] text-[#f4f4f5] placeholder-[#71717a] focus:outline-none disabled:opacity-60"
          />
          <button
            type="button"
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
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 hover:bg-white/10"
          >
            <T3ProviderIcon provider={selectedProvider} model={selectedModel} size={17} />
            <svg
              width="11"
              height="11"
              viewBox="0 0 16 16"
              fill="none"
              stroke="#a1a1aa"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m4 6 4 4 4-4" />
            </svg>
          </button>
          <button
            type="submit"
            disabled={!canSend || !draft.trim() || sending}
            aria-label={t('t3Session.send')}
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
              canSend && draft.trim() && !sending
                ? 'bg-[#f4f4f5] text-[#09090b] hover:bg-white'
                : 'bg-white/10 text-[#71717a]'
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
        </form>
      </div>
    </div>
  )
}
