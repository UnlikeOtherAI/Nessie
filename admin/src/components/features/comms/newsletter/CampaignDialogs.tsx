import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_LIMITS, type NewsletterEmailDocument } from '@nessie/schemas'

import {
  useDeleteNewsletterCampaign,
  useDeleteNewsletterTemplate,
  useDuplicateNewsletterCampaign,
  useNewsletterTemplates,
  useSaveNewsletterTemplate,
  useUpdateNewsletterCampaign,
} from '../../../../facades/comms-newsletter/hooks'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { useNewsletterRefusal } from './newsletter-errors'

/** The small dialogs a campaign's buttons open: each asks one question and says exactly what will happen. */

type Named = { id: string; name: string }

export const DialogButtons = ({ disabled, label, onClose, pending }: {
  disabled?: boolean; label: string; onClose: () => void; pending?: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <FormActions>
      <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose} type="button">{t('actions.cancel')}</button>
      <button className="admin-button admin-button-primary" disabled={disabled || pending} type="submit">{label}</button>
    </FormActions>
  )
}

/** Duplicate: the same email as a new draft, under a name the person gives it now. */
export const DuplicateCampaignDialog = ({ campaign, onClose, onDuplicated }: {
  campaign: Named | null
  onClose: () => void
  onDuplicated: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const duplicate = useDuplicateNewsletterCampaign()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  // Keyed on which campaign, not on its object: the list is re-read under an open dialog.
  const sourceId = campaign?.id ?? null
  const sourceName = campaign?.name ?? ''
  useEffect(() => {
    if (!sourceId) return
    setName(t('duplicate.defaultName', { name: sourceName }).slice(0, NEWSLETTER_LIMITS.nameCharacters))
    setError('')
  }, [sourceId, sourceName, t])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!campaign || !name.trim()) return
    setError('')
    duplicate.mutateAsync({ id: campaign.id, name: name.trim() })
      .then((copy) => onDuplicated(copy.id))
      .catch((failure: unknown) => setError(refusal(failure, t('duplicate.failed'))))
  }
  return (
    <Dialog description={t('duplicate.lead')} dismissDisabled={duplicate.isPending} onClose={onClose}
      open={campaign !== null} title={t('duplicate.title')}>
      <form className="grid gap-4 pt-3" onSubmit={submit}>
        <FormField label={t('new.name')} required>
          <Input autoFocus maxLength={NEWSLETTER_LIMITS.nameCharacters}
            onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <FormError>{error}</FormError>
        <DialogButtons disabled={!name.trim()} label={t('duplicate.confirm')} onClose={onClose} pending={duplicate.isPending} />
      </form>
    </Dialog>
  )
}

/** Rename: the team's name for the campaign; the subject is edited on the page. */
export const RenameCampaignDialog = ({ campaign, onClose, open }: {
  campaign: Named
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateNewsletterCampaign()
  const [name, setName] = useState(campaign.name)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    setName(campaign.name)
    setError('')
  }, [campaign.name, open])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    setError('')
    update.mutateAsync({ id: campaign.id, patch: { name: name.trim() } })
      .then(onClose)
      .catch((failure: unknown) => setError(refusal(failure, t('rename.failed'))))
  }
  return (
    <Dialog dismissDisabled={update.isPending} onClose={onClose} open={open} title={t('rename.title')}>
      <form className="grid gap-4 pt-3" onSubmit={submit}>
        <FormField label={t('new.name')} required>
          <Input autoFocus maxLength={NEWSLETTER_LIMITS.nameCharacters}
            onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <FormError>{error}</FormError>
        <DialogButtons disabled={!name.trim()} label={t('rename.confirm')} onClose={onClose} pending={update.isPending} />
      </form>
    </Dialog>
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
  const [error, setError] = useState('')
  const targetId = campaign?.id ?? null
  useEffect(() => { if (targetId) setError('') }, [targetId])
  return (
    <ConfirmDialog
      body={<div className="grid gap-3"><p>{t('delete.body')}</p><FormError>{error}</FormError></div>}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.delete')}
      destructive
      onCancel={onClose}
      onConfirm={() => {
        if (!campaign) return
        setError('')
        remove.mutateAsync(campaign.id).then(onDeleted)
          .catch((failure: unknown) => setError(refusal(failure, t('delete.failed'))))
      }}
      open={campaign !== null}
      pending={remove.isPending}
      title={t('delete.title', { name: campaign?.name ?? '' })}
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
  const [error, setError] = useState('')
  const targetId = template?.id ?? null
  useEffect(() => { if (targetId) setError('') }, [targetId])
  return (
    <ConfirmDialog
      // Opened over New campaign, which stays open beneath it.
      blocking
      body={<div className="grid gap-3"><p>{t('template.deleteBody')}</p><FormError>{error}</FormError></div>}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.delete')}
      destructive
      onCancel={onClose}
      onConfirm={() => {
        if (!template) return
        setError('')
        remove.mutateAsync(template.id).then(onClose)
          .catch((failure: unknown) => setError(refusal(failure, t('template.deleteFailed'))))
      }}
      open={template !== null}
      pending={remove.isPending}
      title={t('template.deleteTitle', { name: template?.name ?? '' })}
    />
  )
}

/**
 * Save as template: a name, and the email as it is now becomes a starting
 * point for the team. The dialog stays until the template is saved, and says
 * so beside the name when it could not be.
 */
export const SaveTemplateDialog = ({ content, onClose, open }: {
  content: NewsletterEmailDocument
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const templates = useNewsletterTemplates(open)
  const save = useSaveNewsletterTemplate()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const wanted = name.trim().toLocaleLowerCase()
  const taken = (templates.data ?? []).some((existing) => existing.name.trim().toLocaleLowerCase() === wanted)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim() || taken) return
    setError('')
    save.mutateAsync({ content, name: name.trim() })
      .then(() => { setName(''); onClose() })
      .catch((failure: unknown) => setError(refusal(failure, t('template.saveFailed'))))
  }
  return (
    <Dialog description={t('template.lead')} dismissDisabled={save.isPending} onClose={onClose} open={open}
      title={t('template.title')}>
      <form className="grid gap-4 pt-3" onSubmit={submit}>
        <FormField error={taken ? t('template.taken', { name: name.trim() }) : undefined} label={t('template.name')} required>
          <Input autoFocus maxLength={NEWSLETTER_LIMITS.templateNameCharacters}
            onChange={(event) => setName(event.target.value)} placeholder={t('template.placeholder')} value={name} />
        </FormField>
        <FormError>{error}</FormError>
        <DialogButtons disabled={!name.trim() || taken} label={t('template.save')} onClose={onClose}
          pending={save.isPending} />
      </form>
    </Dialog>
  )
}
