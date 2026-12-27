import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_LIMITS, type NewsletterCampaignSummary } from '@nessie/schemas'

import { useCreateNewsletterCampaign, useUpdateNewsletterCampaign } from '../../../../facades/comms-newsletter/hooks'
import { Input } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { ContactListField, type ContactListsRead } from '../contacts/ContactListField'
import { useNewsletterRefusal } from './newsletter-errors'
import { DesignStoreDialog, StartingPoints } from './StartingPoints'
import { useStartingPoint } from './useStartingPoint'

/** New campaign: name, list, and starting point (or full-screen DesignStore step). */
export const NewCampaignDialog = ({ initialListId, lists, onClose, onCreated, pastCampaigns }: {
  initialListId?: string | null
  lists: ContactListsRead
  onClose: () => void
  onCreated: (id: string) => void
  pastCampaigns: readonly NewsletterCampaignSummary[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const { t: commonT } = useTranslation('common')
  const refusal = useNewsletterRefusal()
  const starting = useStartingPoint(pastCampaigns)
  const create = useCreateNewsletterCampaign()
  const update = useUpdateNewsletterCampaign()
  const pending = create.isPending || update.isPending
  const [name, setName] = useState('')
  const [chosenList, setChosenList] = useState<string | null>(initialListId ?? null)
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const options = lists.data ?? []
  const listId = chosenList === null
    ? options[0]?.id ?? '' : options.some((list) => list.id === chosenList) ? chosenList : ''
  const blocked = !lists.isSuccess || starting.pastMissing
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (pending || blocked) return
    setAttempted(true)
    if (!name.trim()) return
    setError('')
    const design = starting.design
    create.mutateAsync({ listId: listId || null, name: name.trim(), start: starting.start() })
      .then((campaign) => (design
        ? update.mutateAsync({
          id: campaign.id, patch: { previewText: design.email.previewText, subject: design.email.subject },
        }).then(() => campaign, () => campaign)
        : campaign))
      .then((campaign) => onCreated(campaign.id))
      .catch((failure: unknown) => setError(refusal(failure, t('new.failed'))))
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
      description={t('new.lead')}
      error={starting.pastMissing ? t('errors.NEWSLETTER_CAMPAIGN_NOT_FOUND') : error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={pending}
      size="lg"
      submitDisabled={blocked}
      submitLabel={t('new.create')}
      title={t('new.title')}
    >
      <FormField error={attempted && !name.trim() ? commonT('required') : undefined}
        help={t('new.nameHelp')} label={t('new.name')} required>
        <Input autoFocus disabled={pending} maxLength={NEWSLETTER_LIMITS.nameCharacters}
          onChange={(event) => setName(event.target.value)} value={name} />
      </FormField>
      <ContactListField disabled={pending} help={t('new.listHelp')} label={t('new.list')}
        onChange={setChosenList} query={lists} value={listId}>
        <option value="">{t('new.listLater')}</option>
        {options.map((list) => (
          <option key={list.id} value={list.id}>{t('new.listOption', { count: list.count, name: list.name })}</option>
        ))}
      </ContactListField>
      <StartingPoints {...starting.props} disabled={pending} />
    </FormDialog>
  )
}
