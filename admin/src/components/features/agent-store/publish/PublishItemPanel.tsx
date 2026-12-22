import type { AgentStoreVersionDetail, AgentStoreVersionItem } from '@nessie/schemas'
import { TabBar } from '../../../primitives/TabBar'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { FormError } from '../../../shared/FormActions'
import { Textarea } from '../../../shared/FormControls'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ListingItemReader } from '../ListingItemReader'
import { PublishDiff } from './PublishDiff'
import { PublishFindingRow } from './PublishFindingRow'
import { usePublishItem } from './usePublishItem'

type Show = 'prepared' | 'changes'

type PublishItemPanelProps = {
  /** False once the version has been sent or published: the text is read, not changed. */
  editable: boolean
  item: AgentStoreVersionItem
  onEditListing: () => void
  onShowChange: (show: Show) => void
  show: Show
  version: AgentStoreVersionDetail
}

/**
 * One item of the prepared version: what was found in it, the text that will
 * be published, and what the preparation changed. Fixing is editing the text
 * here or leaving the item out; deciding is reading the passage and keeping it.
 * The text being edited is a draft under review, so it saves as it is typed —
 * once it rests, and when it is left (docs/standards/design-system.md →
 * "Settings save as they change") — and Done only closes the editor.
 */
export const PublishItemPanel = ({
  editable,
  item,
  onEditListing,
  onShowChange,
  show,
  version,
}: PublishItemPanelProps) => {
  const {
    t, detail, actions, draft, setDraft, error, setError, restartOpen, setRestartOpen, isListing, mark, busy,
    text, source, findings, removed, fail, patch, editError, setEditError, autosave, startEditing,
    content,
  } = usePublishItem(version, item, onEditListing)
  return (
    <section className="grid min-w-0 gap-4" data-item-mark={mark} data-testid="publish-item-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="min-w-0 truncate text-base font-semibold text-[color:var(--tx)]">
          {isListing ? t('publish.listingItemTitle') : item.title}
        </h3>
        {source !== null && !isListing ? (
          <TabBar
            ariaLabel={t('publish.showLabel')}
            collapse="never"
            items={[
              { label: t('publish.showPrepared'), value: 'prepared' },
              { label: t('publish.showChanges'), value: 'changes' },
            ]}
            onChange={onShowChange}
            role="radiogroup"
            touchTarget
            value={show}
          />
        ) : null}
      </div>

      {!item.included ? (
        <p className="text-sm text-[color:var(--tx3)]" data-testid="publish-item-excluded">
          {t('publish.excludedLine')}
        </p>
      ) : item.state === 'unprepared' ? (
        <p className="text-sm text-[color:var(--danger-text)]" data-testid="publish-item-unprepared" role="alert">
          {t('publish.unpreparedLine')}
        </p>
      ) : null}

      {detail.isError ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('publish.itemLoadError')}</p>
      ) : null}

      {item.included && findings.length > 0 ? (
        <ul
          className="divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]"
          data-testid="publish-findings"
        >
          {findings.map((finding) => (
            <PublishFindingRow
              actions={editable ? {
                busy,
                canExclude: item.canExclude,
                onDecide: (keep) => {
                  setError(null)
                  actions.decideFinding.mutate({ findingId: finding.id, itemId: item.id, keep }, { onError: fail })
                },
                onEdit: startEditing,
                onExclude: () => patch({ included: false }),
              } : null}
              finding={finding}
              key={finding.id}
              text={text}
            />
          ))}
        </ul>
      ) : item.included && item.state === 'checked' ? (
        <p className="text-sm text-[color:var(--tx3)]" data-testid="publish-no-findings">{t('publish.noFindings')}</p>
      ) : null}

      {removed > 0 || item.edited ? (
        <p className="text-xs text-[color:var(--tx3)]" data-testid="publish-item-note">
          {[
            removed > 0 ? t('publish.removedLine', { count: removed }) : null,
            item.edited ? t('publish.editedLine') : null,
          ].filter(Boolean).join(' ')}
        </p>
      ) : null}

      {draft !== null ? (
        <div className="grid gap-2" data-testid="publish-item-editor">
          <Textarea
            aria-label={t('publish.editLabel')}
            mono
            onBlur={autosave.flush}
            onChange={(event) => {
              const next = event.target.value
              setDraft(next)
              setEditError(null)
              autosave.saveAfterRest({ preparedText: next })
            }}
            rows={14}
            value={draft}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              className="admin-button admin-button-compact admin-button-secondary"
              data-testid="publish-item-done"
              onClick={() => {
                autosave.flush()
                setDraft(null)
              }}
              type="button"
            >
              {t('publish.doneEditing')}
            </button>
            <SaveStatus error={editError} onRetry={autosave.retry} state={autosave.state} />
          </div>
        </div>
      ) : show === 'changes' && source !== null && !isListing ? (
        <PublishDiff prepared={text} source={source} />
      ) : content ? (
        <ListingItemReader
          marks={item.included ? findings.map((finding) => ({ end: finding.end, start: finding.start })) : []}
          testId="publish-item-text"
          text={text}
        />
      ) : null}

      <FormError>{error}</FormError>

      {editable && draft === null ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="publish-item-actions">
          {item.included ? (
            <button
              className="admin-button admin-button-compact admin-button-secondary"
              data-testid="publish-item-edit"
              disabled={busy || !content}
              onClick={startEditing}
              type="button"
            >
              {isListing ? t('publish.editListing') : t('publish.edit')}
            </button>
          ) : null}
          {item.canExclude ? (
            <button
              className="admin-button admin-button-compact admin-button-secondary"
              data-testid="publish-item-include"
              disabled={busy}
              onClick={() => patch({ included: !item.included })}
              type="button"
            >
              {item.included ? t('publish.leaveOut') : t('publish.putBack')}
            </button>
          ) : null}
          {source !== null && !isListing && item.included ? (
            <button
              className="admin-button admin-button-compact admin-button-secondary"
              data-testid="publish-item-restart"
              disabled={busy}
              onClick={() => setRestartOpen(true)}
              type="button"
            >
              {t('publish.startAgain')}
            </button>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        body={t('publish.startAgainBody')}
        confirmLabel={t('publish.startAgain')}
        onCancel={() => setRestartOpen(false)}
        onConfirm={() => patch({ restart: true }, () => setRestartOpen(false))}
        open={restartOpen}
        pending={actions.patchItem.isPending}
        title={t('publish.startAgainTitle')}
      />
    </section>
  )
}
