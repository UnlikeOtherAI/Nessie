import type {
  PreparedStandingPolicyResponse,
  PresentedAgentCardBlock,
  TriggerMachineAccessView,
} from '@nessie/schemas'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useEndStandingPolicy, useTriggerMachineAccess } from '../../../facades/standing-policies/hooks'
import type { AgentTriggerDeliveryRecord } from '../../../lib/api-client'
import { AgentCardBlocks } from '../channels/AgentCardBlocks'
import { ChatCardShell } from '../channels/ChatCardShell'
import { ExecutorAccessChangeDialog } from '../executors/ExecutorReviewDialogs'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { ticketDeliveryLine } from '../ticket-work/ticket-work-presentation'
import { MachineAccessSetupDialog } from './MachineAccessSetupDialog'
import {
  MACHINE_ACCESS_STATE_TONE,
  machineAccessLimitsLine,
  machineAccessStateLine,
  machineAccessTicketLine,
} from './machine-access-presentation'
import { triggerText } from '../../../lib/trigger-text'
import { formatTimestamp } from './trigger-presentation'

/**
 * A ticket trigger's Machine access section on its page
 * (docs/plans/2026-09-23-ticket-driven-agents/setup-and-ui.md → "Screens";
 * docs/standards/ticket-work-machine-access.md → "What the screens show").
 *
 * Its state in one sentence; for the trigger's author, "Set up machine
 * access…", which prepares the one card and shows it here to review and
 * confirm with their password; End, for the author or an administrator of one
 * of its machines; every live ticket and its place; and the last wakes, in
 * the words the deliveries say them. Anyone else reads the state and is told
 * who can set it up. A machine is named only to those who may know it.
 */

const LAST_WAKES = 5

const noop = () => {}

/**
 * Where the author answers the card still out, as the server knows it — so a
 * reload says the same as the page that prepared it: in the conversation the
 * card was posted to, or nowhere lasting, because it was prepared on this page
 * and the page was left before it was confirmed. `showPrepare` offers the
 * prepare here when the section's own "Change machine access…" is not shown.
 */
const CardLocationLine = ({
  location,
  onPrepare,
  showPrepare,
}: {
  location: TriggerMachineAccessView['cardLocation']
  onPrepare: () => void
  showPrepare: boolean
}) => location?.where === 'conversation' ? (
  <p className="text-xs text-[color:var(--tx3)]" data-testid="machine-access-card-location">
    {triggerText('machineAccess.cardInConversation')}{' '}
    <Link
      className="font-semibold text-[color:var(--lnk)] hover:underline"
      to={`/channels/${encodeURIComponent(location.channelId)}/threads/${encodeURIComponent(location.threadId)}`}
    >
      {triggerText('machineAccess.openConversation')}
    </Link>
  </p>
) : (
  <div className="grid justify-items-start gap-2" data-testid="machine-access-card-location">
    <p className="text-xs text-[color:var(--tx3)]">
      {triggerText('machineAccess.cardNotConfirmed')}
    </p>
    {showPrepare ? (
      <button className="admin-button admin-button-secondary" onClick={onPrepare} type="button">
        {triggerText('machineAccess.prepareAgain')}
      </button>
    ) : null}
  </div>
)

