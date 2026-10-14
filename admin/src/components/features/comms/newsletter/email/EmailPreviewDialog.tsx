import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_EMAIL_METRICS,
  renderNewsletterHtml,
  type NewsletterEmailDocument,
  type NewsletterSendContext,
} from '@nessie/schemas'

import { useViewport } from '../../../../../hooks/useViewport'
import { TabBar } from '../../../../primitives/TabBar'
import { Dialog } from '../../../../shared/Dialog'
import { EmailHtmlFrame } from './EmailHtmlFrame'
import { useEmailPreviewContext } from './useEmailPreviewContext'

const WIDTHS = ['desktop', 'phone'] as const
type Width = (typeof WIDTHS)[number]

/** What the preview is of: a campaign's own fields, read from wherever the caller holds them. */
export type EmailPreviewSubject = {
  content: NewsletterEmailDocument
  fromName: string
  previewText: string
  /** The From address, or null while no mailbox is chosen. */
  senderAddress: string | null
  subject: string
}

/**
 * The email as it will arrive: the inbox line (from, subject, preview text)
 * above the body, at a desktop's width or a phone's, since most newsletters
 * are read on a phone. The body is the very HTML the sender sends.
 */
export const EmailPreviewDialog = ({ email, onClose, open, pictureUrl, sent }: {
  email: EmailPreviewSubject
  onClose: () => void
  open: boolean
  pictureUrl?: (pictureId: string) => string | null
  /** Set for a campaign that went out, so it is shown as it was sent. */
  sent?: NewsletterSendContext | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [width, setWidth] = useState<Width>(useViewport().atLeast.md ? 'desktop' : 'phone')
  const context = useEmailPreviewContext({ pictureUrl, previewText: email.previewText, sent, subject: email.subject })
  const html = useMemo(() => renderNewsletterHtml(email.content, context), [context, email.content])
  const frameWidth = width === 'phone' ? NEWSLETTER_EMAIL_METRICS.widthPhone
    : NEWSLETTER_EMAIL_METRICS.width + NEWSLETTER_EMAIL_METRICS.pagePadding * 2
  return (
    <Dialog onClose={onClose} open={open} size="xl" title={t('preview.title')}>
      <div className="grid gap-4 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <div className="truncate">
              <span className="text-[color:var(--tx3)]">{t('preview.from')}</span>{' '}
              {email.fromName}{email.senderAddress ? ` ‹${email.senderAddress}›` : ''}
            </div>
            <div className="truncate font-medium">
              {email.subject || <span className="italic text-[color:var(--tx3)]">{t('table.noSubject')}</span>}
            </div>
            {email.previewText ? <div className="truncate text-[color:var(--tx2)]">{email.previewText}</div> : null}
          </div>
          <TabBar
            ariaLabel={t('preview.widthLabel')}
            items={WIDTHS.map((value) => ({ label: t(`preview.width.${value}`), value }))}
            onChange={setWidth}
            role="radiogroup"
            size="sm"
            value={width}
          />
        </div>
        <div className="max-h-[70vh] overflow-auto rounded border border-[color:var(--sep)]">
          <div className="mx-auto" style={{ width: frameWidth }}>
            <EmailHtmlFrame html={html} title={t('preview.title')} width={frameWidth} />
          </div>
        </div>
      </div>
    </Dialog>
  )
}
