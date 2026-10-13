import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '../../../primitives/Checkbox'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { formatMoment, fromLocalInput, localTimeZone, toLocalInput } from './newsletter-format'
import { resendAudience, resendCount, type Campaign, type ContactList } from './newsletter-model'

/** The small dialogs a campaign's buttons open: each asks one question and says exactly what will happen. */

const Buttons = ({ disabled, label, onClose, pending }: {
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

/** Send now: the number and the list, because a send cannot be taken back. */
export const SendConfirmDialog = ({ campaign, list, onClose, onSend, open }: {
  campaign: Campaign
  list: ContactList | null
  onClose: () => void
  onSend: () => void
  open: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const count = list?.count ?? 0
  return (
    <Dialog onClose={onClose} open={open} title={t('send.title')}>
      <form className="grid gap-4 pt-3" onSubmit={(event) => { event.preventDefault(); onSend() }}>
        <p className="text-sm text-[color:var(--tx)]">
          {t('send.body', { count, list: list?.name ?? '', subject: campaign.subject })}
        </p>
        <p className="text-sm text-[color:var(--tx2)]">{t('send.irreversible')}</p>
        <Buttons disabled={count === 0} label={t('send.confirm', { count })} onClose={onClose} />
      </form>
    </Dialog>
  )
}

/**
 * Schedule: one moment, in the person's own time zone (named, since a team
 * can span two), with the hour their past letters went out as a hint, said
 * back before it is set.
 */
export const ScheduleDialog = ({ list, now, onClose, onSchedule, open, usualHour }: {
  list: ContactList | null
  now: number
  onClose: () => void
  onSchedule: (iso: string) => void
  open: boolean
  /** "08:30": when most past campaigns went out; nothing before the first. */
  usualHour: string | null
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const [value, setValue] = useState(() => toLocalInput(new Date(now + 86_400_000).toISOString()))
  const iso = fromLocalInput(value)
  const inFuture = iso !== null && new Date(iso).getTime() > now
  const help = [t('schedule.help', { zone: localTimeZone() }), usualHour ? t('schedule.usual', { time: usualHour }) : '']
    .filter(Boolean).join(' ')
  return (
    <Dialog onClose={onClose} open={open} title={t('schedule.title')}>
      <form className="grid gap-4 pt-3" onSubmit={(event) => { event.preventDefault(); if (iso && inFuture) onSchedule(iso) }}>
        <FormField error={value && !inFuture ? t('schedule.past') : undefined} help={help} label={t('schedule.when')}>
          <Input onChange={(event) => setValue(event.target.value)} type="datetime-local" value={value} />
        </FormField>
        {iso && inFuture ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('schedule.summary', { count: list?.count ?? 0, list: list?.name ?? '', when: formatMoment(iso, i18n.language) })}
          </p>
        ) : null}
        <Buttons disabled={!inFuture} label={t('schedule.confirm')} onClose={onClose} />
      </form>
    </Dialog>
  )
}

/**
 * Resend: to the people who joined the list after the send and never got
 * it, and to the people who got it and did not open — both ticked, since
 * both missed it, and nobody who opened it is ever in it. The subject is
 * prefilled as "In case you missed it: …", which opens better than the same
 * line twice.
 */
export const ResendDialog = ({ campaign, list, onClose, onResend, open }: {
  campaign: Campaign
  list: ContactList | null
  onClose: () => void
  onResend: (choice: { newPeople: boolean; unopened: boolean }, subject: string) => void
  open: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const audience = resendAudience(campaign, list)
  const [choice, setChoice] = useState({ newPeople: audience.newPeople > 0, unopened: audience.unopened > 0 })
  const [subject, setSubject] = useState(() => t('resend.subjectPrefill', { subject: campaign.subject }))
  const count = resendCount(audience, choice)
  return (
    <Dialog description={t('resend.lead')} onClose={onClose} open={open} size="lg" title={t('resend.title')}>
      <form className="grid gap-4 pt-3" onSubmit={(event) => { event.preventDefault(); if (count > 0) onResend(choice, subject.trim() || campaign.subject) }}>
        <div className="grid gap-2">
          <Checkbox
            checked={choice.newPeople}
            description={t('resend.newPeopleHelp')}
            disabled={audience.newPeople === 0}
            label={t('resend.newPeople', { count: audience.newPeople, list: list?.name ?? '' })}
            onChange={(newPeople) => setChoice((previous) => ({ ...previous, newPeople }))}
            target="row"
          />
          <Checkbox
            checked={choice.unopened}
            description={t('resend.unopenedHelp')}
            disabled={audience.unopened === 0}
            label={t('resend.unopened', { count: audience.unopened })}
            onChange={(unopened) => setChoice((previous) => ({ ...previous, unopened }))}
            target="row"
          />
        </div>
        <FormField help={t('resend.subjectHelp')} label={t('resend.subject')}>
          <Input maxLength={200} onChange={(event) => setSubject(event.target.value)} value={subject} />
        </FormField>
        <Buttons disabled={count === 0} label={t('resend.confirm', { count })} onClose={onClose} />
      </form>
    </Dialog>
  )
}

/** Duplicate: the same email as a new draft, under a name the person gives it now. */
export const DuplicateCampaignDialog = ({ campaign, onClose, onDuplicate }: {
  campaign: Campaign | null
  onClose: () => void
  onDuplicate: (name: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [name, setName] = useState('')
  useEffect(() => { if (campaign) setName(t('duplicate.defaultName', { name: campaign.name })) }, [campaign, t])
  return (
    <Dialog description={t('duplicate.lead')} onClose={onClose} open={campaign !== null} title={t('duplicate.title')}>
      <form className="grid gap-4 pt-3" onSubmit={(event: FormEvent) => { event.preventDefault(); if (name.trim()) onDuplicate(name.trim()) }}>
        <FormField label={t('new.name')} required>
          <Input autoFocus maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <Buttons disabled={!name.trim()} label={t('duplicate.confirm')} onClose={onClose} />
      </form>
    </Dialog>
  )
}

/** Save as template: a name, and the email as it is now becomes a starting point for the team. */
export const SaveTemplateDialog = ({ existingNames, onClose, onSave, open }: {
  existingNames: readonly string[]
  onClose: () => void
  onSave: (name: string) => void
  open: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [name, setName] = useState('')
  const wanted = name.trim().toLocaleLowerCase()
  const taken = existingNames.some((existing) => existing.trim().toLocaleLowerCase() === wanted)
  return (
    <Dialog description={t('template.lead')} onClose={onClose} open={open} title={t('template.title')}>
      <form className="grid gap-4 pt-3" onSubmit={(event) => { event.preventDefault(); if (name.trim() && !taken) { onSave(name.trim()); setName('') } }}>
        <FormField error={taken ? t('template.taken', { name: name.trim() }) : undefined} label={t('template.name')} required>
          <Input autoFocus maxLength={120} onChange={(event) => setName(event.target.value)} placeholder={t('template.placeholder')} value={name} />
        </FormField>
        <Buttons disabled={!name.trim() || taken} label={t('template.save')} onClose={onClose} />
      </form>
    </Dialog>
  )
}

/** Rename: the team's name for the campaign; the subject is edited on the page. */
export const RenameCampaignDialog = ({ campaign, onClose, onRename, open }: {
  campaign: Campaign
  onClose: () => void
  onRename: (name: string) => void
  open: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [name, setName] = useState(campaign.name)
  useEffect(() => { if (open) setName(campaign.name) }, [campaign.name, open])
  return (
    <Dialog onClose={onClose} open={open} title={t('rename.title')}>
      <form className="grid gap-4 pt-3" onSubmit={(event) => { event.preventDefault(); if (name.trim()) onRename(name.trim()) }}>
        <FormField label={t('new.name')} required>
          <Input autoFocus maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <Buttons disabled={!name.trim()} label={t('rename.confirm')} onClose={onClose} />
      </form>
    </Dialog>
  )
}
