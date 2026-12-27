import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { NEWSLETTER_LIMITS, newsletterMissingSteps, newsletterPictureIds, type NewsletterCampaign, type NewsletterEmailDocument } from '@nessie/schemas'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import {
  useNewsletterAgents,
  useNewsletterCampaigns,
  useNewsletterSenders,
  useNewsletterSettings,
  useSendNewsletterTest,
  useUnscheduleNewsletterCampaign,
  useUpdateNewsletterCampaign,
} from '../../../../facades/comms-newsletter/hooks'
import { useTitleRename } from '../../../../hooks/useTitleRename'
import { Button } from '../../../primitives/Button'
import { Notice } from '../../../primitives/Notice'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { QueryState } from '../../../shared/QueryState'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { NewsletterPicturesProvider, useNewsletterPictures } from './builder/pictures'
import { DeleteCampaignDialog, DuplicateCampaignDialog } from './CampaignDialogs'
import { StatusPill } from './CampaignsTable'
import { EmailPreviewDialog } from './email/EmailPreviewDialog'
import { formatMoment, usualSendHour } from './newsletter-format'
import { useNewsletterRefusal } from './newsletter-errors'
import { ScheduleDialog, SendDialog } from './SendDialogs'
import { SetupRows } from './SetupRows'
import { StartEmailDialog } from './StartEmailDialog'
import { useSendLanguage } from './useSendLanguage'

type Open = 'delete' | 'duplicate' | 'preview' | 'schedule' | 'send' | 'start' | null
type PictureUrl = (pictureId: string) => string | null
const WithPictureUrls = ({ children }: { children: (pictureUrl: PictureUrl) => ReactNode }) =>
  <>{children(useNewsletterPictures().urlFor)}</>
const DraftPictures = ({ children, content }: {
  children: (pictureUrl: PictureUrl | undefined) => ReactNode; content: NewsletterEmailDocument
}) => {
  const settings = useNewsletterSettings()
  const wanted = useMemo(() => newsletterPictureIds(content), [content])
  if (wanted.length === 0) return <>{children(undefined)}</>
  return (
    <NewsletterPicturesProvider folder={settings.data?.picturesFolder ?? null} wanted={wanted}>
      <WithPictureUrls>{children}</WithPictureUrls>
    </NewsletterPicturesProvider>
  )
}

/**
 * A campaign that has not gone yet: the five things it needs, each a row a
 * person fills in place, and at the bottom the one line that says whether it
 * can go, beside Send. Send and Schedule first work out who gets it and only
 * then ask. Scheduled, the rows are read-only until it is unscheduled, and
 * the people it goes to are the ones who were on the list when it was
 * scheduled.
 */
