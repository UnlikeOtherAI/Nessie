import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Skeleton, SkeletonBlock } from '../../primitives/Skeleton'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { Suspense, useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { lazyDoorway } from '../../../hooks/lazy-doorway'

import { ApiClientError } from '@nessie/client-core'
import { APPROVAL_ACTIONS, ApprovalGateMetadataSchema } from '@nessie/schemas'

import {
  useApprovalPresentation,
  useMailSendApprovalDraft,
  useResolveApproval,
  useTicketPublicationDraft,
} from '../../../facades/approvals/hooks'
import {
  useGrantFromApproval,
  type ApprovalDuration,
} from '../../../facades/approvals/gate-hooks'
import { useToasts } from '../../../providers/ToastProvider'
import { ApprovalDecisionLine } from './ApprovalDecisionLine'
import { answeredSendLine } from '../../../facades/approvals/presentation'
import { MailboxSendApprovalPreview } from './MailboxSendApprovalPreview'
import { AdvertisingApprovalTerms } from './AdvertisingApprovalTerms'
import { TicketPublicationApprovalPreview } from './TicketPublicationApprovalPreview'
import type { ApprovalGateMetadata } from '@nessie/schemas'
import { ActorName, useActorNames } from '../../shared/ActorName'
import { ChatCardShell } from '../../shared/ChatCardShell'

// The gate is part of every conversation, so a request and its Approve and
// Cancel are never waited for. A request of another feature's own kind — a
// DeepCRM decision, an outreach batch, a customer record, an email to send —
// is drawn by that feature's form, which loads when such a request is shown
// (docs/standards/admin/first-load.md). The two previews drawn inside the
// ordinary card stay here: its Approve must never be live before the email or
// the ticket comment it approves can be seen.
const DeepCrmApprovalCard = lazyDoorway(() => import('../deep-crm/DeepCrmApprovalCard')
  .then((module) => module.DeepCrmApprovalCard))
const OutreachApprovalCard = lazyDoorway(() => import('../comms/outreach/OutreachApprovalCard')
  .then((module) => module.OutreachApprovalCard))
const CommsRecordApprovalCard = lazyDoorway(() => import('../comms/CommsRecordApprovalCard')
  .then((module) => module.CommsRecordApprovalCard))
const MailApprovalForm = lazyDoorway(() => import('./MailApprovalForm')
  .then((module) => module.MailApprovalForm))

/** Holds a feature's request card open while its code loads; the card then shows its own waiting state. */
const requestCardFallback = <SkeletonBlock className="mt-2 h-16 w-full max-w-2xl rounded-lg" />
/** The email form's own waiting shape: one card around the frozen draft's skeleton. */
const mailFormFallback = <ChatCardShell><Skeleton variant="detail" /></ChatCardShell>

type Resolution = 'approved' | 'rejected'

const readApprovalGate = (
  metadata: Record<string, unknown> | undefined,
): ApprovalGateMetadata | null => {
  const parsed = ApprovalGateMetadataSchema.safeParse(metadata?.approvalGate)
  return parsed.success ? parsed.data : null
}

/**
 * What the card says when the server authored no headline.
 *
 * A tool gate always carries one; the other kinds an agent proposes do not,
 * because until this card existed they had no surface to say anything on.
 */
const fallbackHeadline = (
  gate: ApprovalGateMetadata,
  t: (key: string, options?: Record<string, string>) => string,
): string => {
  if (gate.action === 'knowledge.page.publish') return t('child.approvalGate.pageWaiting')
  if (gate.action === 'agent.todo_template.publish') return t('child.approvalGate.todoWaiting')
  return t('child.approvalGate.agentWaiting', { tool: gate.toolName ?? gate.action })
}

const DURATIONS: { value: ApprovalDuration; key: string }[] = [
  { value: 'today', key: 'today' }, { value: '30d', key: 'days30' },
  { value: 'forever', key: 'untilDisabled' },
]

const readString = (
  context: Record<string, unknown> | null | undefined,
  key: string,
): string | null => {
  const value = context?.[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * The in-thread doorway for a suspended tool gate. Approval data is never
 * copied into message metadata: this resolves the opaque id through the same
 * entitlement-scoped facade as the owning /approvals surface.
 *
 * The card answers three questions in order — what will happen, who finds out,
 * and how to stop being asked. The audience line is the point: it is the actual
 * thing being approved. Exact arguments sit behind a disclosure, because they
 * are what a person checks when something looks wrong rather than what they
 * decide on. Mail sends are the exception: their pinned approver sees the full
 * frozen draft before approval, because a truncated argument summary cannot
 * provide informed consent for blind copies or the body.
 *
 * The card is the question, so it is answered here, once: one primary button
 * named for the action — Send for an email, Approve otherwise — and Cancel.
 */
export const ApprovalGate = ({
  metadata, messageContent = null, projectedReceipt = false,
}: {
  metadata: Record<string, unknown> | undefined
  projectedReceipt?: boolean
  messageContent?: ReactNode
}) => {
  const { t } = useTranslation('channels')
  const { me } = useAuthSession()
  const { t: computers } = useTranslation('executors')
  const { t: recruits } = useTranslation('recruits')
  const { t: comms } = useTranslation('comms')
  const gate = readApprovalGate(metadata)
  const { approval, clients } = useApprovalPresentation(gate)
  const active = !projectedReceipt && gate?.status === 'pending' && approval.data?.status === 'pending'
  // An email to an agent's subscribers is shown whole, like any send, on the ordinary card
  // (docs/standards/agent-email-subscribers.md).
  const mailSendTool = gate?.toolName === 'email_send' || gate?.toolName === 'mailbox_send'
    || gate?.toolName === 'gmail_draft_send' || gate?.toolName === 'email_subscribers_send'
    || (gate?.toolName === 'clients_reply' && clients.kind === 'email')
    ? gate.toolName : undefined
  const isMailSend = Boolean(mailSendTool)
  const isGmailSend = mailSendTool === 'gmail_draft_send'
  const usesMailForm = mailSendTool === 'clients_reply' || mailSendTool === 'email_send'
  const mailDraft = useMailSendApprovalDraft(
    mailSendTool, isMailSend ? gate?.approvalId : undefined, Boolean(active),
  )
  const isTicketPublication = gate?.toolName === 'ticket_comment_add'
    && approval.data?.context?.['publicationPreview'] === true
  // Server-set for a write whose details are the exact content being approved
  // (a Google Doc's text, a Sheet's cells): shown open, never behind a toggle.
  const isContentPreview = approval.data?.context?.['contentPreview'] === true
  const ticketDraft = useTicketPublicationDraft(isTicketPublication ? gate?.approvalId : undefined,
    Boolean(!projectedReceipt && isTicketPublication && ['pending', 'approved'].includes(approval.data?.status ?? '')))
  const [readyFiles, setReadyFiles] = useState<{ approvalId?: string; ids: string[] }>({ ids: [] })
  const onFileState = useCallback((id: string, ready: boolean) => {
    setReadyFiles((previous) => {
      const ids = previous.approvalId === gate?.approvalId ? previous.ids : []
      if (previous.approvalId === gate?.approvalId && ids.includes(id) === ready) return previous
      const next = ready ? [...new Set([...ids, id])] : ids.filter((value) => value !== id)
      return { approvalId: gate?.approvalId, ids: next }
    })
  }, [gate?.approvalId])
  const resolve = useResolveApproval()
  const { pushToast } = useToasts()
  const grant = useGrantFromApproval()
  const [duration, setDuration] = useTranscriptRowState<ApprovalDuration>('approval:duration', '30d')
  const [showDetails, setShowDetails] = useTranscriptRowState('approval:details', false)
  const navigate = useOpenRoute()
  const resolveActor = useActorNames({ people: false })

  if (!gate) return messageContent
  const context = approval.data?.context ?? null
  const setup = gate.toolName === 'dev_thread_provision'
  const setupComponent = readString(context, 'setupComponent')
  const setupMachine = readString(context, 'setupMachine')
  const setupPrompt = setup && setupComponent && setupMachine
    ? computers(readString(context, 'setupOperation') === 'provision_machine' ? 'setup.provision' : 'setup.install',
      { component: setupComponent, machine: setupMachine }) : null
  const pageId = readString(context, 'pageId')
  const spaceId = readString(context, 'spaceId')
  const openable = gate.action === 'knowledge.page.publish' && pageId && spaceId
    ? { href: `/knowledge-base?spaceId=${spaceId}&pageId=${pageId}`, label: t('child.approvalGate.openPage') }
    : gate.action === 'agent.todo_template.publish' && approval.data?.agentId
      ? { href: `/admin/agents/${approval.data.agentId}?tab=activity`, label: t('child.approvalGate.openTodos') }
      : null

  const openSubject = openable ? (
    <div className="mt-2">
      <button
        className="admin-button admin-button-secondary admin-button-compact"
        data-testid="approval-gate-open-subject"
        onClick={() => navigate(openable.href)}
        type="button"
      >
        {openable.label}
      </button>
    </div>
  ) : null
  const status = approval.data?.status ?? gate.status
  const publication = approval.data?.documentPublicationOutcome
  const publicationResult = publication ? t(`child.approvalGate.document.${publication}`) : null
  const statusLabel = t(`child.approvalGate.status${status.replace(/^./, (char) => char.toUpperCase())}`)
  const sendAnswer = answeredSendLine(gate.toolName, status)
  if (projectedReceipt) {
    // A read here can authorize the subject link. Answering the request belongs to its original conversation.
    return <div className="mt-2 text-sm" data-testid="approval-receipt">
      {approval.data && clients.kind !== 'unknown' && <p>{setupPrompt ?? readString(context, 'headline') ?? approval.data.reason}</p>}
      <span>{approval.isError || clients.kind === 'unknown' ? t('child.approvalGate.approvalUnavailable') : statusLabel}</span>
      {publicationResult && <p>{publicationResult}</p>}
      {openSubject}
    </div>
  }
  // DeepCRM decides who may answer its own requests, and records a note with
  // the decision: its rows, viewer states and buttons are its own card's. The
  // request row's action decides as well as the card's, because a worker of
  // the previous build stamped the origin card `tool.invoke`.
  if (
    gate.action === APPROVAL_ACTIONS.deepCrmToolContinue
    || approval.data?.action === APPROVAL_ACTIONS.deepCrmToolContinue
  ) {
    return <>{messageContent}
      <Suspense fallback={requestCardFallback}>
        <DeepCrmApprovalCard
          approval={approval.data ?? null}
          gateStatus={gate.status}
          isError={approval.isError}
          isRetrying={approval.isFetching}
          onRetry={() => { void approval.refetch() }}
        />
      </Suspense>
    </>
  }

  if (gate.action === APPROVAL_ACTIONS.clientsBatchSend) {
    return <>{messageContent}<Suspense fallback={requestCardFallback}>
      <OutreachApprovalCard active={Boolean(active)} approval={approval.data}
        failed={approval.isError} onRetry={() => { void approval.refetch() }} />
    </Suspense></>
  }

  // A customer run's proposal is drawn from its entry as the viewer reads it, never from the stored sentence.
  if (gate.action === APPROVAL_ACTIONS.clientsRecordApply) {
    return <Suspense fallback={requestCardFallback}>
      <CommsRecordApprovalCard context={approval.data?.context} fallback={comms('records.cardFallback')} />
    </Suspense>
  }

  // Server-authored: a plain-language description beats the tool id, and the
  // audience line is what the person is really being asked about.
  const advertising = readString(context, 'advertisingOperation')
  const uploadClient = readString(context, 'advertisingHandoffProjectId')
  const showAssets = advertising === 'adgoes_asset_upload_begin' && approval.data?.status === 'approved' &&
    context?.['advertisingUploadReady'] === true &&
    Boolean(me?.user.id && readString(context, 'advertisingHandoffOwner') === me.user.id) &&
    uploadClient && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(uploadClient)
  const providerAuthorization = advertising === 'adgoes_platform_account_connect' && approval.data?.status === 'approved' &&
    me?.user.id && readString(context, 'advertisingHandoffOwner') === me.user.id
    ? readString(context, 'advertisingAuthorizationUrl') : null
  const headline = advertising ? recruits('advertising.operations.' + advertising) : readString(context, 'headline')
  const audience = setup ? computers('setup.audience') : advertising ? recruits('advertising.' + (context?.['advertisingSpend'] === true ? 'spend' : 'exact'))
    : readString(context, 'audience')
  const details = isMailSend || isTicketPublication ? null : readString(context, 'inputSummary')
  const boundaryReason = setup ? null : readString(context, 'boundaryReason')
  const reason = approval.data?.reason
  const canApprove = (!setup || Boolean(setupPrompt)) && clients.kind !== 'unknown' && (!isMailSend || Boolean(mailDraft.data))
    && (!isTicketPublication || (ticketDraft.isSuccess && ticketDraft.data.state === 'pending'
      && ticketDraft.data.files.every((file) => readyFiles.approvalId === gate?.approvalId
        && readyFiles.ids.includes(file.id))))
  // Which agent is asking. The same resolution the audit trail uses, for the
  // same reason: an id answers nothing about whether to say yes, so an agent the
  // surface cannot name (a family chat has no agent directory) is left out.
  const resolvedAsker = approval.data?.agentId ? resolveActor('agent', approval.data.agentId) : null
  const asker = resolvedAsker?.named ? resolvedAsker : null
  const submit = (resolution: Resolution) => {
    resolve.mutate(
      { id: gate.approvalId, resolution },
      {
        onError: (error) => {
          if (error instanceof ApiClientError && error.code === 'PLATFORM_SKILL_CHANGED') {
            pushToast({ title: t('child.approvalGate.statusExpired'), body: t('child.approvalGate.skillChanged') })
            return
          }
          if (error instanceof ApiClientError && error.code === 'DOCUMENT_REVIEW_REQUIRED') {
            pushToast({ title: t('child.approvalGate.statusExpired'), body: t('child.approvalGate.document.review_required') })
            return
          }
          pushToast({ body: formErrorMessage(error, t('child.approvalGate.resolveError')), title: t('child.approvalGate.resolveError') })
        },
        onSuccess: (row) => {
          pushToast({
            body: resolution === 'approved' ? '' : t('child.approvalGate.actionRejected'),
            title: row?.documentPublicationOutcome ? t(`child.approvalGate.document.${row.documentPublicationOutcome}`)
              : resolution === 'approved' ? t('child.approvalGate.actionApproved') : t('child.approvalGate.actionRejectedTitle'),
          })
        },
      },
    )
  }

  const openConversation = clients.conversationPath
    ? <button className="admin-button admin-button-secondary mt-2" type="button"
      onClick={() => navigate(clients.conversationPath!)}>{comms('sender.openConversation')}</button> : null

  // The form is the question. Once it is answered, the ordinary card below keeps the record of it.
  if (usesMailForm && status === 'pending') {
    // The card names its kind before the request itself is read, so the email
    // form loads beside that read and is there when the request can be answered.
    if (gate.status === 'pending') MailApprovalForm.preload()
    if (!active) return null
    return <><Suspense fallback={mailFormFallback}>
      <MailApprovalForm draft={mailDraft.data} loading={mailDraft.isLoading} failed={mailDraft.isError}
        pending={resolve.isPending} error={resolve.isError ? t('child.approvalGate.resolveError') : null}
        onSend={() => resolve.mutate({ id: gate.approvalId, resolution: 'approved' })}
        onCancel={() => resolve.mutate({ id: gate.approvalId, resolution: 'rejected' })} />
    </Suspense>
      {openConversation}</>
  }

  return <>
    {clients.kind === 'unknown' || usesMailForm ? null : messageContent}
    <section
      className="mt-2 max-w-2xl rounded-lg border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)] p-3"
      data-testid="approval-gate"
    >
      <p className="text-[11px] font-semibold uppercase text-[color:var(--tx3)]">
        {status === 'approved' ? t('child.approvalGate.actionApproved')
          : status === 'pending' ? t('child.approvalGate.needsApproval') : statusLabel}
        {asker ? <span className="ml-1 normal-case font-normal">· <ActorName actor={asker} /></span> : null}
      </p>
      <p className="mt-1 text-sm font-semibold text-[color:var(--tx)]">
        {clients.kind === 'unknown' ? t('child.approvalGate.approvalUnavailable')
          : publicationResult ?? setupPrompt ?? headline ?? reason ?? (status === 'pending' ? fallbackHeadline(gate, t) : null)}
      </p>
      {isMailSend && approval.data ? <ApprovalDecisionLine approval={approval.data} /> : null}
      {/* An answered email's card is a record; who would have received it was part of the question. */}
      {audience && !usesMailForm ? (
        <p className="mt-1 text-sm font-semibold leading-5 text-[color:var(--tx2)]">
          {sendAnswer ? t(`child.approvalGate.${sendAnswer}`) : audience}
        </p>
      ) : null}
      {advertising && context ? <AdvertisingApprovalTerms context={context} /> : null}
      {advertising && context ? ([
        ['creative', context['advertisingCreative']], ['targeting', context['advertisingTargeting']], ['asset', context['advertisingAsset']],
        ['providerTerms', context['advertisingBudgetTerms']],
      ] as const).map(([key, value]) => value && typeof value === 'object' ? <div className="mt-2" key={key}>
        <p className="text-sm font-semibold">{recruits('advertising.terms.' + key)}</p>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(value, null, 2)}</pre>
      </div> : null) : null}
      {boundaryReason && !usesMailForm ? (
        <p className="mt-1 text-xs leading-5 text-[color:var(--tx3)]">
          {/* A send's reason is its own sentence; the prompt belongs to a note's automated review. */}
          {isMailSend ? boundaryReason : `${t('child.approvalGate.boundaryPrompt')} ${boundaryReason}`}
        </p>
      ) : null}
      {details && isContentPreview ? (
        <pre
          className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-2 text-[11px] leading-4 text-[color:var(--tx2)]"
          data-testid="approval-gate-content"
        >
          {details}
        </pre>
      ) : details ? (
        <div className="mt-2">
          <button
            className="text-[11px] font-semibold text-[color:var(--tx3)]"
            data-testid="approval-gate-details"
            onClick={() => setShowDetails((value) => !value)}
            type="button"
          >
            {showDetails ? t('child.approvalGate.hideDetails') : t('child.approvalGate.showDetails')}
          </button>
          {showDetails ? (
            <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-2 text-[11px] leading-4 text-[color:var(--tx2)]">
              {details}
            </pre>
          ) : null}
        </div>
      ) : null}
      {/* The doorway to the thing being decided. It used to sit on the
          approvals list; it belongs with the question, because "should this be
          published" is not answerable without being able to open it. */}
      {providerAuthorization?.startsWith('https://') && <a className="admin-button admin-button-secondary admin-button-compact"
        href={providerAuthorization} target="_blank" rel="noopener noreferrer">{recruits('advertising.openProvider')}</a>}
      {showAssets && uploadClient && <a className="admin-button admin-button-secondary admin-button-compact"
        href={'https://app.adgoes.live/assets?projectId=' + encodeURIComponent(uploadClient)}
        target="_blank" rel="noopener noreferrer">{recruits('advertising.openAssets')}</a>}
      {openSubject}
      {usesMailForm ? openConversation : null}
      {active && isMailSend && mailDraft.data ? (
        <MailboxSendApprovalPreview draft={mailDraft.data} />
      ) : null}
      {isTicketPublication && context?.['publicationUnconfirmed'] === true && !ticketDraft.isSuccess ? (
        <p className="mt-2 text-xs text-[color:var(--danger-text)]" role="status">
          {t('child.approvalGate.publicationUnknown')}
        </p>
      ) : null}
      {isTicketPublication && context?.['publicationPosted'] === true && !ticketDraft.isSuccess ? (
        <p className="mt-2 text-xs text-[color:var(--tx3)]">
          {t(context?.['publicationNotCopied'] === true
            ? 'child.approvalGate.publicationNotCopied' : 'child.approvalGate.publicationPosted')}
        </p>
      ) : null}
      {isTicketPublication && ticketDraft.isSuccess
        ? <TicketPublicationApprovalPreview draft={ticketDraft.data} onFileState={onFileState} /> : null}
      {active && isTicketPublication && ticketDraft.isLoading ? (
        <Skeleton className="mt-2" label={t('child.approvalGate.ticketDraftLoading')} variant="detail" />
      ) : null}
      {active && isTicketPublication && ticketDraft.isError ? (
        <p className="mt-2 text-xs text-[color:var(--danger-text)]">{t('child.approvalGate.ticketDraftUnavailable')}</p>
      ) : null}
      {active && isMailSend && mailDraft.isLoading ? (
        <Skeleton className="mt-2" label={t('child.approvalGate.loadingFullEmail')} variant="detail" />
      ) : null}
      {active && isMailSend && mailDraft.isError ? (
        <p className="mt-2 text-xs text-[color:var(--danger-text)]">
          {t('child.approvalGate.emailUnavailable')}
        </p>
      ) : null}
      {approval.isError ? (
        <p className="mt-2 text-xs text-[color:var(--tx3)]">{t('child.approvalGate.approvalUnavailable')}</p>
      ) : null}
      {active ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            className="admin-button admin-button-primary"
            data-testid="approval-gate-approve"
            disabled={resolve.isPending || !canApprove}
            onClick={() => submit('approved')}
            type="button"
          >
            {setup ? computers('setup.yes') : t(isMailSend ? 'child.approvalGate.send' : 'child.approvalGate.approve')}
          </button>
          <button
            className="admin-button admin-button-secondary"
            data-testid="approval-gate-cancel"
            disabled={resolve.isPending}
            onClick={() => submit('rejected')}
            type="button"
          >
            {setup ? computers('setup.no') : t('child.approvalGate.cancel')}
          </button>
        </div>
      ) : status === 'pending' || isTicketPublication ? (
        <p className="mt-2 text-xs font-semibold text-[color:var(--tx3)]">
          {statusLabel}
        </p>
      ) : null}
      {/* Stopping the asking belongs here, not on a separate settings trip:
          somebody who wants their assistant running their diary should not
          confirm every entry. It never applies to a schedule or an automation. */}
      {active && isGmailSend && mailDraft.data ? (
        <div className="mt-3 border-t border-[color:var(--warning-border)] pt-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[color:var(--tx3)]">
            <span>{t('child.approvalGate.stopEmailAsking')}</span>
            <select
              aria-label={t('child.approvalGate.durationAria')}
              className="admin-select rounded border border-[color:var(--sep)] bg-[color:var(--panel)] px-1.5 py-0.5 text-[11px] text-[color:var(--tx)]"
              disabled={!canApprove || grant.isPending || resolve.isPending}
              onChange={(event) =>
                setDuration(event.target.value as ApprovalDuration)
              }
              value={duration}
            >
              {DURATIONS.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {t(`child.approvalGate.${entry.key}`)}
                </option>
              ))}
            </select>
            <button
              className="admin-button admin-button-secondary"
              data-testid="approval-gate-always"
              disabled={!canApprove || grant.isPending || resolve.isPending}
              onClick={() => {
                grant.mutate(
                  { approvalId: gate.approvalId, duration, mode: 'always' },
                  {
                    onError: (error) =>
                      pushToast({
                        body: formErrorMessage(error, t('child.approvalGate.saveRuleError')),
                        title: t('child.approvalGate.saveRuleError'),
                      }),
                    onSuccess: () => {
                      resolve.mutate(
                        { id: gate.approvalId, resolution: 'approved' },
                        {
                          onSuccess: () =>
                            pushToast({
                              body: t('child.approvalGate.undoInConnected'),
                              title: t('child.approvalGate.alwaysApproved'),
                            }),
                        },
                      )
                    },
                  },
                )
              }}
              type="button"
            >
              {t('child.approvalGate.alwaysApprove')}
            </button>
          </div>
          <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx3)]">
            {t('child.approvalGate.gmailRuleDescription')}
          </p>
        </div>
      ) : null}
    </section>
  </>
}
