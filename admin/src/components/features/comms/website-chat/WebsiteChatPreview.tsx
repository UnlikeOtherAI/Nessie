import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WebsiteChatPublicConfig } from '@nessie/schemas'
import { createDemoTransport, mountWebsiteChat, type WebsiteChatHandle } from '@nessie/website-chat'

import { TabBar } from '../../../primitives/TabBar'

/** The three things a visitor can be looking at. */
export type WebsiteChatPreviewState = 'closed' | 'form' | 'chat'
export const WEBSITE_CHAT_PREVIEW_STATES: readonly WebsiteChatPreviewState[] = ['closed', 'form', 'chat']

/**
 * The page is laid out at this size and scaled to whatever column it gets:
 * wide enough for the 380px panel and its offsets, narrow enough that a
 * 320px column still shows it at three quarters.
 */
const FRAME = { height: 520, width: 440 } as const

/**
 * A small browser window with a page of grey lines, so the bubble has a
 * corner to sit in. The widget mounts inside the page area, which is the
 * positioned box `container` placement needs.
 */
const BrowserFrame = ({ address, pageRef }: { address: string; pageRef: React.RefObject<HTMLDivElement | null> }) => (
  <div
    className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-xl"
  >
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[color:var(--sep)] bg-[color:var(--overlay-weak)] px-3">
      <span className="flex gap-1.5" aria-hidden="true">
        <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--overlay)]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--overlay)]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--overlay)]" />
      </span>
      <span className="ml-2 flex h-6 flex-1 items-center rounded-md bg-[color:var(--panel)] px-2 text-[11px] text-[color:var(--tx3)]">
        {address}
      </span>
    </div>
    <div className="relative min-h-0 flex-1" ref={pageRef}>
      <div aria-hidden="true" className="grid gap-3 p-6">
        <div className="h-5 w-2/5 rounded bg-[color:var(--overlay)]" />
        <div className="h-3 w-4/5 rounded bg-[color:var(--overlay-weak)]" />
        <div className="h-3 w-3/5 rounded bg-[color:var(--overlay-weak)]" />
        <div className="mt-2 h-8 w-28 rounded-md bg-[color:var(--overlay)]" />
        <div className="mt-6 grid grid-cols-3 gap-3">
          <div className="h-16 rounded-lg bg-[color:var(--overlay-weak)]" />
          <div className="h-16 rounded-lg bg-[color:var(--overlay-weak)]" />
          <div className="h-16 rounded-lg bg-[color:var(--overlay-weak)]" />
        </div>
      </div>
    </div>
  </div>
)

/**
 * The real widget, mounted inside a drawn browser window and scaled to the
 * column — the live thing scaled, never a picture of one. The strip above
 * chooses what the visitor is seeing; every change to the controls reaches
 * the widget through `update`, so the preview is never behind them. It is
 * inert: nothing in it can be pressed.
 */
export const WebsiteChatPreview = ({ config, domain, language, onStateChange, state }: {
  config: WebsiteChatPublicConfig
  language?: string
  /** The first allowed website, for the address bar; null draws a placeholder. */
  domain: string | null
  onStateChange: (state: WebsiteChatPreviewState) => void
  state: WebsiteChatPreviewState
}) => {
  const { t, i18n } = useTranslation('websiteChat')
  const outerRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<WebsiteChatHandle | null>(null)
  const [scale, setScale] = useState(1)
  const address = domain ?? t('preview.address')
  const languageName = new Intl.DisplayNames([i18n.resolvedLanguage ?? i18n.language], { type: 'language' })
    .of(language ?? i18n.language)
  const websiteTranslations = config.appearance.localization?.mode === 'website'

  // Mounted once; the config and the state follow through the handle below.
  useEffect(() => {
    const host = pageRef.current
    if (!host) return undefined
    const handle = mountWebsiteChat({
      config: { ...config, appearance: { ...config.appearance, language: 'auto' } },
      i18n: { locale: language },
      host,
      pageUrl: `https://${address}/`,
      placement: 'container',
      storage: false,
      transport: createDemoTransport(),
    })
    handle.show(state)
    handleRef.current = handle
    return () => {
      handle.destroy()
      handleRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a mount, not a render; `update`/`show` follow the props
  }, [])
  useEffect(() => {
    handleRef.current?.update({ ...config, appearance: { ...config.appearance, language: 'auto' } })
    handleRef.current?.setI18n({ locale: language })
  }, [config, language])
  useEffect(() => { handleRef.current?.show(state) }, [state])

  useEffect(() => {
    const outer = outerRef.current
    if (!outer) return undefined
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? FRAME.width
      setScale(Math.min(1, width / FRAME.width))
    })
    observer.observe(outer)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="grid gap-3" data-testid="website-chat-preview">
      <p className="text-sm font-medium text-[color:var(--tx)]">{t('preview.language', { language: languageName })}</p>
      <TabBar
        ariaLabel={t('preview.title')}
        items={WEBSITE_CHAT_PREVIEW_STATES.map((value) => ({ label: t(`preview.states.${value}`), value }))}
        onChange={onStateChange}
        role="radiogroup"
        size="sm"
        value={state}
      />
      <div className="relative w-full overflow-hidden" ref={outerRef} style={{ height: FRAME.height * scale }}>
        <div
          aria-hidden="true"
          className="absolute left-0 top-0 origin-top-left"
          data-testid="website-chat-preview-frame"
          inert
          style={{ height: FRAME.height, transform: `scale(${scale})`, width: FRAME.width }}
        >
          <BrowserFrame address={address} pageRef={pageRef} />
        </div>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {t(websiteTranslations ? 'preview.websiteCaption' : 'preview.caption')}
      </p>
    </div>
  )
}
