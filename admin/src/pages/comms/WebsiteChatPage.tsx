import { Skeleton } from '../../components/primitives/Skeleton'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint, WebsiteChatWidget } from '@nessie/schemas'

import { useWebsiteChatEditor } from '../../components/features/comms/website-chat/useWebsiteChatEditor'
import { WebsiteChatHelpRail } from '../../components/features/comms/website-chat/WebsiteChatHelpRail'
import {
  WebsiteChatInstallSection, WebsiteChatRemoveSection,
} from '../../components/features/comms/website-chat/WebsiteChatInstallSection'
import { WebsiteChatIntakeSection } from '../../components/features/comms/website-chat/WebsiteChatIntakeSection'
import { WebsiteChatLimitsSection } from '../../components/features/comms/website-chat/WebsiteChatLimitsSection'
import { WebsiteChatTranslations } from '../../components/features/comms/website-chat/WebsiteChatTranslations'
import { WebsiteChatLookSection } from '../../components/features/comms/website-chat/WebsiteChatLookSection'
import {
  WebsiteChatPreview, type WebsiteChatPreviewState,
} from '../../components/features/comms/website-chat/WebsiteChatPreview'
import {
  hostnameOfOrigin, websiteChatPreviewConfig,
} from '../../components/features/comms/website-chat/website-chat-snippet'
import { Sheet } from '../../components/overlays/Sheet'
import { Icon } from '../../components/primitives/icons'
import { Pill } from '../../components/primitives/Pill'
import { HelpRailLayout, useHelpRail } from '../../components/shared/HelpRail'
import { PageBody } from '../../components/shared/PageBody'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useCommsEndpointAgents } from '../../facades/comms/agents'
import { useWebsiteChatWidget } from '../../facades/comms/website-chat'
import { WebsiteChatAnswersSection } from './WebsiteChatAnswersSection'
import { ChannelServicesSection } from '../../components/features/comms/services/ChannelServicesSection'

/**
 * The steps and the preview stand side by side from this content width: a
 * 1280px screen leaves the admin's centred column about 900px once the rail
 * and the sidebar have theirs, and that is where the preview earns its place.
 */
const TWO_COLUMNS_FROM = 820

export type WebsiteChatPageFixture = {
  initialHelpOpen?: boolean
  initialPreview?: WebsiteChatPreviewState
}

/**
 * The page a website chat is designed on (docs/plans/2026-10-16-website-chat/admin.md):
 * five steps a person would say out loud beside the real widget, scaled.
 * Wide enough, the preview is the second column; otherwise it is one press
 * away in the header and opens over the page. The help rail starts closed
 * here — the preview is this page's explanation — and remembers a choice.
 */
