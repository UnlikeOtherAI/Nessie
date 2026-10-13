import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useViewport } from '../../../../../hooks/useViewport'
import { TabBar } from '../../../../primitives/TabBar'
import { Dialog } from '../../../../shared/Dialog'
import type { Campaign } from '../newsletter-model'
import { useNewsletterState } from '../newsletter-store'
import { EMAIL_WIDTH, EmailRender, PHONE_WIDTH } from './EmailRender'

const WIDTHS = ['desktop', 'phone'] as const
type Width = (typeof WIDTHS)[number]

/**
 * The email as it will arrive: the inbox line (from, subject, preview text)
 * above the body, at a desktop's width or a phone's, since most newsletters
 * are read on a phone.
 */
export const EmailPreviewDialog = ({ campaign, onClose, open }: {
  campaign: Campaign
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const { lists } = useNewsletterState()
  const [width, setWidth] = useState<Width>(useViewport().atLeast.md ? 'desktop' : 'phone')
  const listName = lists.find((list) => list.id === campaign.listId)?.name ?? t('builder.footer.genericList')
  return (
    <Dialog onClose={onClose} open={open} size="xl" title={t('preview.title')}>
      <div className="grid gap-4 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <div className="truncate"><span className="text-[color:var(--tx3)]">{t('preview.from')}</span> {campaign.fromName} ‹{campaign.fromEmail}›</div>
            <div className="truncate font-medium">{campaign.subject || <span className="italic text-[color:var(--tx3)]">{t('table.noSubject')}</span>}</div>
            {campaign.previewText ? <div className="truncate text-[color:var(--tx2)]">{campaign.previewText}</div> : null}
          </div>
          <TabBar ariaLabel={t('preview.widthLabel')} items={WIDTHS.map((value) => ({ label: t(`preview.width.${value}`), value }))}
            onChange={setWidth} role="radiogroup" size="sm" value={width} />
        </div>
        <div className="max-h-[70vh] overflow-auto rounded border border-[color:var(--sep)]">
          <div className="mx-auto" style={{ width: width === 'phone' ? PHONE_WIDTH : EMAIL_WIDTH }}>
            <EmailRender blocks={campaign.content.blocks} listName={listName} style={campaign.content.style}
              width={width === 'phone' ? PHONE_WIDTH : EMAIL_WIDTH} />
          </div>
        </div>
      </div>
    </Dialog>
  )
}
