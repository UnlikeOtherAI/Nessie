import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { agentSelectionLabel } from '../../../shared/AgentVisibilityPill'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { SettingsGroup, SettingsRow } from '../../../shared/SettingsRows'
import { DuplicateCampaignDialog, RenameCampaignDialog, ScheduleDialog, SendConfirmDialog } from './CampaignDialogs'
import { EmailPreviewDialog } from './email-builder/EmailPreviewDialog'
import { EmailThumbnail } from './email-builder/EmailThumbnail'
import { allBlocks } from './email-blocks'
import { formatMoment, usualSendHour } from './newsletter-format'
import { effectiveAgent, isReadyToSend, missingSteps, type Campaign } from './newsletter-model'
import { newsletterActions, useNewsletterState } from './newsletter-store'

const NONE = ''

/**
 * A campaign that has not gone yet: the five things it needs, each a row a
 * person fills in place — who gets it, who it is from, what the subject says,
 * the email itself, and which agent follows up — and at the bottom the one
 * line that says whether it can go, beside Send. Scheduled, the rows are
 * read-only until it is unscheduled, because a change after the time was
 * agreed is a surprise.
 */
export const CampaignSetup = ({ campaign, now, onDeleted, onDuplicated, onEditContent }: {
  campaign: Campaign
  now: number
  onDeleted: () => void
  onDuplicated: (id: string) => void
  onEditContent: () => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const state = useNewsletterState()
  const [dialog, setDialog] = useState<'delete' | 'duplicate' | 'preview' | 'rename' | 'schedule' | 'send' | null>(null)
  const [testSentTo, setTestSentTo] = useState<string | null>(null)
  const list = state.lists.find((row) => row.id === campaign.listId) ?? null
  const scheduled = campaign.status === 'scheduled'
  const missing = missingSteps(campaign)
  const ready = isReadyToSend(campaign)
  const blocks = allBlocks(campaign.content).length
  const inherited = effectiveAgent({ agentId: null, listId: campaign.listId }, state.settings.followUp)
  const inheritedAgent = inherited ? state.agents.find((agent) => agent.id === inherited.agentId) : null
  const inheritLabel = inheritedAgent
    ? t(inherited?.source === 'list' ? 'setup.followUp.fromList' : 'setup.followUp.fromDefault', { name: inheritedAgent.name })
    : t('setup.followUp.nobody')
  const update = (patch: Parameters<typeof newsletterActions.updateCampaign>[1]) =>
    newsletterActions.updateCampaign(campaign.id, patch)

  const actions: PageHeaderAction[] = [
    { icon: 'eye', id: 'preview', label: t('actions.preview'), onSelect: () => setDialog('preview'), priority: 50 },
    {
      id: 'more', items: [
        { id: 'rename', label: t('actions.rename'), onSelect: () => setDialog('rename') },
        { id: 'duplicate', label: t('actions.duplicate'), onSelect: () => setDialog('duplicate') },
        { id: 'sep', kind: 'separator' },
        { id: 'delete', label: t('actions.delete'), onSelect: () => setDialog('delete') },
      ], kind: 'menu', label: t('actions.more'), priority: 10,
    },
  ]

  return (
    <>
      <ScreenHeader actions={actions} onBack={() => undefined} title={campaign.name} />
      <PageBody className="gap-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          <Pill height="control" radius="chip" tone={scheduled ? 'info' : 'muted'}>{t(`status.${campaign.status}`)}</Pill>
          {scheduled && campaign.scheduledFor ? <span>{t('setup.scheduledLine', { when: formatMoment(campaign.scheduledFor, locale) })}</span> : null}
        </div>
        {scheduled ? (
          <Notice role="status" tone="info">
            <span className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {t('setup.scheduledNotice', {
                  count: list?.count ?? 0, list: list?.name ?? '', when: formatMoment(campaign.scheduledFor ?? '', locale),
                })}
              </span>
              <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => newsletterActions.unschedule(campaign.id)}
                type="button">{t('setup.unschedule')}</button>
            </span>
          </Notice>
        ) : null}
        {campaign.resend ? <p className="text-sm text-[color:var(--tx2)]">{t('setup.isResend')}</p> : null}
        <SettingsGroup title={t('setup.title')}>
          <SettingsRow description={list ? t('setup.recipientsCount', { count: list.count }) : t('setup.recipientsHelp')}
            layout="stacked" title={t('setup.recipients')}>
            <Select aria-label={t('setup.recipients')} className="max-w-md" disabled={scheduled}
              onChange={(event) => update({ listId: event.target.value || null })} value={campaign.listId ?? NONE}>
              <option value={NONE}>{t('setup.chooseList')}</option>
              {state.lists.map((row) => (
                <option key={row.id} value={row.id}>{t('new.listOption', { count: row.count, name: row.name })}</option>
              ))}
            </Select>
          </SettingsRow>
          <SettingsRow description={t('setup.senderHelp')} layout="stacked" title={t('setup.sender')}>
            <Select aria-label={t('setup.sender')} className="max-w-md" disabled={scheduled}
              onChange={(event) => {
                const sender = state.settings.senders.find((row) => row.email === event.target.value)
                update({ fromEmail: sender?.email ?? '', fromName: sender?.name ?? '' })
              }}
              value={campaign.fromEmail}>
              <option value={NONE}>{t('setup.chooseSender')}</option>
              {state.settings.senders.map((sender) => (
                <option key={sender.email} value={sender.email}>{sender.name} ‹{sender.email}›</option>
              ))}
            </Select>
          </SettingsRow>
          <SettingsRow description={t('setup.subjectHelp')} layout="stacked" title={t('setup.subject')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t('setup.subjectLine')} required>
                <Input disabled={scheduled} maxLength={200} placeholder={t('setup.subjectPlaceholder')}
                  onChange={(event) => update({ subject: event.target.value })} value={campaign.subject} />
              </FormField>
              <FormField help={t('setup.previewTextHelp')} label={t('setup.previewText')}>
                <Input disabled={scheduled} maxLength={200} value={campaign.previewText}
                  onChange={(event) => update({ previewText: event.target.value })} />
              </FormField>
            </div>
          </SettingsRow>
          <SettingsRow
            description={blocks === 0 ? t('setup.contentEmpty') : t('setup.contentEdited', { when: formatMoment(campaign.updatedAt, locale) })}
            layout="stacked"
            title={t('setup.content')}
          >
            <div className="flex flex-wrap items-start gap-4">
              {blocks > 0 ? (
                <button aria-label={t('actions.preview')} className="rounded-md border border-[color:var(--sep)]" onClick={() => setDialog('preview')} type="button">
                  <EmailThumbnail document={campaign.content} />
                </button>
              ) : null}
              <button className="admin-button admin-button-secondary" disabled={scheduled} onClick={onEditContent} type="button">
                {t(blocks === 0 ? 'setup.writeEmail' : 'setup.editEmail')}
              </button>
            </div>
          </SettingsRow>
          <SettingsRow description={t('setup.followUp.help')} layout="stacked" title={t('setup.followUp.title')}>
            <Select aria-label={t('setup.followUp.title')} className="max-w-md" disabled={scheduled}
              onChange={(event) => update({ agentId: event.target.value || null })} value={campaign.agentId ?? NONE}>
              <option value={NONE}>{inheritLabel}</option>
              {state.agents.map((agent) => (
                <option key={agent.id} value={agent.id}>{agentSelectionLabel(agent.name, agent.visibility)}</option>
              ))}
            </Select>
          </SettingsRow>
        </SettingsGroup>
        {testSentTo ? <Notice role="status" tone="success">{t('setup.testSent', { email: testSentTo })}</Notice> : null}
      </PageBody>
      <PageFooter>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--sep)] py-3">
          <span className="text-sm text-[color:var(--tx2)]">
            {scheduled ? t('setup.readyScheduled')
              : ready ? t('setup.ready', { count: list?.count ?? 0, list: list?.name ?? '' })
                : t('setup.notReady', { steps: missing.map((step) => t(`setup.steps.${step}`)).join(', ') })}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {scheduled ? (
              <>
                <button className="admin-button admin-button-secondary" onClick={() => setTestSentTo('you@acmecoffee.cz')} type="button">
                  {t('setup.sendTest')}
                </button>
                {/* Neither is the thing this screen exists for: the send is already agreed, so nothing is filled. */}
                <button className="admin-button admin-button-secondary" onClick={() => setDialog('send')} type="button">{t('setup.sendNow')}</button>
                <button className="admin-button admin-button-secondary" onClick={() => newsletterActions.unschedule(campaign.id)} type="button">
                  {t('setup.unschedule')}
                </button>
              </>
            ) : (
              <>
                <button className="admin-button admin-button-secondary" disabled={blocks === 0}
                  onClick={() => setTestSentTo('you@acmecoffee.cz')} type="button">{t('setup.sendTest')}</button>
                <button className="admin-button admin-button-secondary" disabled={!ready} onClick={() => setDialog('schedule')} type="button">
                  {t('setup.schedule')}
                </button>
                <button className="admin-button admin-button-primary" disabled={!ready} onClick={() => setDialog('send')} type="button">
                  {list ? t('setup.sendTo', { count: list.count }) : t('setup.send')}
                </button>
              </>
            )}
          </div>
        </div>
      </PageFooter>
      <SendConfirmDialog campaign={campaign} list={list} onClose={() => setDialog(null)}
        onSend={() => { newsletterActions.send(campaign.id); setDialog(null) }} open={dialog === 'send'} />
      <ScheduleDialog list={list} now={now} onClose={() => setDialog(null)}
        onSchedule={(iso) => { newsletterActions.schedule(campaign.id, iso); setDialog(null) }} open={dialog === 'schedule'}
        usualHour={usualSendHour(state.campaigns)} />
      <RenameCampaignDialog campaign={campaign} onClose={() => setDialog(null)}
        onRename={(name) => { update({ name }); setDialog(null) }} open={dialog === 'rename'} />
      <DuplicateCampaignDialog campaign={dialog === 'duplicate' ? campaign : null} onClose={() => setDialog(null)}
        onDuplicate={(name) => {
          const copy = newsletterActions.duplicateCampaign(campaign.id, name)
          setDialog(null)
          if (copy) onDuplicated(copy.id)
        }} />
      <ConfirmDialog body={t('delete.body')} cancelLabel={t('actions.cancel')} confirmLabel={t('actions.delete')} destructive
        onCancel={() => setDialog(null)}
        onConfirm={() => { newsletterActions.deleteCampaign(campaign.id); setDialog(null); onDeleted() }}
        open={dialog === 'delete'} title={t('delete.title', { name: campaign.name })} />
      <EmailPreviewDialog campaign={campaign} onClose={() => setDialog(null)} open={dialog === 'preview'} />
    </>
  )
}