export const WebsiteChatPageBody = ({ endpoint, fixture, widget }: {
  endpoint: CommsEndpoint
  fixture?: WebsiteChatPageFixture
  widget: WebsiteChatWidget
}) => {
  const { t, i18n } = useTranslation('websiteChat')
  const { t: tc } = useTranslation('common')
  const editor = useWebsiteChatEditor(endpoint.id, widget)
  const help = useHelpRail('website-chat', fixture?.initialHelpOpen, false)
  const agents = useCommsEndpointAgents(endpoint.id, endpoint.canManageAgents)
  const [preview, setPreview] = useState<WebsiteChatPreviewState>(fixture?.initialPreview ?? 'closed')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [previewLanguage, setPreviewLanguage] = useState(i18n.resolvedLanguage ?? i18n.language)
  const stackRef = useRef<HTMLDivElement>(null)
  const [twoColumns, setTwoColumns] = useState(true)

  useEffect(() => {
    const stack = stackRef.current
    if (!stack) return undefined
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      setTwoColumns(width >= TWO_COLUMNS_FROM)
    })
    observer.observe(stack)
    return () => observer.disconnect()
  }, [])

  const { draft } = editor
  const responder = agents.data?.agents.find((agent) => agent.mode === 'auto') ?? null
  const config = useMemo(
    () => websiteChatPreviewConfig(draft, responder ? { name: responder.name } : null),
    [draft, responder],
  )
  const domain = draft.limits.allowedDomains[0] ?? null
  const live = draft.seen.lastSeenAt !== null
  const refusedHost = draft.seen.refused ? hostnameOfOrigin(draft.seen.refused.origin) : null
  const refused = refusedHost !== null && !draft.limits.allowedDomains.includes(refusedHost)
  // The agent visitors' messages wake: one that replies or one that drafts, as step 3 counts it.
  const answering = agents.data?.agents.find((agent) => agent.mode === 'auto' || agent.mode === 'draft') ?? null
  // Known only to whoever may read the channel's agents; nobody else is told there is none.
  const noAgent = agents.isSuccess && answering === null
  const noFolders = answering !== null && draft.answerSources.length === 0
  // What needs a person's attention wins over "all is well", and names the step that fixes it.
  const status = draft.limits.hiddenOnWebsites ? { text: t('page.status.hidden'), tone: 'warning' as const }
    : draft.limits.autoRepliesPaused ? { text: t('page.status.paused'), tone: 'warning' as const }
    : refused && domain ? { text: t('page.status.refused', { domain }), tone: 'warning' as const }
    : noAgent ? { text: live && domain ? t('page.status.noAgentLive', { domain }) : t('page.status.noAgent'),
      tone: 'warning' as const }
    : noFolders && live && domain ? { text: t('page.status.noFolders', { domain }), tone: 'warning' as const }
    : live && domain ? { text: t('page.status.live', { domain }), tone: 'success' as const }
    : { text: t('page.status.notLive'), tone: 'muted' as const }
  const actions: PageHeaderAction[] = twoColumns ? [] : [{
    icon: 'eye',
    id: 'preview',
    label: t('page.preview'),
    onSelect: () => setSheetOpen(true),
    priority: 100,
  }]
  const previewPanel = (
    <WebsiteChatPreview language={previewLanguage} config={config} domain={domain}
      onStateChange={setPreview} state={preview} />
  )

  return (
    <HelpRailLayout
      onOpen={() => help.setOpen(true)} onClose={() => help.setOpen(false)}
      open={help.open}
      rail={<WebsiteChatHelpRail onClose={() => help.setOpen(false)} />}
      wide={help.wide}
    >
      <ScreenHeader
        actions={actions}
        below={(
          <div className="flex flex-wrap items-center justify-between gap-2 px-[var(--page-gutter)] py-2">
            <div className="flex flex-wrap items-center gap-3">
              <Pill data-testid="website-chat-status" tone={status.tone} uppercase={false}>{status.text}</Pill>
              <SaveStatus
                automatic
                error={editor.conflict ? t('page.conflict') : undefined}
                onRetry={editor.retry}
                state={editor.state}
              />
            </div>
          </div>
        )}
        leading={<Icon name="message" size="lg" />}
        rename={{ label: t('page.rename'), maxLength: 80, onRename: editor.rename }}
        title={draft.label}
      />
      <PageBody>
        <div className="min-w-0" ref={stackRef}>
          <div
            className={twoColumns ? 'grid grid-cols-[minmax(0,1fr)_minmax(300px,38%)] items-start gap-8' : 'grid gap-8'}
            data-columns={twoColumns ? 'two' : 'one'}
          >
            <div className="grid min-w-0 gap-10">
              <WebsiteChatLookSection editor={editor} />
              <WebsiteChatTranslations editor={editor} language={previewLanguage}
                onLanguageChange={(language) => { setPreviewLanguage(language); setPreview('form') }} />
              <WebsiteChatIntakeSection editor={editor} />
              <WebsiteChatAnswersSection editor={editor} endpoint={endpoint} />
              <ChannelServicesSection endpoint={endpoint} />
              <WebsiteChatLimitsSection editor={editor} />
              <WebsiteChatInstallSection editor={editor} endpointId={endpoint.id} />
              {endpoint.canManage ? <WebsiteChatRemoveSection endpointId={endpoint.id} label={draft.label} /> : null}
            </div>
            {twoColumns ? <div className="sticky top-4 min-w-0">{previewPanel}</div> : null}
          </div>
        </div>
      </PageBody>
      {twoColumns ? null : (
        <Sheet onClose={() => setSheetOpen(false)} open={sheetOpen} side="bottom" title={t('preview.title')}>
          {/* The sheet paints its own surface; the phone's tab bar floats over its end, so the caption
              keeps clear of it. */}
          <div className="rounded-t-2xl bg-[color:var(--panel)] p-4 pb-24">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[color:var(--tx)]">{t('preview.title')}</span>
              <button
                aria-label={tc('close')}
                className="admin-button admin-button-secondary !px-2 !py-1"
                onClick={() => setSheetOpen(false)}
                type="button"
              >
                <Icon name="x" size="sm" />
              </button>
            </div>
            {sheetOpen ? previewPanel : null}
          </div>
        </Sheet>
      )}
    </HelpRailLayout>
  )
}

/** The page once the channel is gone: its name, that it was removed, and where its conversations are. */
const WebsiteChatRemovedPage = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('websiteChat')
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        below={(
          <div className="px-[var(--page-gutter)] py-2">
            <Pill data-testid="website-chat-status" tone="muted" uppercase={false}>{t('page.status.removed')}</Pill>
          </div>
        )}
        leading={<Icon name="message" size="lg" />}
        title={endpoint.label}
      />
      <PageBody>
        <p className="text-sm text-[color:var(--tx2)]">{t('page.removedBody')}</p>
        <div>
          <Link className="admin-button admin-button-secondary admin-button-compact" to="/comms">{t('page.openInbox')}</Link>
        </div>
      </PageBody>
    </div>
  )
}

export const WebsiteChatPage = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('websiteChat')
  const widget = useWebsiteChatWidget(endpoint.id, endpoint.status !== 'disconnected')
  if (endpoint.status === 'disconnected') return <WebsiteChatRemovedPage endpoint={endpoint} />
  if (widget.isSuccess) return <WebsiteChatPageBody endpoint={endpoint} widget={widget.data} />
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<Icon name="message" size="lg" />} title={endpoint.label} />
      <PageBody>
        {widget.isError ? <p className="text-sm text-[color:var(--danger-text)]">{t('page.error')}</p>
          : <Skeleton label={t('page.loading')} variant="detail" />}
      </PageBody>
    </div>
  )
}