export const MachineAccessSection = ({
  deliveries,
  triggerId,
}: {
  deliveries: readonly AgentTriggerDeliveryRecord[]
  triggerId: string
}) => {
  const { t } = useTranslation('triggers')
  const query = useTriggerMachineAccess(triggerId)
  const end = useEndStandingPolicy()
  const [setupOpen, setSetupOpen] = useState(false)
  const [prepared, setPrepared] = useState<PreparedStandingPolicyResponse | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [endError, setEndError] = useState<string | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const { hash } = useLocation()
  const loaded = Boolean(query.data)
  // The bell item that asks its author to set it up opens it here.
  useEffect(() => {
    if (hash === '#machine-access' && loaded) sectionRef.current?.scrollIntoView({ block: 'start' })
  }, [hash, loaded])
  const wakes = deliveries
    .map((delivery) => ({ at: delivery.createdAt, id: delivery.id, line: ticketDeliveryLine(delivery.payload) }))
    .filter((wake): wake is { at: string; id: string; line: string } => wake.line !== null)
    .slice(0, LAST_WAKES)

  return (
    <section data-testid="machine-access-section" id="machine-access" ref={sectionRef}>
      <SectionLabel>{t('machineAccess.heading')}</SectionLabel>
      <QueryState className="mt-3" errorLabel={t('machineAccess.loadFailed')} loadingLabel={t('machineAccess.loading')} query={query}>
        {() => {
          const view = query.data!
          const owner = view.author?.name ?? t('machineAccess.ownerFallback')
          const policy = view.policy
          const limits = policy ? machineAccessLimitsLine(policy.limits) : null
          const canSetUp = view.viewerIsAuthor && view.state !== 'awaiting_confirmation'
          return (
            <div className="mt-3 grid gap-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Pill radius="chip" size="sm" tone={MACHINE_ACCESS_STATE_TONE[view.state]} uppercase={false}>
                  {t(`machineAccess.state.${view.state}`)}
                </Pill>
                <span className="text-xs text-[color:var(--tx3)]">{t('machineAccess.setUpBy', { owner })}</span>
              </div>
              <p className="text-sm text-[color:var(--tx2)]" data-testid="machine-access-state">{machineAccessStateLine(view)}</p>
              {limits && view.state !== 'ended' ? (
                <p className="text-xs text-[color:var(--tx3)]">
                  {t('machineAccess.limits', { limits })}{policy?.allowAnyCommand ? ` ${t('machineAccess.anyCommandEnabled')}` : ''}
                </p>
              ) : null}
              {view.state === 'live' || view.state === 'suspended' ? (
                <p className="text-xs text-[color:var(--tx3)]">
                  {t('machineAccess.claudeOnly')}
                </p>
              ) : null}
              {view.pendingCard ? (
                <p className="text-xs text-[color:var(--tx3)]">{t('machineAccess.newCardWaiting', { owner })}</p>
              ) : null}
              {!view.viewerIsAuthor && view.state !== 'live' ? (
                <p className="text-xs text-[color:var(--tx3)]" data-testid="machine-access-author-only">
                  {t('machineAccess.authorOnly', { owner })}
                </p>
              ) : null}

              {prepared ? (
                <ChatCardShell testId="machine-access-card">
                  <p className="text-sm font-semibold text-[color:var(--tx)]">{prepared.card.title}</p>
                  <AgentCardBlocks
                    blocks={prepared.card.blocks as PresentedAgentCardBlock[]}
                    disabled
                    onSecretChange={noop}
                    onValueChange={noop}
                    providedSecretKeys={[]}
                    secrets={{}}
                    settled={false}
                    values={{}}
                  />
                  <div className="mt-2">
                    <button className="admin-button admin-button-primary" onClick={() => setReviewOpen(true)} type="button">
                      {t('machineAccess.reviewConfirm')}
                    </button>
                  </div>
                </ChatCardShell>
              ) : null}

              {canSetUp || policy?.viewerCanEnd ? (
                <div className="flex flex-wrap gap-2">
                  {canSetUp ? (
                    <button className="admin-button admin-button-secondary" onClick={() => setSetupOpen(true)} type="button">
                      {t(view.state === 'live' || view.state === 'suspended'
                        ? 'machineAccess.changeAccess' : 'machineAccess.setupAccess')}
                    </button>
                  ) : null}
                  {policy?.viewerCanEnd ? (
                    <button className="admin-button admin-button-danger" onClick={() => setConfirmEnd(true)} type="button">
                      {t('machineAccess.end')}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {view.viewerIsAuthor && !prepared && (view.state === 'awaiting_confirmation' || view.pendingCard) ? (
                <CardLocationLine
                  location={view.cardLocation}
                  onPrepare={() => setSetupOpen(true)}
                  showPrepare={!canSetUp}
                />
              ) : null}
              <FormError>{endError}</FormError>

              {view.tickets.length > 0 ? (
                <div className="grid gap-1" data-testid="machine-access-tickets">
                  <div className="text-xs font-medium text-[color:var(--tx2)]">{t('machineAccess.tickets')}</div>
                  {view.tickets.map((ticket) => (
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm" key={ticket.workId}>
                      <Link
                        className="min-w-0 truncate font-medium text-[color:var(--lnk)] hover:underline"
                        to={`/projects/${ticket.projectId}/board?task=${encodeURIComponent(ticket.taskId)}`}
                      >
                        {ticket.title}
                      </Link>
                      <span className="text-xs text-[color:var(--tx3)]">{machineAccessTicketLine(ticket)}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {wakes.length > 0 ? (
                <div className="grid gap-1" data-testid="machine-access-wakes">
                  <div className="text-xs font-medium text-[color:var(--tx2)]">{t('machineAccess.lastWakes')}</div>
                  {wakes.map((wake) => (
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs" key={wake.id}>
                      <span className="text-[color:var(--tx2)]">{wake.line}</span>
                      <span className="tabular-nums text-[color:var(--tx3)]">{formatTimestamp(wake.at)}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              <ConfirmDialog
                body={t('machineAccess.endWarning', { owner })}
                confirmLabel={t('machineAccess.endAccess')}
                destructive
                onCancel={() => setConfirmEnd(false)}
                onConfirm={() => {
                  if (!policy) return
                  setEndError(null)
                  end.mutate({ policyId: policy.id }, {
                    onError: (error) => setEndError(formErrorMessage(error, t('machineAccess.endFailed'))),
                    onSettled: () => setConfirmEnd(false),
                  })
                }}
                open={confirmEnd}
                pending={end.isPending}
                title={t('machineAccess.endTitle')}
              />
            </div>
          )
        }}
      </QueryState>
      {setupOpen ? (
        <MachineAccessSetupDialog
          onClose={() => setSetupOpen(false)}
          onPrepared={(next) => {
            setPrepared(next)
            setSetupOpen(false)
          }}
          open
          triggerId={triggerId}
        />
      ) : null}
      {prepared ? (
        <ExecutorAccessChangeDialog
          accessChangeId={prepared.accessChangeId}
          confirmationToken={prepared.confirmationToken}
          onClose={() => setReviewOpen(false)}
          onConfirmed={() => {
            setPrepared(null)
            void query.refetch()
          }}
          open={reviewOpen}
        />
      ) : null}
    </section>
  )
}
