import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_EMAIL_METRICS,
  renderNewsletterHtml,
  type NewsletterEmailDocument,
  type NewsletterSendContext,
} from '@nessie/schemas'

import { EmailHtmlFrame } from './EmailHtmlFrame'
import { useEmailPreviewContext } from './useEmailPreviewContext'

/** A thumbnail's box: a little taller than wide, as a page is. */
export const EMAIL_THUMBNAIL_SIZE = { height: 188, width: 150 } as const

// Laid out at a desktop's width, as Preview does: at the card's own width the email would stack for a phone.
const LAYOUT_WIDTH = NEWSLETTER_EMAIL_METRICS.width + NEWSLETTER_EMAIL_METRICS.pagePadding * 2
const SCALE = EMAIL_THUMBNAIL_SIZE.width / LAYOUT_WIDTH

/**
 * The email drawn small but true — the real thing at under a quarter size,
 * clipped to a card — so a template or a draft is picked by look, not by name.
 */
export const EmailThumbnail = ({ document, pictureUrl, sent }: {
  document: NewsletterEmailDocument
  pictureUrl?: (pictureId: string) => string | null
  sent?: NewsletterSendContext | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const context = useEmailPreviewContext({ pictureUrl, previewText: '', sent, subject: '' })
  const html = useMemo(() => renderNewsletterHtml(document, context), [context, document])
  return (
    <div
      aria-hidden="true"
      className="overflow-hidden rounded bg-[color:var(--overlay-weak)]"
      style={EMAIL_THUMBNAIL_SIZE}
    >
      <EmailHtmlFrame html={html} scale={SCALE} title={t('preview.title')} width={LAYOUT_WIDTH} />
    </div>
  )
}
