import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_LIMITS,
  type CommsContactList,
  type NewsletterCampaignStart,
  type NewsletterCampaignSummary,
} from '@nessie/schemas'

import {
  useCreateNewsletterCampaign,
  useNewsletterCampaign,
  useNewsletterTemplates,
} from '../../../../facades/comms-newsletter/hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { DeleteTemplateDialog } from './CampaignDialogs'
import { useNewsletterLayouts } from './email/layouts'
import { useNewsletterPresets } from './email/presets'
import { useNewsletterRefusal } from './newsletter-errors'
import { BLANK, PAST, StartingPoints, layoutKey, presetKey, templateKey } from './StartingPoints'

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
  const refusal = useNewsletterRefusal()
  const layouts = useNewsletterLayouts()
  const presets = useNewsletterPresets()
  const templates = useNewsletterTemplates()
  const create = useCreateNewsletterCampaign()
  const [name, setName] = useState('')
  // Nothing chosen yet means the first list, once the lists are in.
  const [chosenList, setChosenList] = useState<string | null>(initialListId ?? null)
  const [start, setStart] = useState(BLANK)
  const [pastId, setPastId] = useState(pastCampaigns[0]?.id ?? '')
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null)
  const [error, setError] = useState('')
  const formId = useId()
  const past = useNewsletterCampaign(pastId || null)
  const saved = templates.data ?? []
  const listId = chosenList === null ? lists[0]?.id ?? '' : lists.some((list) => list.id === chosenList) ? chosenList : ''
  // A template deleted while it was the choice leaves nothing chosen but Blank.
  const chosen = start.startsWith('template:') && !saved.some((row) => templateKey(row.id) === start) ? BLANK : start

  const startFrom = (): NewsletterCampaignStart => {
    if (chosen === PAST && pastId) return { campaignId: pastId, kind: 'campaign' }
    const written = [...layouts.map((row) => ({ content: row.content, key: layoutKey(row.id) })),
      ...presets.map((row) => ({ content: row.content, key: presetKey(row.id) }))].find((row) => row.key === chosen)
    if (written) return { content: written.content, kind: 'content' }
    const template = saved.find((row) => templateKey(row.id) === chosen)
    return template ? { kind: 'template', templateId: template.id } : { kind: 'blank' }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    setError('')
    create.mutateAsync({ listId: listId || null, name: name.trim(), start: startFrom() })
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
          <button className="admin-button admin-button-primary" disabled={!name.trim() || create.isPending} form={formId}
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
      <form className="grid gap-4 pt-3" id={formId} onSubmit={submit}>
        <FormField help={t('new.nameHelp')} label={t('new.name')} required>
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
        <StartingPoints
          chosen={chosen}
          layouts={layouts}
          onChoose={setStart}
          onDeleteTemplate={setDeleting}
          onPastId={setPastId}
          past={past.data ? { content: past.data.content, sent: past.data.sendContext } : null}
          pastCampaigns={pastCampaigns}
          pastId={pastId}
          presets={presets}
          templates={{ failed: templates.isError, onRetry: () => void templates.refetch(), saved }}
        />
        <FormError>{error}</FormError>
      </form>
      <DeleteTemplateDialog onClose={() => setDeleting(null)} template={deleting} />
    </Dialog>
  )
}
