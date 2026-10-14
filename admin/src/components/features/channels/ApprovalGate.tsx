import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useNavigate } from 'react-router-dom'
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
import { TabBar } from '../../primitives/TabBar'
import { Dialog } from '../../shared/Dialog'
import { DeepCrmApprovalCard } from '../deep-crm/DeepCrmApprovalCard'
import { MailApprovalForm } from './MailApprovalForm'
import { MailboxSendApprovalPreview } from './MailboxSendApprovalPreview'
import { TicketPublicationApprovalPreview } from './TicketPublicationApprovalPreview'
import type { ApprovalGateMetadata } from '@nessie/schemas'
import { ActorName, useActorNames } from '../../shared/ActorName'

type Resolution = 'approved' | 'rejected'

const resolutionKeys: Record<Resolution, { action: string; title: string }> = {
  approved: { action: 'approveAction', title: 'approveTitle' },
  rejected: { action: 'rejectAction', title: 'rejectTitle' },
}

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
 */
export const ApprovalGate = ({
  metadata, messageContent = null,
}: {
  metadata: Record<string, unknown> | undefined
  messageContent?: ReactNode
}) => {
  const { t } = useTranslation('channels')
  const { t: comms } = useTranslation('comms')
  const gate = readApprovalGate(metadata)
  const { approval, clients } = useApprovalPresentation(gate)
  const active = gate?.status === 'pending' && approval.data?.status === 'pending'
  const mailSendTool = gate?.toolName === 'email_send' || gate?.toolName === 'mailbox_send'
    || gate?.toolName === 'gmail_draft_send' || (gate?.toolName === 'clients_reply' && clients.kind === 'email')
    ? gate.toolName : undefined
  const isMailSend = Boolean(mailSendTool)
  const isGmailSend = mailSendTool === 'gmail_draft_send'
  const mailDraft = useMailSendApprovalDraft(
    mailSendTool, isMailSend ? gate?.approvalId : undefined, Boolean(active),
  )
  const isTicketPublication = gate?.toolName === 'ticket_comment_add'
    && approval.data?.context?.['publicationPreview'] === true
  const ticketDraft = useTicketPublicationDraft(isTicketPublication ? gate?.approvalId : undefined,
    Boolean(isTicketPublication && ['pending', 'approved'].includes(approval.data?.status ?? '')))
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
  // Deliberately NOT a `useTabParam` host (docs/navigation/overview.md §1, "Tab
  // hosts"): this strip is a field of the card's form, not a section of a
  // screen. A feed renders one gate per pending approval, so a single URL param
  // could not hold the answers apart; and the answer is submitted and thrown
  // away, so putting it in the URL would outlive the approval it decided.
  const [resolution, setResolution] = useState<Resolution>('approved')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [duration, setDuration] = useState<ApprovalDuration>('30d')
  const [showDetails, setShowDetails] = useState(false)
  const navigate = useNavigate()
  const resolveActor = useActorNames({ people: false })

  if (!gate) return messageContent
  // DeepCRM decides who may answer its own requests, and records a note with
  // the decision: its rows, viewer states and buttons are its own card's. The
  // request row's action decides as well as the card's, because a worker of
  // the previous build stamped the origin card `tool.invoke`.
  if (
    gate.action === APPROVAL_ACTIONS.deepCrmToolContinue
    || approval.data?.action === APPROVAL_ACTIONS.deepCrmToolContinue
  ) {
    return <>{messageContent}
      <DeepCrmApprovalCard
        approval={approval.data ?? null}
        gateStatus={gate.status}
        isError={approval.isError}
      />
    </>
  }

  const copy = resolutionKeys[resolution]
  const context = approval.data?.context ?? null
  // Server-authored: a plain-language description beats the tool id, and the
  // audience line is what the person is really being asked about.
  const headline = readString(context, 'headline')
  const audience = readString(context, 'audience')
  const details = isMailSend || isTicketPublication ? null : readString(context, 'inputSummary')
  const boundaryReason = readString(context, 'boundaryReason')
  const reason = approval.data?.reason
  const canApprove = clients.kind !== 'unknown' && (!isMailSend || Boolean(mailDraft.data))
    && (!isTicketPublication || (ticketDraft.isSuccess && ticketDraft.data.state === 'pending'
      && ticketDraft.data.files.every((file) => readyFiles.approvalId === gate?.approvalId
        && readyFiles.ids.includes(file.id))))
  // Which agent is asking. The same resolution the audit trail uses, for the
  // same reason: an id answers nothing about whether to say yes.
  const asker = approval.data?.agentId
    ? resolveActor('agent', approval.data.agentId)
    : null
  const pageId = readString(context, 'pageId')
  const spaceId = readString(context, 'spaceId')
  const openable = gate.action === 'knowledge.page.publish' && pageId && spaceId
    ? { href: `/knowledge-base?spaceId=${spaceId}&pageId=${pageId}`, label: t('child.approvalGate.openPage') }
    : gate.action === 'agent.todo_template.publish' && approval.data?.agentId
      ? { href: `/admin/agents/${approval.data.agentId}?tab=activity`, label: 'Open to-dos' }
      : null

  const submit = () => {
    resolve.mutate(
      { id: gate.approvalId, resolution },
      {
        onError: (error) => {
          pushToast({ body: formErrorMessage(error, t('child.approvalGate.resolveError')), title: t('child.approvalGate.resolveError') })
        },
        onSuccess: () => {
          setConfirmOpen(false)
          pushToast({
            body: resolution === 'approved' ? t('child.approvalGate.agentContinue') : t('child.approvalGate.actionRejected'),
            title: resolution === 'approved' ? t('child.approvalGate.actionApproved') : t('child.approvalGate.actionRejectedTitle'),
          })
        },
      },
    )
  }

  if (mailSendTool === 'clients_reply' || mailSendTool === 'email_send') {
    if (!active) return null
    return <><MailApprovalForm draft={mailDraft.data} loading={mailDraft.isLoading} failed={mailDraft.isError}
      pending={resolve.isPending} error={resolve.isError ? t('child.approvalGate.resolveError') : null}
      onSend={() => resolve.mutate({ id: gate.approvalId, resolution: 'approved' })}
      onCancel={() => resolve.mutate({ id: gate.approvalId, resolution: 'rejected' })} />
      {clients.conversationPath ? <button className="admin-button admin-button-secondary mt-2" type="button"
        onClick={() => navigate(clients.conversationPath!)}>{comms('sender.openConversation')}</button> : null}</>
  }

  return <>
    {clients.kind === 'unknown' ? null : messageContent}
    <section
      className="mt-2 max-w-2xl rounded-lg border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)] p-3"
      data-testid="approval-gate"
    >
      <p className="text-[11px] font-semibold uppercase text-[color:var(--tx3)]">
        {t(isTicketPublication && approval.data?.status === 'approved'
          ? 'child.approvalGate.actionApproved' : 'child.approvalGate.needsApproval')}
        {asker ? <span className="ml-1 normal-case font-normal">· <ActorName actor={asker} /></span> : null}
      </p>
      <p className="mt-1 text-sm font-semibold text-[color:var(--tx)]">
        {clients.kind === 'unknown' ? t('child.approvalGate.approvalUnavailable')
          : headline ?? reason ?? fallbackHeadline(gate, t)}
      </p>
      {audience ? (
        <p className="mt-1 text-sm font-semibold leading-5 text-[color:var(--tx2)]">
          {audience}
        </p>
      ) : null}
      {boundaryReason ? (
        <p className="mt-1 text-xs leading-5 text-[color:var(--tx3)]">
          {t('child.approvalGate.boundaryPrompt')} {boundaryReason}
        </p>
      ) : null}
      {details ? (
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
      {openable ? (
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
      ) : null}
      {active && clients.kind === 'unknown' ? <p role="status" className="mt-2 text-sm">
        {t('child.approvalGate.approvalUnavailable')}
      </p> : null}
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
        <p className="mt-2 text-xs text-[color:var(--tx3)]">{t('child.approvalGate.ticketDraftLoading')}</p>
      ) : null}
      {active && isTicketPublication && ticketDraft.isError ? (
        <p className="mt-2 text-xs text-[color:var(--danger-text)]">{t('child.approvalGate.ticketDraftUnavailable')}</p>
      ) : null}
      {active && isMailSend && mailDraft.isLoading ? (
        <p className="mt-2 text-xs text-[color:var(--tx3)]">{t('child.approvalGate.loadingFullEmail')}</p>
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
          <TabBar<Resolution>
            ariaLabel={t('child.approvalGate.decision')}
            items={[
              { label: t('child.approvalGate.approve'), value: 'approved' },
              { label: t('child.approvalGate.reject'), value: 'rejected' },
            ]}
            onChange={setResolution}
            role="radiogroup"
            size="sm"
            value={resolution}
          />
          <button
            className={[
              'inline-flex h-8 items-center justify-center rounded-md px-3 text-xs font-semibold',
              resolution === 'approved'
                ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                : 'border border-[var(--danger-border)] bg-[var(--panel)] text-[var(--danger-text)]',
            ].join(' ')}
            data-testid="approval-gate-open-confirm"
            disabled={resolve.isPending || (resolution === 'approved' && !canApprove)}
            onClick={() => setConfirmOpen(true)}
            type="button"
          >
            {t(`child.approvalGate.${copy.action}`)}
          </button>
        </div>
      ) : (
        <p className="mt-2 text-xs font-semibold text-[color:var(--tx3)]">
          {t(`child.approvalGate.status${(approval.data?.status ?? gate.status).replace(/^./, (char) => char.toUpperCase())}`)}
        </p>
      )}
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
      <Dialog
        description={reason ?? t('child.approvalGate.agentWaiting', { tool: gate.toolName })}
        dismissDisabled={resolve.isPending}
        onClose={() => setConfirmOpen(false)}
        open={confirmOpen}
        title={t(`child.approvalGate.${copy.title}`)}
      >
        <div className="text-sm text-[color:var(--tx2)]">
          {resolution === 'approved'
            ? t('child.approvalGate.approveResume')
            : t('child.approvalGate.rejectEnd')}
        </div>
        <div className="flex justify-end gap-2 pt-5">
          <button
            className="admin-button admin-button-secondary"
            disabled={resolve.isPending}
            onClick={() => setConfirmOpen(false)}
            type="button"
          >
            {t('child.approvalGate.cancel')}
          </button>
          <button
            className={['admin-button', resolution === 'approved' ? 'admin-button-primary' : 'admin-button-danger'].join(' ')}
            disabled={resolve.isPending || (resolution === 'approved' && !canApprove)}
            onClick={submit}
            type="button"
          >
            {resolve.isPending ? t('child.approvalGate.resolving') : t(`child.approvalGate.${copy.action}`)}
          </button>
        </div>
      </Dialog>
    </section>
  </>
}
