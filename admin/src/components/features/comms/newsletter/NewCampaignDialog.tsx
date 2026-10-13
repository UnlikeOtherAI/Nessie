import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { EmailThumbnail } from './email-builder/EmailThumbnail'
import { emptyDocument } from './email-blocks'
import type { Campaign, ContactList, EmailTemplate } from './newsletter-model'

const BLANK = ''
const PAST = '__past__'

/**
 * New campaign: a name for the team, who it goes to, and what to start from.
 * The templates are drawn small but true, so a person picks by look; Blank
 * is one of them, because an empty email is a real choice, not a failure to
 * choose. Lists are made under Contacts, which the help line says.
 */
export const NewCampaignDialog = ({ initialListId, lists, onClose, onCreate, open, pastCampaigns, templates }: {
  initialListId?: string | null
  lists: readonly ContactList[]
  onClose: () => void
  onCreate: (input: {
    fromCampaignId: string | null; listId: string | null; name: string; templateId: string | null
  }) => void
  open: boolean
  /** Campaigns with an email in them, newest first: last month's letter is the commonest starting point. */
  pastCampaigns: readonly Campaign[]
  templates: readonly EmailTemplate[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [name, setName] = useState('')
  const [listId, setListId] = useState(initialListId ?? lists[0]?.id ?? '')
  const [templateId, setTemplateId] = useState(BLANK)
  const [pastId, setPastId] = useState(pastCampaigns[0]?.id ?? '')
  const presets = templates.filter((template) => template.origin === 'preset')
  const saved = templates.filter((template) => template.origin === 'saved')
  const fromPast = templateId === PAST
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    onCreate({
      fromCampaignId: fromPast ? pastId || null : null, listId: listId || null, name: name.trim(),
      templateId: fromPast || !templateId ? null : templateId,
    })
    setName('')
    setTemplateId(BLANK)
  }
  const option = (template: EmailTemplate | null) => {
    const id = template?.id ?? BLANK
    const selected = templateId === id
    return (
      <label
        className={[
          'grid cursor-pointer gap-2 rounded-md border p-2 text-left transition-colors',
          selected ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
            : 'border-[color:var(--sep)] hover:bg-[color:var(--overlay-weak)]',
        ].join(' ')}
        key={id || 'blank'}
      >
        <input checked={selected} className="sr-only" name="template" onChange={() => setTemplateId(id)} type="radio" value={id} />
        <EmailThumbnail document={template?.content ?? emptyDocument()} />
        <span className="truncate text-sm text-[color:var(--tx)]">{template?.name ?? t('new.blank')}</span>
      </label>
    )
  }
  return (
    <Dialog description={t('new.lead')} onClose={onClose} open={open} size="lg" title={t('new.title')}>
      <form className="grid gap-4 pt-3" onSubmit={submit}>
        <FormField help={t('new.nameHelp')} label={t('new.name')} required>
          <Input autoFocus maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <FormField help={t('new.listHelp')} label={t('new.list')}>
          <Select onChange={(event) => setListId(event.target.value)} value={listId}>
            <option value="">{t('new.listLater')}</option>
            {lists.map((list) => (
              <option key={list.id} value={list.id}>{t('new.listOption', { count: list.count, name: list.name })}</option>
            ))}
          </Select>
        </FormField>
        <fieldset className="grid gap-3">
          <legend className="form-field-label">{t('new.startFrom')}</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {option(null)}
            {pastCampaigns.length > 0 ? (
              <label
                className={[
                  'grid cursor-pointer gap-2 rounded-md border p-2 text-left transition-colors',
                  fromPast ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
                    : 'border-[color:var(--sep)] hover:bg-[color:var(--overlay-weak)]',
                ].join(' ')}
              >
                <input checked={fromPast} className="sr-only" name="template" onChange={() => setTemplateId(PAST)} type="radio" value={PAST} />
                <EmailThumbnail document={pastCampaigns.find((row) => row.id === pastId)?.content ?? emptyDocument()} />
                <span className="truncate text-sm text-[color:var(--tx)]">{t('new.pastCampaign')}</span>
              </label>
            ) : null}
            {presets.map((template) => option(template))}
          </div>
          {fromPast ? (
            <FormField label={t('new.pastCampaignPick')}>
              <Select onChange={(event) => setPastId(event.target.value)} value={pastId}>
                {pastCampaigns.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </Select>
            </FormField>
          ) : null}
          {saved.length > 0 ? (
            <>
              <SectionLabel size="sm">{t('new.yourTemplates')}</SectionLabel>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{saved.map((template) => option(template))}</div>
            </>
          ) : null}
        </fieldset>
        <FormActions>
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('actions.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={!name.trim()} type="submit">{t('new.create')}</button>
        </FormActions>
      </form>
    </Dialog>
  )
}
