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

const SCALE = 0.25
const HEIGHT = 110

/**
 * The email drawn small but true — the real thing at a quarter size, clipped
 * to a card — so a template or a draft is picked by look, not by name.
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
      style={{ height: HEIGHT, width: NEWSLETTER_EMAIL_METRICS.width * SCALE }}
    >
      <EmailHtmlFrame html={html} scale={SCALE} title={t('preview.title')} width={NEWSLETTER_EMAIL_METRICS.width} />
    </div>
  )
}
