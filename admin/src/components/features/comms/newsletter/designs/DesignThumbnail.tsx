import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_EMAIL_METRICS, renderNewsletterHtml, type NewsletterEmailDocument } from '@nessie/schemas'

import { EmailHtmlFrame } from '../email/EmailHtmlFrame'
import { useEmailPreviewContext } from '../email/useEmailPreviewContext'

/** A design's card: the top of the email, as tall as a card needs to tell one design from another. */
export const DESIGN_THUMBNAIL = { height: 304, width: 232 } as const

// Laid out at a desktop's width, as Preview does, then drawn small.
const LAYOUT_WIDTH = NEWSLETTER_EMAIL_METRICS.width + NEWSLETTER_EMAIL_METRICS.pagePadding * 2
const SCALE = DESIGN_THUMBNAIL.width / LAYOUT_WIDTH

/**
 * A design drawn small but true: the email itself, clipped to a card. It is
 * drawn only once its card has come into view, so a store of fifty designs
 * lays out the handful a person is looking at.
 */
export const DesignThumbnail = ({ document, pictureUrl }: {
  document: NewsletterEmailDocument
  pictureUrl?: (pictureId: string) => string | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const box = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const element = box.current
    if (!element || seen) return undefined
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
    }, { rootMargin: '200px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [seen])
  const context = useEmailPreviewContext({ pictureUrl, previewText: '', subject: '' })
  const html = useMemo(() => (seen ? renderNewsletterHtml(document, context) : ''), [context, document, seen])
  return (
    <div aria-hidden="true" className="overflow-hidden rounded bg-[color:var(--overlay-weak)]" ref={box}
      style={DESIGN_THUMBNAIL}>
      {seen ? <EmailHtmlFrame html={html} scale={SCALE} title={t('preview.title')} width={LAYOUT_WIDTH} /> : null}
    </div>
  )
}
