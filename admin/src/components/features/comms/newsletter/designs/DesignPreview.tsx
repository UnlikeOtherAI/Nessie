import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_EMAIL_METRICS,
  renderNewsletterHtml,
  type NewsletterDesign,
  type NewsletterDesignEmail,
} from '@nessie/schemas'
import type { DesignChoice } from '@nessie/newsletter-designs'

import { useViewport } from '../../../../../hooks/useViewport'
import { Icon } from '../../../../primitives/icons'
import { TabBar } from '../../../../primitives/TabBar'
import { EmailHtmlFrame } from '../email/EmailHtmlFrame'
import { useEmailPreviewContext } from '../email/useEmailPreviewContext'
import { DESIGN_PREVIEW_WIDTHS, type DesignPreviewWidth } from './design-store-site-agent'
import { hostedFontHref, loadHostedFonts } from './hosted-fonts'
import { useElementWidth } from './useElementWidth'

/** The room kept clear at the email's sides: a margin on the left, the colour dots on the right. */
const STAGE_LEFT = 12
const STAGE_RIGHT = 56

/**
 * One design, as large as the screen allows, to be tried before it is used: a
 * column of dots beside the email changes its colour scheme, a row of font
 * pairs its voice, and the email redraws as each is pressed. What is chosen
 * here is what the campaign starts from.
 */
export const DesignPreview = ({
  choice, design, email, onBack, onChoice, onUse, onWidth, pictureUrl, pictures, width,
}: {
  choice: DesignChoice
  design: NewsletterDesign
  email: NewsletterDesignEmail
  onBack: () => void
  onChoice: (next: DesignChoice) => void
  onUse: () => void
  onWidth: (next: DesignPreviewWidth) => void
  pictureUrl?: (pictureId: string) => string | null
  /** The control that says whose pictures fill the design: the store's own, shown here as well. */
  pictures: React.ReactNode
  /** Which width the email is shown at, where the screen is wide enough to offer two. */
  width: DesignPreviewWidth
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const viewport = useViewport()
  const [stage, stageWidth] = useElementWidth<HTMLDivElement>()
  const context = useEmailPreviewContext({ pictureUrl, previewText: email.previewText, subject: email.subject })
  const html = useMemo(() => renderNewsletterHtml(email.document, context), [context, email.document])
  const copy = design.copy[i18n.language as keyof typeof design.copy] ?? design.copy['en-GB']
  const frameWidth = width === 'phone' || !viewport.atLeast.md ? NEWSLETTER_EMAIL_METRICS.widthPhone
    : NEWSLETTER_EMAIL_METRICS.width + NEWSLETTER_EMAIL_METRICS.pagePadding * 2
  // On a screen narrower than the email, the email is drawn smaller rather than cut off under the colour dots.
  const room = stageWidth - STAGE_LEFT - STAGE_RIGHT
  const scale = room > 0 && room < frameWidth ? room / frameWidth : 1
  // The font pairs are shown in their own type, so each is loaded into the page as well as into the email's frame.
  useEffect(() => { loadHostedFonts(design.fonts.map((pair) => pair.heading)) }, [design.fonts])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[color:var(--sep)] px-1 py-3 sm:px-4">
        <button className="admin-button admin-button-secondary admin-button-compact" onClick={onBack} type="button">
          <Icon name="arrowLeft" size="sm" />{t('designs.all')}
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-[color:var(--tx)]">{copy.name}</div>
          <div className="truncate text-xs text-[color:var(--tx3)]">{copy.summary}</div>
        </div>
        {pictures}
        {/* A phone shows the email as a phone would; only a wider screen has two widths to offer. */}
        {viewport.atLeast.md ? (
          <TabBar ariaLabel={t('preview.widthLabel')}
            items={DESIGN_PREVIEW_WIDTHS.map((value) => ({ label: t(`preview.width.${value}`), value }))}
            onChange={onWidth} role="radiogroup" size="sm" value={width} />
        ) : null}
      </div>

      <div aria-label={t('designs.fonts')} className="flex gap-2 overflow-x-auto border-b border-[color:var(--sep)] px-1 py-2 sm:px-4"
        role="radiogroup">
        {design.fonts.map((pair, index) => {
          const selected = index === choice.fonts
          return (
            <button aria-checked={selected} className={[
              'flex shrink-0 items-baseline gap-2 rounded-md border px-3 py-1.5 text-left',
              selected ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
                : 'border-[color:var(--sep)] hover:bg-[color:var(--overlay-weak)]',
            ].join(' ')} key={`${pair.heading}/${pair.body}`} onClick={() => onChoice({ ...choice, fonts: index })}
            role="radio" type="button">
              <span aria-hidden="true" className="text-lg leading-none text-[color:var(--tx)]"
                style={{ fontFamily: hostedFontHref(pair.heading) ? `"${pair.heading}"` : undefined }}>Aa</span>
              <span className="text-xs text-[color:var(--tx2)]">
                {pair.heading === pair.body ? pair.heading : `${pair.heading} · ${pair.body}`}
              </span>
            </button>
          )
        })}
      </div>

      <div className="relative min-h-0 flex-1" ref={stage}>
        <div className="h-full overflow-y-auto overflow-x-hidden bg-[color:var(--overlay-weak)] py-4"
          style={{ paddingLeft: STAGE_LEFT, paddingRight: STAGE_RIGHT }}>
          <div className="mx-auto overflow-hidden rounded shadow-sm" style={{ width: frameWidth * scale }}>
            <EmailHtmlFrame html={html} scale={scale} title={t('preview.title')} width={frameWidth} />
          </div>
        </div>
        {/* The colour schemes float beside the email: one dot each, in the scheme's own two leading colours. */}
        <div aria-label={t('designs.colours')}
          className="absolute right-2 top-1/2 flex max-h-[calc(100%-1rem)] -translate-y-1/2 flex-col gap-2 overflow-y-auto rounded-full border border-[color:var(--sep)] bg-[color:var(--main)] p-1.5 shadow-md"
          role="radiogroup">
          {design.palettes.map((palette, index) => {
            const selected = palette.id === choice.palette
            return (
              <button aria-checked={selected} aria-label={t('designs.colourScheme', { number: index + 1 })}
                className="h-8 w-8 shrink-0 rounded-full"
                key={palette.id} onClick={() => onChoice({ ...choice, palette: palette.id })} role="radio"
                style={{
                  background: `linear-gradient(135deg, ${palette.accent} 0 50%, ${palette.bold} 50% 100%)`,
                  boxShadow: selected ? '0 0 0 2px var(--main), 0 0 0 4px var(--accent)' : `inset 0 0 0 1px ${palette.line}`,
                }} type="button" />
            )
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[color:var(--sep)] px-1 py-3 sm:px-4">
        <span className="mr-auto text-xs text-[color:var(--tx3)]">{t('designs.useHelp')}</span>
        <button className="admin-button admin-button-primary" onClick={onUse} type="button">{t('designs.use')}</button>
      </div>
    </div>
  )
}
