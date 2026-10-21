import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import type { AgentStoreAudience, AgentStoreListingFields, AgentStoreVersionDetail } from '@nessie/schemas'
import { isEditableAgentListingVersion } from '@nessie/schemas'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useAgentStoreVersionActions } from '../../../../facades/agent-store/publish-hooks'
import { useAutosave } from '../../../../hooks/useAutosave'
import { useViewport } from '../../../../hooks/useViewport'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useToasts } from '../../../../providers/ToastProvider'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { agentStoreErrorMessage } from '../agent-store-errors'
import { agentListingHref } from '../agent-store-view'
import { PublishItemPanel } from './PublishItemPanel'
import { PublishItemRows } from './PublishItemRows'
import { PublishListingFields } from './PublishListingFields'
import { PublishStrip } from './PublishStrip'
import { firstItemToRead, groupPublishItems, listingProblems, type PublishFormProblem } from './publish-view'

const SHOWS = ['prepared', 'changes'] as const

type PublishReviewStepProps = {
  onBack: () => void
  version: AgentStoreVersionDetail
}

type Confirm = 'change' | 'discard' | null

/**
 * Step 2 — the prepared copy, read before it is anybody else's. The strip is
 * the gate in words; the list is what to work down; the panel is one item.
 * The primary action names the audience and stays disabled, with the reason
 * beneath the strip, until the server's gate passes.
 */
