import { useTranslation } from 'react-i18next'
import type { MessageTemplateVariant } from '@nessie/schemas'

import { Pill } from '../../../primitives/Pill'
import { APPROVAL_TONE } from './template-model'

/**
 * Where a WhatsApp wording stands with Meta, as one word. SMS and email
 * wording needs nobody's approval, so it has no chip.
 */
export const ApprovalChip = ({ variant }: { variant: Pick<MessageTemplateVariant, 'approvalState' | 'channel'> }) => {
  const { t } = useTranslation('outreachTemplates')
  if (variant.channel !== 'whatsapp' || variant.approvalState === 'not_required') return null
  return (
    <Pill data-testid="approval-chip" height="control" radius="chip" tone={APPROVAL_TONE[variant.approvalState]}
      uppercase={false}>
      {t(`approval.${variant.approvalState}`)}
    </Pill>
  )
}
