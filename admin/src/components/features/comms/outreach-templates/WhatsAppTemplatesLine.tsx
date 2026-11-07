import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useOutreachTemplates } from '../../../../facades/comms-outreach-templates/hooks'
import { OUTREACH_TEMPLATES_PATH, whatsAppTemplateStanding } from './template-model'

/**
 * A WhatsApp channel's one line about its templates: outside a customer's
 * 24-hour window it can only send wording Meta approved, so how many it has
 * and how many are waiting is what decides whether a batch can go out.
 */
export const WhatsAppTemplatesLine = () => {
  const { t } = useTranslation('outreachTemplates')
  const templates = useOutreachTemplates({ channel: 'whatsapp' })
  if (!templates.data) return null
  const { approved, waiting } = whatsAppTemplateStanding(templates.data)
  return (
    <p className="mt-3 text-sm text-[color:var(--tx2)]" data-testid="whatsapp-templates-line">
      {approved === 0 && waiting === 0 ? t('channelLine.none')
        : waiting === 0 ? t('channelLine.approved', { count: approved })
          : t('channelLine.approvedAndWaiting', { approved: t('channelLine.approved', { count: approved }),
            count: waiting })}
      {' · '}
      <Link className="text-[color:var(--lnk)] underline" to={OUTREACH_TEMPLATES_PATH}>{t('channelLine.open')}</Link>
    </p>
  )
}
