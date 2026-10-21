import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewsletterCampaign, NewsletterCampaignSummary } from '@nessie/schemas'

import { useStartNewsletterEmail } from '../../../../facades/comms-newsletter/hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { useNewsletterRefusal } from './newsletter-errors'
import { StartingPoints } from './StartingPoints'
import { useStartingPoint } from './useStartingPoint'

/**
 * Write the email, on a draft with none yet: what to start from comes first,
 * as Mailchimp asks before its builder. The choice is written as the
 * campaign's email and the builder opens on it; Blank opens it empty.
 */
export const StartEmailDialog = ({ campaign, onClose, onStarted, pastCampaigns }: {
  campaign: NewsletterCampaign
  onClose: () => void
  /** The email is in place: the builder opens. */
  onStarted: () => void
  pastCampaigns: readonly NewsletterCampaignSummary[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const starting = useStartingPoint(pastCampaigns)
  const write = useStartNewsletterEmail()
  const [error, setError] = useState('')
  const content = starting.content()
  const open = () => {
    if (starting.blank) return onStarted()
    if (!content) return undefined
    setError('')
    return write.mutateAsync({ campaign, content })
      .then(onStarted)
      .catch((failure: unknown) => setError(refusal(failure, t('startEmail.failed'))))
  }
  return (
    <Dialog
      description={t('startEmail.lead')}
      dismissDisabled={write.isPending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={write.isPending} onClick={onClose} type="button">
            {t('actions.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={write.isPending || (!starting.blank && !content)}
            onClick={() => void open()} type="button">
            {t('startEmail.open')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t('startEmail.title')}
    >
      <div className="grid gap-4 pt-3">
        <StartingPoints {...starting.props} />
        <FormError>{error}</FormError>
      </div>
    </Dialog>
  )
}
