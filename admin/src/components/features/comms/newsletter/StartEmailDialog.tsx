import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewsletterCampaign, NewsletterCampaignSummary } from '@nessie/schemas'
import { designMetaPatch } from '@nessie/newsletter-designs'

import { useStartNewsletterEmail, useUpdateNewsletterCampaign } from '../../../../facades/comms-newsletter/hooks'
import { FormDialog } from '../../../shared/FormDialog'
import { useNewsletterRefusal } from './newsletter-errors'
import { DesignStoreDialog, StartingPoints } from './StartingPoints'
import { useStartingPoint } from './useStartingPoint'

/** Write the email on a draft with none yet: choose what to start from, then open the builder. */
export const StartEmailDialog = ({ campaign, onClose, onStarted, pastCampaigns }: {
  campaign: NewsletterCampaign
  onClose: () => void
  onStarted: () => void
  pastCampaigns: readonly NewsletterCampaignSummary[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const starting = useStartingPoint(pastCampaigns)
  const write = useStartNewsletterEmail()
  const update = useUpdateNewsletterCampaign()
  const pending = write.isPending || update.isPending
  const [error, setError] = useState('')
  const content = starting.content()
  const open = () => {
    if (pending) return undefined
    if (starting.blank) return onStarted()
    if (!content) return undefined
    setError('')
    const design = starting.design
    return write.mutateAsync({ campaign, content })
      .then(() => {
        if (!design) return undefined
        const patch = designMetaPatch(campaign, design.email)
        return Object.keys(patch).length > 0
          ? update.mutateAsync({ id: campaign.id, patch }).then(() => undefined, () => undefined) : undefined
      })
      .then(onStarted)
      .catch((failure: unknown) => setError(refusal(failure, t('startEmail.failed'))))
  }
  if (starting.browsing) {
    return <DesignStoreDialog
      design={starting.design}
      onClose={starting.stopBrowsing}
      onLeave={onClose}
      onUse={starting.useDesign} />
  }
  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      description={t('startEmail.lead')}
      error={starting.pastMissing ? t('errors.NEWSLETTER_CAMPAIGN_NOT_FOUND') : error || null}
      onClose={onClose}
      onSubmit={(event) => { event.preventDefault(); void open() }}
      open
      pending={pending}
      size="lg"
      submitDisabled={!starting.blank && !content}
      submitLabel={t('startEmail.open')}
      title={t('startEmail.title')}
    >
      <StartingPoints {...starting.props} disabled={pending} />
    </FormDialog>
  )
}
