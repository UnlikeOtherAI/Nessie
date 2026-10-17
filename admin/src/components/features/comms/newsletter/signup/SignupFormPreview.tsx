import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  renderNewsletterSignupPreviewDocument,
  type NewsletterChallengeSettings,
  type NewsletterSignupForm,
} from '@nessie/schemas'

import { TabBar } from '../../../../primitives/TabBar'
import { EmailHtmlFrame } from '../email/EmailHtmlFrame'
import { publicFormView, signupOrigins } from './signup-model'

const WIDTHS = ['desktop', 'phone'] as const
type Width = (typeof WIDTHS)[number]

/** The form is laid out as a site would hold it: a 640 px column, or a phone's. */
const FRAME_WIDTH: Record<Width, number> = { desktop: 640, phone: 390 }

/**
 * The form as a visitor will see it: the renderer's own HTML in a frame that
 * runs nothing, at a desktop's width or a phone's, scaled down to the room
 * the page gives it. What is pictured is the thing itself — the same markup
 * the embed code carries and the hosted page shows — so a change to a label,
 * a field or the look is seen here as it is made.
 */
export const SignupFormPreview = ({ form, provider, teamName }: {
  form: NewsletterSignupForm
  /** The team's managed challenge provider, whose widget the preview draws when the form asks for it. */
  provider: NewsletterChallengeSettings | null
  teamName: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [width, setWidth] = useState<Width>('desktop')
  const html = useMemo(
    () => renderNewsletterSignupPreviewDocument(publicFormView(form, teamName, provider), signupOrigins()),
    [form, provider, teamName],
  )
  const room = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  useEffect(() => {
    const element = room.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => setAvailable(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const frameWidth = FRAME_WIDTH[width]
  const scale = available > 0 ? Math.min(1, available / frameWidth) : 1
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="admin-section-heading text-sm font-semibold">{t('forms.preview.title')}</h2>
        <TabBar
          ariaLabel={t('preview.widthLabel')}
          items={WIDTHS.map((value) => ({ label: t(`preview.width.${value}`), value }))}
          onChange={setWidth}
          role="radiogroup"
          size="sm"
          value={width}
        />
      </div>
      <div className="overflow-hidden rounded-md border border-[color:var(--sep)]" ref={room}>
        <EmailHtmlFrame html={html} scale={scale} title={t('forms.preview.frame')} width={frameWidth} />
      </div>
      <p className="text-xs text-[color:var(--tx3)]">{t('forms.preview.note')}</p>
    </div>
  )
}