export const CampaignSetup = ({ campaign, now, onBackToList, onDuplicated, onEditContent }: {
  campaign: NewsletterCampaign
  now: number
  onBackToList: () => void
  onDuplicated: (id: string) => void
  onEditContent: () => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const refusal = useNewsletterRefusal()
  const language = useSendLanguage()
  const lists = useContactLists()
  const senders = useNewsletterSenders()
  const agents = useNewsletterAgents()
  const settings = useNewsletterSettings()
  const campaigns = useNewsletterCampaigns()
  const unschedule = useUnscheduleNewsletterCampaign()
  const test = useSendNewsletterTest()
  const update = useUpdateNewsletterCampaign()
  // The delivery endpoints send the stored campaign. A text edit can still be
  // waiting for blur or remain in the field after a refused write.
  const [fromNameDirty, setFromNameDirty] = useState(false)
  const [subjectDirty, setSubjectDirty] = useState(false)
  const [previewTextDirty, setPreviewTextDirty] = useState(false)
  const unsaved = fromNameDirty || subjectDirty || previewTextDirty || update.isPending
  // The team's name for the campaign is renamed by pressing it; the subject is a row below.
  const title = useTitleRename(campaign.name, (name) => update.mutateAsync({ id: campaign.id, patch: { name } }))
  const [dialog, setDialog] = useState<Open>(null)
  // What the footer's buttons last answered: a test that went, or a refusal, said above them.
  const [notice, setNotice] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null)

  // The rows are choices among these; until they are in, a row would show "Choose…" over a choice already made.
  const support = {
    isError: lists.isError || senders.isError || agents.isError || settings.isError,
    isLoading: lists.isLoading || senders.isLoading || agents.isLoading || settings.isLoading,
    refetch: () => Promise.all([lists.refetch(), senders.refetch(), agents.refetch(), settings.refetch()]),
  }
  const supported = !support.isError && lists.data !== undefined && senders.data !== undefined
    && agents.data !== undefined && settings.data !== undefined
  const list = lists.data?.find((row) => row.id === campaign.listId) ?? null
  const scheduled = campaign.status === 'scheduled'
  // A list deleted since it was chosen is no list: the campaign names one the team no longer has.
  const missing = newsletterMissingSteps(
    supported && !list && !campaign.resend ? { ...campaign, listId: null } : campaign,
  )
  const ready = supported && !unsaved && missing.length === 0
  // A test goes to the person asking, so it needs everything but a list.
  const testable = !unsaved && newsletterMissingSteps(campaign).every((step) => step === 'recipients')
  // Every footer carries the team's postal address; without one the email still goes, so this is a note, not a step.
  const noAddress = settings.data !== undefined && !settings.data.postalAddress.trim()
  const subject = {
    id: campaign.id, listName: list?.name ?? null, resend: campaign.resend !== null, subject: campaign.subject,
  }

  const sendTest = () => {
    setNotice(null)
    test.mutateAsync({ id: campaign.id, language })
      .then((result) => setNotice({ text: t('setup.testSent', { email: result.sentTo }), tone: 'success' }))
      .catch((failure: unknown) => setNotice({ text: refusal(failure, t('setup.testFailed')), tone: 'danger' }))
  }
  const backToDraft = () => {
    setNotice(null)
    unschedule.mutateAsync(campaign.id)
      .catch((failure: unknown) => setNotice({ text: refusal(failure, t('setup.unscheduleFailed')), tone: 'danger' }))
  }

  const actions: PageHeaderAction[] = [
    { icon: 'eye', id: 'preview', label: t('actions.preview'), onSelect: () => setDialog('preview'), priority: 50 },
    {
      id: 'more', items: [

        { id: 'duplicate', label: t('actions.duplicate'), onSelect: () => setDialog('duplicate') },
        // A scheduled campaign is unscheduled before it is thrown away, so nothing agreed vanishes in one press.
        ...(scheduled ? [] : [
          { id: 'sep', kind: 'separator' as const },
          { id: 'delete', label: t('actions.delete'), onSelect: () => setDialog('delete') },
        ]),
      ], kind: 'menu', label: t('actions.more'), priority: 10,
    },
  ]
  const unscheduleButton = (compact?: boolean) => (
    <Button compact={compact} disabled={unschedule.isPending} onClick={backToDraft}>{t('setup.unschedule')}</Button>
  )

  return (
    <DraftPictures content={campaign.content}>
      {(pictureUrl) => (
        <>
          <ScreenHeader actions={actions} onBack={onBackToList}
            rename={{ label: t('rename.label'), maxLength: NEWSLETTER_LIMITS.nameCharacters, onRename: title.rename }}
            title={title.name} />
          <PageBody className="gap-5">
            <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
              <StatusPill status={campaign.status} />
              {scheduled && campaign.scheduledFor ? <span>{formatMoment(campaign.scheduledFor, locale)}</span> : null}
              <SaveStatus error={title.autosave.error ? refusal(title.autosave.error, t('rename.failed')) : null}
                onRetry={title.autosave.retry} state={title.autosave.state} />
            </div>
            {scheduled ? (
              <Notice role="status" tone="info">
                <span className="flex flex-wrap items-center justify-between gap-3">
                  <span>
                    {t(campaign.resend ? 'setup.scheduledNoticeResend' : 'setup.scheduledNotice', {
                      count: campaign.counts?.recipients ?? 0, list: list?.name ?? t('resend.theList'),
                      when: formatMoment(campaign.scheduledFor ?? campaign.updatedAt, locale),
                    })}
                  </span>
                  {unscheduleButton(true)}
                </span>
              </Notice>
            ) : null}
            {campaign.resend ? <p className="text-sm text-[color:var(--tx2)]">{t('setup.isResend')}</p> : null}
            {noAddress ? (
              <p className="text-sm text-[color:var(--tx2)]">
                {t('setup.noPostalAddress')}{' '}
                <Link className="text-[color:var(--lnk)] hover:underline" to="/comms/newsletter?tab=settings">
                  {t('setup.noPostalAddressLink')}
                </Link>
              </p>
            ) : null}
            <QueryState errorLabel={t('setup.loadFailed')} loadingLabel={t('setup.loading')} query={support}>
              {() => (
                <SetupRows
                  agents={agents.data ?? []}
                  campaign={campaign}
                  followUp={settings.data?.followUp ?? { byList: {}, defaultAgentId: null }}
                  lists={lists.data ?? []}
                  locked={scheduled}
                  missing={missing}
                  // An email not begun is started from something first; one begun opens in the builder.
                  onEditContent={campaign.hasContent ? onEditContent : () => setDialog('start')}
                  onFromNameDirty={setFromNameDirty}
                  onPreview={() => setDialog('preview')}
                  onPreviewTextDirty={setPreviewTextDirty}
                  onSubjectDirty={setSubjectDirty}
                  pictureUrl={pictureUrl}
                  save={(patch) => update.mutateAsync({ id: campaign.id, patch })}
                  senders={senders.data ?? []}
                />
              )}
            </QueryState>
          </PageBody>
          <PageFooter>
            {/* What the footer's buttons answered, beside them: the page above may be scrolled anywhere. */}
            {notice ? (
              <div className="border-t border-[color:var(--sep)] pt-3">
                <Notice role={notice.tone === 'danger' ? 'alert' : 'status'} tone={notice.tone}>{notice.text}</Notice>
              </div>
            ) : null}
            <div className={`flex flex-wrap items-center justify-between gap-3 py-3 ${notice ? '' : 'border-t border-[color:var(--sep)]'}`}>
              <span className="text-sm text-[color:var(--tx2)]">
                {scheduled ? t('setup.readyScheduled')
                  : update.isPending ? <SaveStatus state="saving" />
                    : !supported || unsaved ? ''
                      : missing.length > 0 ? t('setup.notReady', {
                        steps: missing.map((step) => t(`setup.steps.${step}`)).join(', '),
                      })
                        : campaign.resend ? t('setup.readyResend')
                          : t('setup.ready', { count: list?.count ?? 0, list: list?.name ?? '' })}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={!testable || test.isPending} onClick={sendTest}>{t('setup.sendTest')}</Button>
                {scheduled ? unscheduleButton() : (
                  <>
                    <Button disabled={!ready} onClick={() => setDialog('schedule')}>{t('setup.schedule')}</Button>
                    <Button disabled={!ready} onClick={() => setDialog('send')} variant="primary">{t('setup.send')}</Button>
                  </>
                )}
              </div>
            </div>
          </PageFooter>
          {dialog === 'send' ? (
            <SendDialog campaign={subject} onClose={() => setDialog(null)} onSent={() => setDialog(null)} />
          ) : null}
          {dialog === 'schedule' ? (
            <ScheduleDialog campaign={subject} now={now} onClose={() => setDialog(null)}
              onScheduled={() => setDialog(null)} usualHour={usualSendHour(campaigns.data ?? [])} />
          ) : null}
          {dialog === 'start' ? (
            <StartEmailDialog
              campaign={campaign}
              onClose={() => setDialog(null)}
              onStarted={() => { setDialog(null); onEditContent() }}
              pastCampaigns={(campaigns.data ?? []).filter((row) => row.hasContent && row.id !== campaign.id)}
            />
          ) : null}

          <DuplicateCampaignDialog campaign={dialog === 'duplicate' ? campaign : null} onClose={() => setDialog(null)}
            onDuplicated={(id) => { setDialog(null); onDuplicated(id) }} />
          <DeleteCampaignDialog campaign={dialog === 'delete' ? campaign : null} onClose={() => setDialog(null)}
            onDeleted={() => { setDialog(null); onBackToList() }} />
          <EmailPreviewDialog
            email={{
              content: campaign.content, fromName: campaign.fromName, previewText: campaign.previewText,
              senderAddress: campaign.sender?.address ?? null, subject: campaign.subject,
            }}
            onClose={() => setDialog(null)}
            open={dialog === 'preview'}
            pictureUrl={pictureUrl}
            sent={campaign.sendContext}
          />
        </>
      )}
    </DraftPictures>
  )
}
