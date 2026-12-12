import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_EMAIL_METRICS, renderNewsletterHtml, type NewsletterEmailDocument } from '@nessie/schemas'

import { EmailHtmlFrame } from '../email/EmailHtmlFrame'
import { useEmailPreviewContext } from '../email/useEmailPreviewContext'

/** A design's card: the top of the email, as tall as a card needs to tell one design from another. */
export const DESIGN_THUMBNAIL = { height: 304, width: 232 } as const

// Laid out at a desktop's width, as Preview does, then drawn small.
const LAYOUT_WIDTH = NEWSLETTER_EMAIL_METRICS.width + NEWSLETTER_EMAIL_METRICS.pagePadding * 2

/**
 * A design drawn small but true: the email itself, clipped to a card. It is
 * drawn only once its card has come into view, so a store of fifty designs
 * lays out the handful a person is looking at.
 */
export const DesignThumbnail = ({ document, pictureUrl, width = DESIGN_THUMBNAIL.width }: {
  document: NewsletterEmailDocument
  pictureUrl?: (pictureId: string) => string | null
  /** The card's width; its height keeps the card's shape. */
  width?: number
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
  const context = useEmailPreviewContext({ pictureUrl, previewText: '', small: true, subject: '' })
  const height = Math.round(width * DESIGN_THUMBNAIL.height / DESIGN_THUMBNAIL.width)
  const html = useMemo(() => (seen ? renderNewsletterHtml(document, context) : ''), [context, document, seen])
  return (
    <div aria-hidden="true" className="overflow-hidden rounded bg-[color:var(--overlay-weak)]" ref={box}
      style={{ height, width }}>
      {seen
        ? <EmailHtmlFrame html={html} scale={width / LAYOUT_WIDTH} title={t('preview.title')} width={LAYOUT_WIDTH} />
        : null}
    </div>
  )
}
