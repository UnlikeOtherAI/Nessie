import { AGENT_STORE_LIMITS, type AgentListingDetail, type AgentListingManage } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useRemoveAgentListing, useWithdrawAgentListing } from '../../../facades/agent-store/publish-hooks'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { agentStoreErrorMessage } from './agent-store-errors'
import { agentPublishHref } from './agent-store-view'

type ListingManageTabProps = {
  listing: AgentListingDetail
  manage: AgentListingManage
}

export function useListingManagement(listing: AgentListingDetail, manage: AgentListingManage) {
  const { t } = useTranslation('agentStore')
  const open = manage.openVersion

  const state = (() => {
    if (listing.status === 'withdrawn') return t('listing.manageWithdrawn')
    if (listing.status === 'removed') return t('listing.manageRemoved')
    if (listing.status === 'draft') return t('listing.manageDraft')
    if (listing.audience === 'global') return t('listing.manageListedGlobal')
    return listing.audience === 'organization'
      ? t('listing.manageListedOrganization')
      : t('listing.manageListedTeam')
  })()
  const openLine = (() => {
    if (!open) return null
    const number = open.number
    if (open.status === 'preparing') return t('listing.manageOpenPreparing', { number })
    if (open.status === 'failed') return t('listing.manageOpenFailed', { number })
    if (open.status === 'in_review') return t('listing.manageOpenInReview', { number })
    if (open.status === 'changes_requested') return t('listing.manageOpenChanges', { number })
    return t('listing.manageOpenDraft', { number })
  })()
  const decisionLabel = manage.lastDecision
    ? {
      changes_requested: t('listing.decisionChanges'),
      rejected: t('listing.decisionRejected'),
      removed: t('listing.decisionRemoved'),
    }[manage.lastDecision.decision]
    : null
  const publishHref = manage.sourceAgentId ? agentPublishHref(manage.sourceAgentId) : null

  return { open, state, openLine, decisionLabel, publishHref }
}

const SECTION = 'border-t border-[color:var(--sep)] pt-5 first:border-t-0 first:pt-0'

/**
 * A listing for the people who manage it: where it stands, what is open, what
 * a reviewer said, how many teams added it — a number, never which — and the
 * two ways it leaves the store.
 */
