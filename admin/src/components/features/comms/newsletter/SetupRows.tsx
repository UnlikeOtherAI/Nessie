import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  NEWSLETTER_LIMITS,
  newsletterEffectiveAgent,
  type CommsContactList,
  type NewsletterAgent,
  type NewsletterCampaign,
  type NewsletterCampaignUpdate,
  type NewsletterFollowUp,
  type NewsletterSender,
  type NewsletterSetupStep,
} from '@nessie/schemas'

import { Icon } from '../../../primitives/icons'
import { agentSelectionLabel } from '../../../shared/AgentVisibilityPill'
import { FormField } from '../../../shared/FormField'
import { SettingsGroup, SettingsRow } from '../../../shared/SettingsRows'
import { EmailThumbnail } from './email/EmailThumbnail'
import { formatMoment } from './newsletter-format'
import { EMAIL_ADDRESSES_PATH } from './newsletter-model'
import { SavedSelect, SavedTextField } from './SavedFields'

const NONE = ''

const senderLabel = (sender: NewsletterSender): string =>
  (sender.label && sender.label !== sender.address ? `${sender.label} ‹${sender.address}›` : sender.address)

/** A step's name after its tick, as a checklist reads: filled when it is done, an empty ring while it is not. */
const Step = ({ children, done }: { children: ReactNode; done: boolean }) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${done
          ? 'bg-[color:var(--tx)] text-[color:var(--main)]' : 'border border-[color:var(--border-strong)]'}`}
      >
        {done ? <Icon name="check" size="xs" /> : null}
      </span>
      {children}
      <span className="sr-only">{done ? t('setup.stepDone') : t('setup.stepNeeded')}</span>
    </span>
  )
}

/**
 * The five things a campaign needs before it goes, each a row filled in
 * place: who gets it, who it is from, what the subject says, the email
 * itself, and which agent follows up. The four it cannot go without carry a
 * tick once they are done; who follows up is a choice, not a step. Every row
 * writes its own change as it is made and says a refusal beside itself. `locked` is a scheduled campaign:
 * a change after the time was agreed is a surprise, so nothing moves until it
 * is unscheduled.
 */
export const SetupRows = ({
  agents, campaign, followUp, lists, locked, missing, onEditContent, onPreview, pictureUrl, senders,
  onFromNameDirty, onPreviewTextDirty, onSubjectDirty, save,
}: {
  agents: readonly NewsletterAgent[]
  campaign: NewsletterCampaign
  followUp: NewsletterFollowUp
  lists: readonly CommsContactList[]
  locked: boolean
  /** The steps still to do (`newsletterMissingSteps`), as the page reckons them. */
  missing: readonly NewsletterSetupStep[]
  onEditContent: () => void
  onFromNameDirty: (dirty: boolean) => void
  onPreview: () => void
  onPreviewTextDirty: (dirty: boolean) => void
  onSubjectDirty: (dirty: boolean) => void
  /** A draft's pictures; a scheduled campaign shows the copies that will go out. */
  pictureUrl: ((pictureId: string) => string | null) | undefined
  save: (patch: NewsletterCampaignUpdate) => Promise<NewsletterCampaign>
  senders: readonly NewsletterSender[]
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const list = lists.find((row) => row.id === campaign.listId) ?? null
  // The mailbox the campaign names may be one the reader cannot send from; it is still what is chosen.
  const offered = campaign.sender && !senders.some((row) => row.connectionId === campaign.sender?.connectionId)
    ? [campaign.sender, ...senders] : senders
  const inherited = newsletterEffectiveAgent({ agentId: null, listId: campaign.listId }, followUp)
  const inheritedAgent = inherited ? agents.find((agent) => agent.id === inherited.agentId) : null
  const inheritLabel = inheritedAgent
    ? t(inherited?.source === 'list' ? 'setup.followUp.fromList' : 'setup.followUp.fromDefault', { name: inheritedAgent.name })
    : t('setup.followUp.nobody')
  const step = (name: NewsletterSetupStep, title: string) => <Step done={!missing.includes(name)}>{title}</Step>
  const audience = campaign.resend
    ? t(`setup.resendTo.${campaign.resend.newPeople && campaign.resend.unopened ? 'both'
      : campaign.resend.newPeople ? 'newPeople' : 'unopened'}`, { list: list?.name ?? t('table.noList') })
    : null

  return (
    <SettingsGroup title={t('setup.title')}>
      <SettingsRow
        description={audience ?? (locked && campaign.counts
          ? t('setup.recipientsCount', { count: campaign.counts.recipients })
          : list ? t('setup.listCount', { count: list.count }) : t('setup.recipientsHelp'))}
        layout="stacked"
        title={step('recipients', t('setup.recipients'))}
      >
        {/* A resend's audience is the people its original missed; there is no list to choose. */}
        {campaign.resend ? null : (
          <SavedSelect className="max-w-md" disabled={locked} label={t('setup.recipients')}
            onSave={(value) => save({ listId: value || null })} value={list ? list.id : NONE}>
            <option value={NONE}>{t('setup.chooseList')}</option>
            {lists.map((row) => (
              <option key={row.id} value={row.id}>{t('new.listOption', { count: row.count, name: row.name })}</option>
            ))}
          </SavedSelect>
        )}
      </SettingsRow>
      <SettingsRow description={t('setup.senderHelp')} layout="stacked" title={step('sender', t('setup.sender'))}>
        <div className="grid w-full gap-3">
          {offered.length === 0 ? (
            <p className="text-sm text-[color:var(--tx2)]">
              {t('setup.noSender')}{' '}
              <Link className="text-[color:var(--lnk)] hover:underline" to={EMAIL_ADDRESSES_PATH}>{t('setup.noSenderLink')}</Link>
            </p>
          ) : null}
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <FormField label={t('setup.senderAddress')} required>
              <SavedSelect disabled={locked || offered.length === 0} label={t('setup.senderAddress')}
                onSave={(value) => save({ senderConnectionId: value || null })}
                value={campaign.sender?.connectionId ?? NONE}>
                <option value={NONE}>{t('setup.chooseSender')}</option>
                {offered.map((sender) => (
                  <option key={sender.connectionId} value={sender.connectionId}>{senderLabel(sender)}</option>
                ))}
              </SavedSelect>
            </FormField>
            <SavedTextField disabled={locked} label={t('setup.senderName')} maxLength={NEWSLETTER_LIMITS.fromNameCharacters}
              onDirtyChange={onFromNameDirty} onSave={(fromName) => save({ fromName })}
              required value={campaign.fromName} />
          </div>
        </div>
      </SettingsRow>
      <SettingsRow description={t('setup.subjectHelp')} layout="stacked" title={step('subject', t('setup.subject'))}>
        {/* Top-aligned: only one of the two has a help line, and a stretched field pushes its input down. */}
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <SavedTextField disabled={locked} label={t('setup.subjectLine')} maxLength={NEWSLETTER_LIMITS.subjectCharacters}
            onDirtyChange={onSubjectDirty} onSave={(subject) => save({ subject })}
            placeholder={t('setup.subjectPlaceholder')} required value={campaign.subject} />
          <SavedTextField disabled={locked} help={t('setup.previewTextHelp')} label={t('setup.previewText')}
            maxLength={NEWSLETTER_LIMITS.previewTextCharacters} onDirtyChange={onPreviewTextDirty}
            onSave={(previewText) => save({ previewText })}
            value={campaign.previewText} />
        </div>
      </SettingsRow>
      <SettingsRow
        description={campaign.hasContent
          ? t('setup.contentEdited', { when: formatMoment(campaign.updatedAt, locale) }) : t('setup.contentEmpty')}
        layout="stacked"
        title={step('content', t('setup.content'))}
      >
        <div className="flex flex-wrap items-start gap-4">
          {campaign.hasContent ? (
            <button aria-label={t('actions.preview')} className="rounded-md border border-[color:var(--sep)]" onClick={onPreview}
              type="button">
              <EmailThumbnail document={campaign.content} pictureUrl={pictureUrl} sent={campaign.sendContext} />
            </button>
          ) : null}
          <button className="admin-button admin-button-secondary" disabled={locked} onClick={onEditContent} type="button">
            {t(campaign.hasContent ? 'setup.editEmail' : 'setup.writeEmail')}
          </button>
        </div>
      </SettingsRow>
      <SettingsRow description={t('setup.followUp.help')} layout="stacked" title={t('setup.followUp.title')}>
        <SavedSelect className="max-w-md" disabled={locked} label={t('setup.followUp.title')}
          onSave={(value) => save({ agentId: value || null })} value={campaign.agentId ?? NONE}>
          <option value={NONE}>{inheritLabel}</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>{agentSelectionLabel(agent.name, agent.visibility)}</option>
          ))}
        </SavedSelect>
      </SettingsRow>
    </SettingsGroup>
  )
}
