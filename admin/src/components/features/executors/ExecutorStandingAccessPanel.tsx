import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { ExecutorStandingPolicyRow } from '@nessie/schemas'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useEndStandingPolicy, useExecutorStandingPolicies } from '../../../facades/standing-policies/hooks'
import { Pill } from '../../primitives/Pill'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { DataTable } from '../../shared/DataTable'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import {
  STANDING_ACCESS_STATE,
  standingAccessEndCopy,
  standingAccessHolderLine,
  standingAccessStateLine,
  standingAccessTicketsLine,
} from './executor-standing-access-presentation'

type Row = ExecutorStandingPolicyRow

const Trigger = ({ row }: { row: Row }) => {
  const { t } = useTranslation('executors')
  return row.trigger
    ? <Link className="underline-offset-2 hover:underline" to={triggerUrl(row.trigger.id)}>{row.trigger.name}</Link>
    : <span className="text-[color:var(--tx3)]">{t('standing.trigger.deleted')}</span>
}

const State = ({ row }: { row: Row }) => {
  const { t } = useTranslation('executors')
  const state = STANDING_ACCESS_STATE[row.status]
  const line = standingAccessStateLine(row, t)
  return (
    <div className="grid justify-items-start gap-1">
      <Pill size="sm" tone={state.tone} uppercase={false}>{t(state.key)}</Pill>
      {line ? <span className="text-xs text-[color:var(--tx3)]">{line}</span> : null}
    </div>
  )
}

/** Which ticket holds this machine under the policy, when one does; otherwise how many work here. */
const Tickets = ({ row }: { row: Row }) => {
  const { t } = useTranslation('executors')
  const holder = row.holdingTicket
  if (!holder) {
    return (
      <span className={row.activeTickets === 0 ? 'text-[color:var(--tx3)]' : undefined}>
        {standingAccessTicketsLine(row.activeTickets, t)}
      </span>
    )
  }
  return (
    <span className="grid gap-0.5" data-testid="standing-access-holder">
      {holder.title ? (
        <Link
          className="font-medium text-[color:var(--lnk)] underline-offset-2 hover:underline"
          to={`/projects/${holder.projectId}/board?task=${encodeURIComponent(holder.taskId)}`}
        >
          {holder.title}
        </Link>
      ) : <span>{t('standing.unreadableHolder')}</span>}
      <span className="text-xs text-[color:var(--tx3)]">{standingAccessHolderLine(holder, t)}</span>
    </span>
  )
}

/**
 * The ticket triggers whose work runs on this machine as the person who set
 * them up, for the people who administer it
 * (docs/standards/ticket-work-machine-access.md → "What the screens show").
 * Each one was confirmed once, by its author, and holds until it is ended —
 * by that author, by an administrator here, or by a fence. End here is the
 * same End the trigger's own Machine access section has: it cancels the
 * trigger's live tickets and closes their coding sessions on its machines.
 *
 * Only a private machine can carry standing access, so the page mounts this
 * for private machines alone.
 */
export const useStandingAccess = (executorId: string) => {
  const { t } = useTranslation('executors')
  const { t: commonT } = useTranslation('common')
  const query = useExecutorStandingPolicies(executorId)
  const end = useEndStandingPolicy()
  // The row stays after the dialog closes so its words do not change while it fades out.
  const [ending, setEnding] = useState<Row | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [endError, setEndError] = useState<string | null>(null)
  const policies = query.data?.policies ?? []
  const askToEnd = (row: Row) => {
    setEnding(row)
    setConfirming(true)
  }
  const confirmEnd = () => {
    if (!ending) return
    setEndError(null)
    end.mutate({ policyId: ending.id, executorId }, {
      onError: (error) => setEndError(formErrorMessage(error, t('standing.end.failed'))),
      onSettled: () => setConfirming(false),
    })
  }
  const copy = ending ? standingAccessEndCopy(ending, t) : null
  return { t, commonT, query, end, ending, confirming, setConfirming, endError, policies, askToEnd, confirmEnd, copy }
}

export const ExecutorStandingAccessPanel = ({ executorId }: { executorId: string }) => {
  const { t, commonT, query, end, confirming, setConfirming, endError, policies, askToEnd, confirmEnd, copy } =
    useStandingAccess(executorId)
  const endButton = (row: Row) => row.viewerCanEnd && row.status !== 'ended' ? (
    <button
      aria-label={t('standing.end.aria', { trigger: row.trigger?.name ?? t('standing.trigger.deleted') })}
      className="admin-button admin-button-secondary"
      disabled={end.isPending}
      onClick={() => askToEnd(row)}
      type="button"
    >
      {t('standing.end.action')}
    </button>
  ) : null
  return (
    <section aria-labelledby="executor-standing-access-heading" className="grid gap-3">
      <div className="grid gap-1">
        <h2 className="text-sm font-semibold text-[color:var(--tx)]" id="executor-standing-access-heading">
          {t('standing.title')}
        </h2>
        <p className="text-sm text-[color:var(--tx3)]">
          {t('standing.description')}
        </p>
      </div>
      <QueryState
        className="py-4"
        errorLabel={t('standing.loadError')}
        loadingLabel={t('standing.loading')}
        query={query}
      >
        {() => (
          <div className="grid gap-3">
            <FormError>{endError}</FormError>
            <DataTable
              columns={[
                { key: 'trigger', header: t('standing.trigger.header'), render: (row) => <div className="grid gap-1">
                  <Trigger row={row} />
                  <span className="text-xs text-[color:var(--tx3)]">{t('standing.setUpBy', { author: row.authorName ?? commonT('unknownUser') })}</span>
                  {/* A phone keeps every fact, and End, in this one column. */}
                  <div className="grid justify-items-start gap-1 whitespace-normal text-xs text-[color:var(--tx3)] sm:hidden">
                    <span>{row.agentName ?? t('standing.agentMissing')}</span>
                    <State row={row} />
                    <Tickets row={row} />
                    {endButton(row)}
                  </div>
                </div> },
                { key: 'agent', header: t('standing.agent'), secondary: true, render: (row) => <span>{row.agentName ?? t('standing.agentMissing')}</span> },
                { key: 'state', header: t('standing.state.header'), secondary: true, render: (row) => <State row={row} /> },
                { key: 'tickets', header: t('standing.ticketsHeader'), secondary: true, render: (row) => <Tickets row={row} /> },
                { key: 'end', header: '', secondary: true, width: '1px', render: endButton },
              ]}
              empty={
                <p className="py-6 text-center text-sm text-[color:var(--tx3)]">{t('standing.empty')}</p>
              }
              expandable={false}
              layout="fixed"
              label={t('standing.title')}
              rowKey={(row) => row.id}
              rows={policies}
            />
          </div>
        )}
      </QueryState>
      <ConfirmDialog
        body={copy?.body}
        confirmLabel={copy?.confirmLabel ?? t('standing.end.confirm')}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={confirmEnd}
        open={confirming}
        pending={end.isPending}
        title={copy?.title ?? t('standing.end.confirmTitle')}
      />
    </section>
  )
}
