import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_LIMITS, type CommsContactList, type NewsletterCampaignSummary } from '@nessie/schemas'

import { useCreateNewsletterCampaign } from '../../../../facades/comms-newsletter/hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { useNewsletterRefusal } from './newsletter-errors'
import { StartingPoints } from './StartingPoints'
import { useStartingPoint } from './useStartingPoint'

/**
 * New campaign: a name for the team, who it goes to, and what to start from
 * (`StartingPoints`). Blank is a starting point, because an empty email is a
 * real choice, not a failure to choose. Nessie's layouts and designs are
 * written here in the reader's language and sent as the new campaign's email;
 * the team's saved templates and its past campaigns are named, and the server
 * copies them.
 */
export const NewCampaignDialog = ({ initialListId, lists, onClose, onCreated, pastCampaigns }: {
  initialListId?: string | null
  lists: readonly CommsContactList[]
  onClose: () => void
  onCreated: (id: string) => void
  /** Campaigns with an email in them, newest first: last month's letter is the commonest starting point. */
  pastCampaigns: readonly NewsletterCampaignSummary[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const { t: commonT } = useTranslation('common')
  const refusal = useNewsletterRefusal()
  const starting = useStartingPoint(pastCampaigns)
  const create = useCreateNewsletterCampaign()
  const [name, setName] = useState('')
  // Nothing chosen yet means the first list, once the lists are in.
  const [chosenList, setChosenList] = useState<string | null>(initialListId ?? null)
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const formId = useId()
  const listId = chosenList === null ? lists[0]?.id ?? '' : lists.some((list) => list.id === chosenList) ? chosenList : ''
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!name.trim()) return
    setError('')
    create.mutateAsync({ listId: listId || null, name: name.trim(), start: starting.start() })
      .then((campaign) => onCreated(campaign.id))
      .catch((failure: unknown) => setError(refusal(failure, t('new.failed'))))
  }

  return (
    <Dialog
      description={t('new.lead')}
      dismissDisabled={create.isPending}
      // The starting points run past a screen's height; Create stays in reach under them.
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={create.isPending} onClick={onClose} type="button">
            {t('actions.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={create.isPending} form={formId}
            type="submit">
            {t('new.create')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t('new.title')}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={submit}>
        <FormField error={attempted && !name.trim() ? commonT('required') : undefined}
          help={t('new.nameHelp')} label={t('new.name')} required>
          <Input autoFocus maxLength={NEWSLETTER_LIMITS.nameCharacters}
            onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <FormField help={t('new.listHelp')} label={t('new.list')}>
          <Select onChange={(event) => setChosenList(event.target.value)} value={listId}>
            <option value="">{t('new.listLater')}</option>
            {lists.map((list) => (
              <option key={list.id} value={list.id}>{t('new.listOption', { count: list.count, name: list.name })}</option>
            ))}
          </Select>
        </FormField>
        <StartingPoints {...starting.props} />
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