export const PublishReviewStep = ({ onBack, version }: PublishReviewStepProps) => {
  const { t } = useTranslation('agentStore')
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const viewport = useViewport()
  const twoPanes = viewport.atLeast.lg
  const actions = useAgentStoreVersionActions(version.id)
  const [searchParams, setSearchParams] = useSearchParams()
  const [show, selectShow] = useTabParam('show', SHOWS, 'prepared')
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [error, setError] = useState<string | null>(null)
  const [listingOpen, setListingOpen] = useState(false)
  const [listingDraft, setListingDraft] = useState<AgentStoreListingFields>(version.listing)
  const [listingProblemsShown, setListingProblemsShown] = useState<PublishFormProblem[]>([])
  const [listingError, setListingError] = useState<string | null>(null)
  const editable = isEditableAgentListingVersion(version.status)
  const groups = useMemo(() => groupPublishItems(version.items), [version.items])
  const requested = searchParams.get('item')
  const requestedExists = version.items.some((item) => item.id === requested)
  const firstToRead = useMemo(() => firstItemToRead(groups), [groups])
  const settled = version.status !== 'preparing'
  // Two panes always show an item: the most pressing one. Once the copy is
  // prepared that pick is written to the address, so the panel stays on the
  // item a person is working in while fixing it changes which one is "first".
  useEffect(() => {
    if (!twoPanes || !settled || requestedExists || !firstToRead) return
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      params.set('item', firstToRead)
      return params
    }, { replace: true })
  }, [twoPanes, settled, requestedExists, firstToRead, setSearchParams])
  const selectedId = requestedExists
    ? requested
    // One column opens nothing by itself — the list is the screen.
    : twoPanes ? firstToRead : null
  const selected = version.items.find((item) => item.id === selectedId) ?? null
  const selectItem = (itemId: string) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      // On one column, pressing the open row closes it.
      if (!twoPanes && params.get('item') === itemId) params.delete('item')
      else params.set('item', itemId)
      return params
    }, { replace: true })
  }
  useEffect(() => {
    if (!listingOpen) setListingDraft(version.listing)
  }, [listingOpen, version.listing])
  // The listing's words save as they are left (docs/standards/design-system.md →
  // "Settings save as they change"), the whole listing each time; a listing
  // missing words it must have is held with the rule under its field.
  const listingSave = useAutosave<{ listing: AgentStoreListingFields }>(
    (change) => actions.patchVersion.mutateAsync({ listing: change.listing }),
    (_change, cause) => {
      setListingError(agentStoreErrorMessage(cause, t, t('publish.saveError')))
      setListingDraft(version.listing)
    },
  )
  const commitListing = (next: AgentStoreListingFields) => {
    const problems = listingProblems(next, version.number)
    setListingProblemsShown(problems)
    if (problems.length > 0) return
    if (JSON.stringify(next) === JSON.stringify(version.listing) && listingSave.state !== 'failed') return
    setListingError(null)
    listingSave.save({ listing: next })
  }

  const fail = (fallback: string) => (cause: unknown) => setError(agentStoreErrorMessage(cause, t, fallback))
  const publish = () => {
    setError(null)
    actions.publish.mutate(undefined, {
      onError: fail(t('publish.publishError')),
      onSuccess: (result) => {
        const name = version.listing.name
        pushToast({
          body: result.status === 'published' ? t('publish.listedToast', { name }) : t('publish.sentToast', { name }),
          title: name,
        })
        if (result.status === 'published') {
          void navigate(`${agentListingHref(result.slug)}?tab=manage`, { replace: true })
        }
      },
    })
  }
  const discard = (then: 'back' | 'stay') => {
    setError(null)
    actions.discard.mutate(undefined, {
      onError: fail(t('publish.discardError')),
      onSuccess: () => {
        setConfirm(null)
        if (then === 'back') onBack()
      },
    })
  }
  const publishLabel: Record<AgentStoreAudience, string> = {
    global: t('publish.publishGlobal'),
    organization: t('publish.publishOrganization'),
    team: t('publish.publishTeam'),
  }
  // The primary action keeps its place while the copy is being prepared — disabled,
  // so what will happen next is on screen before it can. A failed preparation
  // offers the way back to step 1, where "share fewer items" is done.
  const preparing = version.status === 'preparing'
  const headerActions: PageHeaderAction[] = [
    ...(editable || preparing ? [{
      disabled: !editable || !version.gate.ready || actions.publish.isPending,
      id: 'publish-submit',
      label: actions.publish.isPending ? t('publish.publishing') : publishLabel[version.audience],
      onSelect: publish,
      primary: true,
      priority: 100,
    }] : []),
    ...(editable || version.status === 'failed' ? [{
      id: 'publish-change', label: t('publish.changeShared'), onSelect: () => setConfirm('change'), priority: 60,
    }] : []),
    { id: 'publish-discard', label: t('publish.discard'), onSelect: () => setConfirm('discard'), priority: 50 },
  ]
  const panel = (item: NonNullable<typeof selected>) => (
    <PublishItemPanel
      editable={editable}
      item={item}
      // A different item is a different editor: never carry a draft across.
      key={item.id}
      onEditListing={() => setListingOpen(true)}
      onShowChange={selectShow}
      show={show}
      version={version}
    />
  )

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="publish-step-review">
      <ScreenHeader
        actions={headerActions}
        backLabel={t('publish.back')}
        flowOwnsBack
        onBack={onBack}
        subtitle={t('publish.step2')}
        title={t('publish.title', { name: version.agentName })}
      />
      <div className="admin-page-body min-h-0 min-w-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <div className="grid min-w-0 gap-5">
          <PublishStrip
            busy={actions.patchVersion.isPending || actions.prepareAgain.isPending}
            onAudienceChange={(audience) => {
              setError(null)
              actions.patchVersion.mutate({ audience }, { onError: fail(t('publish.saveError')) })
            }}
            onPrepareAgain={() => {
              setError(null)
              actions.prepareAgain.mutate(undefined, { onError: fail(t('publish.prepareError')) })
            }}
            version={version}
          />
          <FormError>{error}</FormError>
          {version.status === 'failed' ? null : (
            <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
              <PublishItemRows
                items={version.items}
                onSelect={selectItem}
                renderInline={twoPanes ? null : panel}
                selectedId={selectedId}
              />
              {twoPanes ? (
                selected ? panel(selected) : (
                  <p className="text-sm text-[color:var(--tx3)]" data-testid="publish-select-item">
                    {t('publish.selectItem')}
                  </p>
                )
              ) : null}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        body={confirm === 'change' ? t('publish.changeSharedBody') : t('publish.discardBody')}
        confirmLabel={confirm === 'change' ? t('publish.changeSharedConfirm') : t('publish.discardConfirm')}
        destructive
        onCancel={() => setConfirm(null)}
        // Both throw the prepared copy away; "change" stays here, where step 1 then shows.
        onConfirm={() => discard(confirm === 'change' ? 'stay' : 'back')}
        open={confirm !== null}
        pending={actions.discard.isPending}
        title={confirm === 'change' ? t('publish.changeSharedTitle') : t('publish.discardTitle')}
      />

      <Dialog
        onClose={() => setListingOpen(false)}
        open={listingOpen}
        size="lg"
        title={t('publish.editListingTitle')}
      >
        <div className="grid gap-4" data-testid="publish-edit-listing">
          <PublishListingFields
            changeNoteRequired={version.number >= 2}
            onChange={setListingDraft}
            onCommit={commitListing}
            problems={listingProblemsShown}
            value={listingDraft}
          />
          <SaveStatus error={listingError} onRetry={listingSave.retry} state={listingSave.state} />
          <FormActions>
            <button
              className="admin-button admin-button-secondary"
              data-testid="publish-edit-listing-close"
              onClick={() => setListingOpen(false)}
              type="button"
            >
              {t('publish.close')}
            </button>
          </FormActions>
        </div>
      </Dialog>
    </div>
  )
}