export const ListingManageTab = ({ listing, manage }: ListingManageTabProps) => {
  const { t } = useTranslation('agentStore')
  const withdraw = useWithdrawAgentListing(listing.slug)
  const remove = useRemoveAgentListing(listing.slug)
  const [withdrawOpen, setWithdrawOpen] = useState(false)
  const [withdrawError, setWithdrawError] = useState<string | null>(null)
  const [removeOpen, setRemoveOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | undefined>()
  const [removeError, setRemoveError] = useState<string | null>(null)
  const { open, state, openLine, decisionLabel, publishHref } = useListingManagement(listing, manage)

  return (
    <div className="grid max-w-2xl gap-5" data-testid="listing-manage">
      <section className={SECTION}>
        <p className="text-sm text-[color:var(--tx)]" data-testid="listing-manage-state">{state}</p>
        {openLine ? (
          <p className="mt-1 text-sm text-[color:var(--tx2)]" data-testid="listing-manage-open">{openLine}</p>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {publishHref && open ? (
            <Link className="admin-button admin-button-primary" data-testid="listing-manage-continue" to={publishHref}>
              {open.status === 'in_review' ? t('listing.openSubmission') : t('listing.continueDraft')}
            </Link>
          ) : publishHref && manage.canPublishVersion ? (
            <Link className="admin-button admin-button-primary" data-testid="listing-manage-publish" to={publishHref}>
              {t('listing.publishVersion')}
            </Link>
          ) : (
            <button
              className="admin-button admin-button-primary"
              data-testid="listing-manage-publish"
              disabled
              type="button"
            >
              {t('listing.publishVersion')}
            </button>
          )}
          {!manage.sourceAgentId ? (
            <span className="text-xs text-[color:var(--tx3)]" data-testid="listing-manage-source-gone">
              {t('listing.sourceGone')}
            </span>
          ) : null}
        </div>
      </section>

      {manage.lastDecision && decisionLabel ? (
        <section className={SECTION} data-testid="listing-manage-decision">
          <p className="text-sm text-[color:var(--tx2)]">{decisionLabel}</p>
          <blockquote
            className={[
              'mt-2 whitespace-pre-line border-l-2 border-[color:var(--sep)] pl-3',
              'text-sm text-[color:var(--tx)]',
            ].join(' ')}
          >
            {manage.lastDecision.note}
          </blockquote>
        </section>
      ) : null}

      {manage.installCount > 0 ? (
        <section className={SECTION}>
          <p className="text-sm text-[color:var(--tx2)]" data-testid="listing-manage-installs">
            {t('listing.installCount', { count: manage.installCount })}
          </p>
        </section>
      ) : null}

      {manage.canWithdraw || manage.canRemove ? (
        <section className={`${SECTION} flex flex-wrap gap-3`}>
          {manage.canWithdraw ? (
            <button
              className="admin-button admin-button-danger"
              data-testid="listing-manage-withdraw"
              onClick={() => {
                setWithdrawError(null)
                setWithdrawOpen(true)
              }}
              type="button"
            >
              {t('listing.withdraw')}
            </button>
          ) : null}
          {manage.canRemove ? (
            <button
              className="admin-button admin-button-danger"
              data-testid="listing-manage-remove"
              onClick={() => {
                setRemoveError(null)
                setReason('')
                setRemoveOpen(true)
              }}
              type="button"
            >
              {t('listing.remove')}
            </button>
          ) : null}
        </section>
      ) : null}

      <ConfirmDialog
        body={(
          <>
            <p>{t('listing.withdrawBody', { name: listing.name })}</p>
            {withdrawError ? (
              <p className="mt-3 text-sm text-[color:var(--danger-text)]" role="alert">{withdrawError}</p>
            ) : null}
          </>
        )}
        confirmLabel={withdraw.isPending ? t('listing.withdrawing') : t('listing.withdraw')}
        destructive
        onCancel={() => {
          if (!withdraw.isPending) setWithdrawOpen(false)
        }}
        onConfirm={() => {
          withdraw.mutate(undefined, {
            onError: (cause) => setWithdrawError(agentStoreErrorMessage(cause, t, t('listing.withdrawError'))),
            onSuccess: () => setWithdrawOpen(false),
          })
        }}
        open={withdrawOpen}
        pending={withdraw.isPending}
        title={t('listing.withdrawTitle', { name: listing.name })}
      />

      <Dialog
        description={t('listing.removeBody')}
        dismissDisabled={remove.isPending}
        onClose={() => setRemoveOpen(false)}
        open={removeOpen}
        title={t('listing.removeTitle', { name: listing.name })}
      >
        <form
          className="grid gap-4"
          data-testid="listing-remove-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (!reason.trim()) {
              setReasonError(t('publish.required'))
              return
            }
            setReasonError(undefined)
            setRemoveError(null)
            remove.mutate(reason.trim(), {
              onError: (cause) => setRemoveError(agentStoreErrorMessage(cause, t, t('listing.removeError'))),
              onSuccess: () => setRemoveOpen(false),
            })
          }}
          noValidate
        >
          <FormField error={reasonError} label={t('listing.removeReason')} required>
            <Textarea
              maxLength={AGENT_STORE_LIMITS.noteChars}
              onChange={(event) => { setReason(event.target.value); setReasonError(undefined) }}
              rows={4}
              value={reason}
            />
          </FormField>
          <FormError>{removeError}</FormError>
          <FormActions>
            <button
              className="admin-button admin-button-secondary"
              disabled={remove.isPending}
              onClick={() => setRemoveOpen(false)}
              type="button"
            >
              {t('install.cancel')}
            </button>
            <button
              className="admin-button admin-button-danger"
              data-testid="listing-remove-submit"
              disabled={remove.isPending}
              type="submit"
            >
              {remove.isPending ? t('listing.removing') : t('listing.remove')}
            </button>
          </FormActions>
        </form>
      </Dialog>
    </div>
  )
}
