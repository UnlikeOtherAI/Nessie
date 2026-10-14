import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_LIMITS,
  emptyNewsletterDocument,
  type CommsContactList,
  type NewsletterCampaignStart,
  type NewsletterCampaignSummary,
  type NewsletterEmailDocument,
  type NewsletterSendContext,
} from '@nessie/schemas'

import {
  useCreateNewsletterCampaign,
  useNewsletterCampaign,
  useNewsletterTemplates,
} from '../../../../facades/comms-newsletter/hooks'
import { Icon } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { DeleteTemplateDialog } from './CampaignDialogs'
import { EmailThumbnail } from './email/EmailThumbnail'
import { useNewsletterPresets } from './email/presets'
import { useNewsletterRefusal } from './newsletter-errors'

const BLANK = 'blank'
const PAST = 'past'
const presetKey = (id: string) => `preset:${id}`
const templateKey = (id: string) => `template:${id}`

/** One starting point, drawn small: a label over a hidden radio, so the card is what a person presses. */
const StartCard = ({ action, content, name, onSelect, selected, sent, value }: {
  /** A control that belongs to the card but is not the choice: a saved template's Delete. */
  action?: ReactNode
  content: NewsletterEmailDocument
  name: string
  onSelect: () => void
  selected: boolean
  sent?: NewsletterSendContext | null
  value: string
}) => (
  <div className="relative">
    <label
      className={[
        'grid cursor-pointer gap-2 rounded-md border p-2 text-left transition-colors',
        selected ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
          : 'border-[color:var(--sep)] hover:bg-[color:var(--overlay-weak)]',
      ].join(' ')}
    >
      <input checked={selected} className="sr-only" name="start" onChange={onSelect} type="radio" value={value} />
      <EmailThumbnail document={content} sent={sent} />
      <span className={`truncate text-sm text-[color:var(--tx)] ${action ? 'pr-8' : ''}`}>{name}</span>
    </label>
    {action ? <span className="absolute bottom-1 right-1">{action}</span> : null}
  </div>
)

/**
 * New campaign: a name for the team, who it goes to, and what to start from.
 * The starting points are drawn small but true, so a person picks by look;
 * Blank is one of them, because an empty email is a real choice, not a failure
 * to choose. Nessie's presets are written here in the reader's language and
 * sent as the new campaign's email; the team's saved templates and its past
 * campaigns are named, and the server copies them.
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
    const preset = presets.find((row) => presetKey(row.id) === chosen)
    if (preset) return { content: preset.content, kind: 'content' }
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
        <fieldset className="grid gap-3">
          <legend className="form-field-label">{t('new.startFrom')}</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StartCard content={emptyNewsletterDocument()} name={t('new.blank')} onSelect={() => setStart(BLANK)}
              selected={chosen === BLANK} value={BLANK} />
            {pastCampaigns.length > 0 ? (
              <StartCard content={past.data?.content ?? emptyNewsletterDocument()} name={t('new.pastCampaign')}
                onSelect={() => setStart(PAST)} selected={chosen === PAST} sent={past.data?.sendContext} value={PAST} />
            ) : null}
            {presets.map((preset) => (
              <StartCard content={preset.content} key={preset.id} name={preset.name}
                onSelect={() => setStart(presetKey(preset.id))} selected={chosen === presetKey(preset.id)}
                value={presetKey(preset.id)} />
            ))}
          </div>
          {chosen === PAST ? (
            <FormField label={t('new.pastCampaignPick')}>
              <Select onChange={(event) => setPastId(event.target.value)} value={pastId}>
                {pastCampaigns.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </Select>
            </FormField>
          ) : null}
          {saved.length > 0 ? (
            <>
              <SectionLabel size="sm">{t('new.yourTemplates')}</SectionLabel>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {saved.map((template) => (
                  <StartCard
                    action={(
                      <button
                        aria-label={t('template.deleteNamed', { name: template.name })}
                        className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--danger-text)]"
                        onClick={() => setDeleting({ id: template.id, name: template.name })}
                        type="button"
                      >
                        <Icon name="trash" size="sm" />
                      </button>
                    )}
                    content={template.content}
                    key={template.id}
                    name={template.name}
                    onSelect={() => setStart(templateKey(template.id))}
                    selected={chosen === templateKey(template.id)}
                    value={templateKey(template.id)}
                  />
                ))}
              </div>
            </>
          ) : templates.isError ? (
            <p className="text-sm text-[color:var(--danger-text)]">
              {t('new.templatesFailed')}{' '}
              <button className="underline" onClick={() => void templates.refetch()} type="button">{t('actions.retry')}</button>
            </p>
          ) : null}
        </fieldset>
        <FormError>{error}</FormError>
      </form>
      <DeleteTemplateDialog onClose={() => setDeleting(null)} template={deleting} />
    </Dialog>
  )
}
