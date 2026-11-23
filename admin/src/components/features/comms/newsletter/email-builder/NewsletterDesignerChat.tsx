import { useTranslation } from 'react-i18next'
import { UiLanguageSchema } from '@nessie/schemas'

import {
  useNewsletterDesignerChat,
  type NewsletterDesignerChatOptions,
} from '../../../../../facades/comms-newsletter/designer'
import { DesignerChat } from '../../../agents/designer/DesignerChat'

/** The newsletter designer's identity here; its portrait comes from the directory once it is an agent of its own. */
const DESIGNER = { id: 'newsletter-designer', name: 'Newsletter designer', role: 'writer' }

/**
 * The designer beside the canvas: the Agent Designer's chat panel, which
 * every designer in Nessie shares, told what this screen is and what it can
 * do here. What it is asked, it does to the email on the canvas — through the
 * canvas's own `applyDocument`, so each change can be undone there — and to
 * the subject line; the builder's Done saves it.
 */
export const NewsletterDesignerChat = ({ campaignName, onClose, ...canvas }: Omit<NewsletterDesignerChatOptions, 'language'> & {
  campaignName: string
  onClose?: () => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  // The reader's language, as the design store reads it, so a design the designer uses is written in it.
  const parsed = UiLanguageSchema.safeParse(i18n.language)
  const chat = useNewsletterDesignerChat({ ...canvas, language: parsed.success ? parsed.data : 'en-GB' })
  return (
    <DesignerChat
      {...chat}
      identity={{
        agent: DESIGNER,
        errors: { budgetExceeded: t('builder.designer.budgetExceeded'), failed: t('builder.designer.failed') },
        name: t('builder.designer.name'), placeholder: t('builder.designer.placeholder'),
        // Not "Send": on this screen that word belongs to the newsletter.
        send: t('builder.designer.ask'),
      }}
      onClose={onClose}
      pageContext={{
        actions: [
          t('builder.designer.actions.blocks'), t('builder.designer.actions.words'), t('builder.designer.actions.style'),
        ],
        description: t('builder.designer.description'),
        title: t('builder.designer.title', { name: campaignName }),
      }}
    />
  )
}
