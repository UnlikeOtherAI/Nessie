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
import { WebsiteChatLookSection } from '../../components/features/comms/website-chat/WebsiteChatLookSection'
import {
  WebsiteChatPreview, type WebsiteChatPreviewState,
} from '../../components/features/comms/website-chat/WebsiteChatPreview'
import { websiteChatPreviewConfig } from '../../components/features/comms/website-chat/website-chat-snippet'
import { Sheet } from '../../components/overlays/Sheet'
import { Icon } from '../../components/primitives/icons'
import { Pill } from '../../components/primitives/Pill'
import { HelpButton, HelpRailLayout, useHelpRail } from '../../components/shared/HelpRail'
import { PageBody } from '../../components/shared/PageBody'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useCommsEndpointAgents } from '../../facades/comms/agents'
import { useWebsiteChatWidget } from '../../facades/comms/website-chat'
import { WebsiteChatAnswersSection } from './WebsiteChatAnswersSection'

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
  const { t } = useTranslation('websiteChat')
  const editor = useWebsiteChatEditor(endpoint.id, widget)
  const help = useHelpRail('website-chat', fixture?.initialHelpOpen ?? false)
  const agents = useCommsEndpointAgents(endpoint.id, endpoint.canManageAgents)
  const [preview, setPreview] = useState<WebsiteChatPreviewState>(fixture?.initialPreview ?? 'closed')
  const [sheetOpen, setSheetOpen] = useState(false)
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
  const actions: PageHeaderAction[] = twoColumns ? [] : [{
    icon: 'eye',
    id: 'preview',
    label: t('page.preview'),
    onSelect: () => setSheetOpen(true),
    priority: 100,
  }]
  const previewPanel = (
    <WebsiteChatPreview config={config} domain={domain} onStateChange={setPreview} state={preview} />
  )

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)}
      open={help.open}
      rail={<WebsiteChatHelpRail onClose={() => help.setOpen(false)} />}
      wide={help.wide}
    >
      <ScreenHeader
        actions={actions}
        below={(
          <div className="flex flex-wrap items-center justify-between gap-2 px-[var(--page-gutter)] py-2">
            <div className="flex flex-wrap items-center gap-3">
              <Pill
                data-testid="website-chat-status"
                tone={draft.limits.autoRepliesPaused ? 'warning' : live ? 'success' : 'muted'}
                uppercase={false}
              >
                {draft.limits.autoRepliesPaused ? t('page.status.paused')
                  : live && domain ? t('page.status.live', { domain }) : t('page.status.notLive')}
              </Pill>
              <SaveStatus
                error={editor.conflict ? t('page.conflict') : undefined}
                onRetry={editor.retry}
                state={editor.state}
              />
            </div>
            {help.open ? null : <HelpButton onClick={() => help.setOpen(true)} />}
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
              <WebsiteChatIntakeSection editor={editor} />
              <WebsiteChatAnswersSection editor={editor} endpoint={endpoint} />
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
          {/* The phone's tab bar floats over the sheet's end, so the caption keeps clear of it. */}
          <div className="p-4 pb-24">{sheetOpen ? previewPanel : null}</div>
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
        <p className={`text-sm ${widget.isError ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx3)]'}`}>
          {widget.isError ? t('page.error') : t('page.loading')}
        </p>
      </PageBody>
    </div>
  )
}
