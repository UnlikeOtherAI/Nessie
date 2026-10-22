import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DeepCrmApprovalContextSchema, type ApprovalRequestRecord } from '@nessie/schemas'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  useDeepCrmReadiness,
  useResolveDeepCrmApproval,
} from '../../../facades/integrations/deep-crm-hooks'
import { formatRelativeTime } from '../../../i18n/formatters'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useActorNames } from '../../shared/ActorName'
import {
  deepCrmApprovalStanding,
  deepCrmResolveFailure,
  deepCrmResolvedCopy,
  deepCrmStandingReason,
  deepCrmWhoMayPress,
} from './deep-crm-approval-view'

type DeepCrmApprovalCardProps = {
  /** The request as the viewer reads it; null while it loads. */
  approval: ApprovalRequestRecord | null
  /** The card's own status in the message metadata; a request is live only while both say pending. */
  gateStatus: string
  /** The request could not be read. */
  isError: boolean
  onRetry: () => void
  isRetrying: boolean
}

/**
 * DeepCRM's `input_required` answer as the card in the conversation it came
 * from (docs/plans/2026-09-28-deepcrm-agent-tools/approvals.md → "The card").
 * DeepCRM's own words lead, then which agent asked for whom and in which team,
 * the tool and its arguments, and who may answer — in words, because a
 * disabled button with no sentence beside it is a dead end. The decision is
 * sent once, as the presser, with the note DeepCRM records beside it.
 */
export const DeepCrmApprovalCard = ({
  approval, gateStatus, isError, onRetry, isRetrying,
}: DeepCrmApprovalCardProps) => {
  const { t } = useTranslation('deepCrm')
  const { i18n, t: common } = useTranslation('common')
  const { me } = useAuthSession()
  const { readiness, retry: readStandingAgain } = useDeepCrmReadiness()
  const resolve = useResolveDeepCrmApproval()
  const resolveActor = useActorNames()
  const titleId = useId()
  const reasonId = useId()
  const noteId = useId()
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  const parsed = DeepCrmApprovalContextSchema.safeParse(approval?.context?.deepCrm)
  const context = parsed.success ? parsed.data : null
  const confirm = context?.kind === 'confirm'
  const title = t(confirm ? 'approval.titleConfirm' : 'approval.titleApproval')

  const shell = (children: ReactNode) => (
    <section
      aria-labelledby={titleId}
      className="mt-2 max-w-2xl rounded-lg border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)] p-3"
      data-testid="approval-gate"
      role="group"
    >
      <p className="text-[11px] font-semibold uppercase text-[color:var(--tx3)]" id={titleId}>{title}</p>
      {children}
    </section>
  )

  if (isError || !approval || !context) {
    return shell(
      <><p className="mt-1 text-xs text-[color:var(--tx3)]">
        {isError || (approval && !context) ? t('approval.unavailable') : t('approval.loading')}
      </p>{isError ? <button className="admin-button admin-button-secondary mt-2" disabled={isRetrying}
        onClick={onRetry} type="button">{common('retry')}</button> : null}</>,
    )
  }

  const active = gateStatus === 'pending' && approval.status === 'pending'
  const standing = deepCrmApprovalStanding(context, {
    crm: readiness?.viewer ?? null,
    teamId: me?.context.teamId ?? null,
    userId: me?.user.id ?? null,
  })
  const reason = deepCrmStandingReason(standing, context)
  const who = deepCrmWhoMayPress(context)
  const canPress = standing === 'may_press' && !resolve.isPending
  const resolver = approval.resolverId ? resolveActor('user', approval.resolverId) : null
  const resolved = active
    ? null
    : deepCrmResolvedCopy(
      approval,
      context,
      resolver?.named ? resolver.name : null,
      (iso) => formatRelativeTime(iso, i18n.language),
    )

  const decide = (resolution: 'approved' | 'rejected') => {
    setError(null)
    resolve.mutate(
      { id: approval.id, note: confirm ? '' : note, resolution },
      {
        onError: (failure) => {
          const refused = deepCrmResolveFailure(failure, context)
          // The standing the card read has moved on; read it again so the
          // buttons stop offering what the route just refused.
          if (refused) readStandingAgain()
          setError(refused ?? formErrorMessage(failure, t('approval.resolveFailed')))
        },
      },
    )
  }

  return shell(
    <div data-deep-crm-kind={context.kind} data-standing={active ? standing : 'resolved'}>
      <p className="mt-1 text-sm font-semibold text-[color:var(--tx)]">{context.message}</p>
      <p className="mt-1 text-xs text-[color:var(--tx2)]">
        {t('approval.askedBy', {
          agent: context.agentName,
          requester: context.requesterName ?? t('approval.someone'),
          team: context.teamName ?? t('team.thisTeam'),
        })}
      </p>
      <p className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-[color:var(--tx2)]">
        <code className="text-[11px] text-[color:var(--tx)]">{context.tool}</code>
        {context.argumentsSummary ? (
          <span className="min-w-0 break-all">{context.argumentsSummary}</span>
        ) : null}
      </p>
      {active ? (
        <>
          {/* Who may decide is always said; a viewer who cannot press also
              gets their own reason, which is what the buttons describe. */}
          {reason && reason !== who ? (
            <p className="mt-2 text-xs text-[color:var(--tx2)]">{who}</p>
          ) : null}
          <p
            className={`${reason && reason !== who ? 'mt-0.5' : 'mt-2'} text-xs text-[color:var(--tx2)]`}
            id={reasonId}
          >
            {reason ?? who}
          </p>
          {!confirm && standing === 'may_press' ? (
            <div className="mt-2 grid gap-1">
              <label className="text-xs text-[color:var(--tx2)]" htmlFor={noteId}>{t('approval.noteLabel')}</label>
              <input
                className="admin-input"
                disabled={resolve.isPending}
                id={noteId}
                maxLength={2000}
                onChange={(event) => setNote(event.target.value)}
                type="text"
                value={note}
              />
            </div>
          ) : null}
          <div className="mt-3 grid gap-2 sm:flex sm:justify-end">
            <button
              aria-describedby={reasonId}
              className="admin-button admin-button-secondary w-full sm:w-auto"
              data-testid="deep-crm-approval-reject"
              disabled={!canPress}
              onClick={() => decide('rejected')}
              type="button"
            >
              {t(confirm ? 'approval.decline' : 'approval.reject')}
            </button>
            <button
              aria-describedby={reasonId}
              className="admin-button admin-button-primary w-full sm:w-auto"
              data-testid="deep-crm-approval-approve"
              disabled={!canPress}
              onClick={() => decide('approved')}
              type="button"
            >
              {resolve.isPending
                ? t('approval.sending')
                : t(confirm ? 'approval.confirm' : 'approval.approve')}
            </button>
          </div>
          {error ? (
            <p className="mt-2 text-xs text-[color:var(--danger-text)]" role="alert">{error}</p>
          ) : null}
        </>
      ) : resolved ? (
        <>
          <p className="mt-2 text-xs font-semibold text-[color:var(--tx2)]" data-testid="deep-crm-approval-resolved">
            {resolved.line}
          </p>
          {resolved.note ? (
            <p className="mt-0.5 text-xs text-[color:var(--tx2)]">{resolved.note}</p>
          ) : null}
        </>
      ) : null}
    </div>,
  )
}
