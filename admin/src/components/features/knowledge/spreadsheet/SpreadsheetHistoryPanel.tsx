import { useState } from 'react'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { useTranslation } from 'react-i18next'
import { useRestoreKnowledgeVersion, type KnowledgeVersionRecord } from '../../../../facades/knowledge/hooks'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { EmptyState } from '../../../shared/EmptyState'
import { FormError } from '../../../shared/FormActions'
import { Pill } from '../../../primitives/Pill'
import { useDocumentDownload } from '../useDocumentDownload'

/**
 * A spreadsheet's versions, and Restore.
 *
 * **Why not `VersionHistory.tsx`.** That component's whole body is a two-column
 * line diff of the markdown body. A workbook's `body` is a tab-separated text
 * projection written for search and embedding, so diffing it line-by-line shows
 * a reader a wall of tabs and calls it a comparison. The version *list* — the
 * part that carries author, comment and Restore — is what a spreadsheet needs,
 * so this is that list without the diff. Everything below the list header is
 * deliberately kind-specific.
 *
 * **Restore is first-class, in three places** (admin-ui.md §"Rule zero"):
 * every row carries its own Restore, the selected version carries the large
 * one, and the pane's pre-destructive notice
 * (`SpreadsheetVersionSavedNotice`) carries a third that restores the version
 * taken immediately before the action. Versioning is the safety net this
 * feature ships *instead of* an approval gate, so reaching it must never be a
 * hunt — and there is no retention policy to make a version expire.
 */

type SpreadsheetHistoryPanelProps = {
  canRestore: boolean
  /** Serves the xlsx rendition of that version. */
  onDownload: (versionId: string) => Promise<void>
  pageId: string
  pending?: boolean
  versions: KnowledgeVersionRecord[]
}

const authorLine = (version: KnowledgeVersionRecord, locale: string): string =>
  new Date(version.createdAt).toLocaleString(locale)

export const SpreadsheetHistoryPanel = ({
  canRestore,
  onDownload,
  pageId,
  pending = false,
  versions,
}: SpreadsheetHistoryPanelProps) => {
  const { t, i18n } = useTranslation('spreadsheet')
  const { t: knowledge } = useTranslation('knowledgeContent')
  const transfer = useDocumentDownload(onDownload)
  const restore = useRestoreKnowledgeVersion()
  const [confirming, setConfirming] = useState<KnowledgeVersionRecord | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = versions.find((version) => version.id === selectedId) ?? versions[0] ?? null

  if (versions.length === 0) {
    return (
      <div className="p-4">
        <EmptyState>
          {canRestore ? t('noVersionsYet') : knowledge('noVersionsYetShort')}
        </EmptyState>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="spreadsheet-history">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {versions.map((version) => (
          <div
            className={[
              'flex flex-wrap items-start gap-3 border-b border-[color:var(--sep)] px-4 py-3',
              version.id === selected?.id ? 'bg-[color:var(--sb)]' : '',
            ].join(' ')}
            data-testid={`spreadsheet-version-${version.versionNumber}`}
            key={version.id}
          >
            <button
              className="min-w-0 flex-1 text-left"
              onClick={() => setSelectedId(version.id)}
              type="button"
            >
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[color:var(--tx)]">
                  v{version.versionNumber}
                </span>
                {version.authorType === 'agent' ? (
                  <Pill size="sm" tone="info">
                    {/* The glyph and the word need an explicit gap: `Pill`
                        uppercases and letter-spaces its label, and a literal
                        space between two JSX children collapses against that. */}
                    <span className="inline-flex items-center gap-1">
                      <KnowledgeGlyph icon={KNOWLEDGE_ICONS.bot} />
                      {t('agent')}
                    </span>
                  </Pill>
                ) : null}
              </div>
              <div className="text-xs text-[color:var(--tx3)]">{authorLine(version, i18n.language)}</div>
              {version.changeComment ? (
                <div className="mt-1 text-sm text-[color:var(--tx2)]">{version.changeComment}</div>
              ) : null}
            </button>
            <div className="flex shrink-0 gap-1.5">
              <button
                aria-busy={transfer.pending && transfer.target === version.id}
                aria-label={t('downloadVersionAria', { version: version.versionNumber })}
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={transfer.pending}
                onClick={() => transfer.download(version.id)}
                title={t('downloadVersionAsXlsx')}
                type="button"
              >
                <KnowledgeGlyph icon={KNOWLEDGE_ICONS.download} />
              </button>
              {canRestore ? (
                <button
                  className="admin-button admin-button-secondary admin-button-compact"
                  data-testid={`spreadsheet-restore-${version.versionNumber}`}
                  disabled={pending}
                  onClick={() => setConfirming(version)}
                  type="button"
                >
                  {t('restore')}
                </button>
              ) : null}
            </div>
            {transfer.target === version.id ? <FormError className="basis-full">{transfer.error}</FormError> : null}
          </div>
        ))}
      </div>

      {selected && canRestore ? (
        <div className="border-t border-[color:var(--sep)] p-4">
          <button
            className="admin-button admin-button-primary w-full"
            data-testid="spreadsheet-restore-selected"
            disabled={pending}
            onClick={() => setConfirming(selected)}
            type="button"
          >
            {t('restoreVersion', { version: selected.versionNumber })}
          </button>
          <p className="mt-2 text-xs text-[color:var(--tx3)]">
            {t('restoreCreatesVersionNote')}
          </p>
        </div>
      ) : null}

      <ConfirmDialog
        blocking
        body={
          confirming ? <>
            {t('restoreConfirmBody', { version: confirming.versionNumber })}
            {restore.isError ? (
              <FormError className="mt-3">{t('actionFailed', { action: t('restore') })}</FormError>
            ) : null}
          </> : undefined
        }
        cancelLabel={t('cancel')}
        confirmLabel={t('restore')}
        onCancel={() => {
          restore.reset()
          setConfirming(null)
        }}
        onConfirm={() => {
          if (!confirming || !canRestore || pending || restore.isPending) return
          restore.mutate({ pageId, versionId: confirming.id }, { onSuccess: () => setConfirming(null) })
        }}
        open={canRestore && confirming !== null}
        pending={pending || restore.isPending}
        title={confirming ? t('restoreVersionQuestion', { version: confirming.versionNumber }) : t('restore')}
      />
    </div>
  )
}
