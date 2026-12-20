import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_LIMITS, type NewsletterEmailDocument } from '@nessie/schemas'

import {
  useDeleteNewsletterCampaign,
  useDeleteNewsletterTemplate,
  useDuplicateNewsletterCampaign,
  useNewsletterTemplates,
  useSaveNewsletterTemplate,
} from '../../../../facades/comms-newsletter/hooks'
import { Input } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { PublicFormConfirmDialog } from '../public-forms/PublicFormDialogs'
import { useNewsletterRefusal } from './newsletter-errors'

type Named = { id: string; name: string }

/** Duplicate: the same email as a new draft, under a name the person gives it now. */
export const DuplicateCampaignDialog = ({ campaign, onClose, onDuplicated }: {
  campaign: Named | null
  onClose: () => void
  onDuplicated: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const { t: commonT } = useTranslation('common')
  const refusal = useNewsletterRefusal()
  const duplicate = useDuplicateNewsletterCampaign()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const sourceId = campaign?.id ?? null
  const sourceName = campaign?.name ?? ''
  useEffect(() => {
    if (!sourceId) return
    setName(t('duplicate.defaultName', { name: sourceName }).slice(0, NEWSLETTER_LIMITS.nameCharacters))
    setError('')
    setAttempted(false)
  }, [sourceId, sourceName, t])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!campaign || !name.trim()) return
    setError('')
    duplicate.mutateAsync({ id: campaign.id, name: name.trim() })
      .then((copy) => onDuplicated(copy.id))
      .catch((failure: unknown) => setError(refusal(failure, t('duplicate.failed'))))
  }
  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      description={t('duplicate.lead')}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open={campaign !== null}
      pending={duplicate.isPending}
      submitLabel={t('duplicate.confirm')}
      title={t('duplicate.title')}
    >
      <FormField error={attempted && !name.trim() ? commonT('required') : undefined} label={t('new.name')} required>
        <Input autoFocus maxLength={NEWSLETTER_LIMITS.nameCharacters}
          onChange={(event) => setName(event.target.value)} value={name} />
      </FormField>
    </FormDialog>
  )
}

/** Delete a draft: nothing was sent, so nothing is lost but the writing. */
export const DeleteCampaignDialog = ({ campaign, onClose, onDeleted }: {
  campaign: Named | null
  onClose: () => void
  onDeleted: () => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const remove = useDeleteNewsletterCampaign()
  return (
    <PublicFormConfirmDialog
      body={t('delete.body')}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.delete')}
      errorFallback={t('delete.failed')}
      formatError={refusal}
      mutation={remove}
      onClose={onClose}
      onSuccess={onDeleted}
      open={campaign !== null}
      title={t('delete.title', { name: campaign?.name ?? '' })}
      variables={campaign?.id ?? null}
    />
  )
}

/** Delete a saved template: campaigns already started from it keep their email. */
export const DeleteTemplateDialog = ({ onClose, template }: {
  onClose: () => void
  template: Named | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const remove = useDeleteNewsletterTemplate()
  return (
    <PublicFormConfirmDialog
      blocking
      body={t('template.deleteBody')}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.delete')}
      errorFallback={t('template.deleteFailed')}
      formatError={refusal}
      mutation={remove}
      onClose={onClose}
      onSuccess={onClose}
      open={template !== null}
      title={t('template.deleteTitle', { name: template?.name ?? '' })}
      variables={template?.id ?? null}
    />
  )
}

/** Save as template: a name, and the email becomes a starting point for the team. */
export const SaveTemplateDialog = ({ content, onClose, open }: {
  content: NewsletterEmailDocument
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const { t: commonT } = useTranslation('common')
  const refusal = useNewsletterRefusal()
  const templates = useNewsletterTemplates(open)
  const save = useSaveNewsletterTemplate()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [savedName, setSavedName] = useState<string | null>(null)
  const wanted = name.trim().toLocaleLowerCase()
  const taken = Boolean(wanted) && !save.isPending && savedName !== wanted
    && (templates.data ?? []).some((existing) => existing.name.trim().toLocaleLowerCase() === wanted)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (save.isPending) return
    setAttempted(true)
    if (!name.trim() || taken) return
    setError('')
    const submitted = wanted
    save.mutateAsync({ content, name: name.trim() })
      .then(() => { setSavedName(submitted); setName(''); setAttempted(false); onClose() })
      .catch((failure: unknown) => setError(refusal(failure, t('template.saveFailed'))))
  }
  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      description={t('template.lead')}
      error={error || null}
      onClose={() => { setSavedName(null); onClose() }}
      onSubmit={submit}
      open={open}
      pending={save.isPending}
      submitDisabled={taken}
      submitLabel={t('template.save')}
      title={t('template.title')}
    >
      <FormField error={taken ? t('template.taken', { name: name.trim() })
        : attempted && !name.trim() ? commonT('required') : undefined} label={t('template.name')} required>
        <Input autoFocus disabled={save.isPending} maxLength={NEWSLETTER_LIMITS.templateNameCharacters}
          onChange={(event) => { setName(event.target.value); setSavedName(null) }} placeholder={t('template.placeholder')} value={name} />
      </FormField>
    </FormDialog>
  )
}
