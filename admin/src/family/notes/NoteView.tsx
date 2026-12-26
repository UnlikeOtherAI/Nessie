import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AttachmentsDrawer } from '../../components/features/knowledge/AttachmentsDrawer'
import { PageEditorForm } from '../../components/features/knowledge/PageEditorForm'
import { DocumentPresenceMarks } from '../../components/features/knowledge/presence/DocumentPresenceMarks'
import { usePageAutosave } from '../../components/features/knowledge/usePageAutosave'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { PresenceStrip } from '../../components/shared/presence/PresenceStrip'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useArchiveKnowledgePage, type KnowledgePageRecord } from '../../facades/knowledge/hooks'
import { useTransferPages } from '../../facades/knowledge/finder-hooks'
import { claimError } from '../../lib/claimed-errors'
import { noteLine, type NoteShelf } from './note-model'

type Dialogs = 'files' | 'move' | 'remove' | null

/**
 * One note: the existing document editor in the family look. The title is on
 * top, the note saves as it is typed exactly as a document does elsewhere
 * (`usePageAutosave`), and who else is in it shows as it does elsewhere
 * (`PresenceStrip`, the marks in the text). Pictures and files are the
 * document's own attachments (`AttachmentsDrawer`). Move puts the note on the
 * other shelf through the one cross-space move every document uses; Remove
 * asks first and archives it, as Delete does in Docs.
 */
export const NoteView = ({ onGone, page, panel, shelf, targetSpaceId }: {
  onGone: () => void
  page: KnowledgePageRecord
  panel: boolean
  shelf: NoteShelf
  /** The other shelf's space, where Move puts the note. */
  targetSpaceId: string | undefined
}) => {
  const { t } = useTranslation('family-notes')
  const { t: common } = useTranslation('common')
  const formId = useId()
  const editor = usePageAutosave({ labelsEditable: false, page, summaryOf: noteLine })
  const transfer = useTransferPages()
  const archive = useArchiveKnowledgePage()
  const [dialog, setDialog] = useState<Dialogs>(null)
  const [error, setError] = useState<string | null>(null)
  // Nobody has named the note yet: "New note" stands there as a hint, and writing takes its place.
  const [unnamed, setUnnamed] = useState(true)
  const hint = t('untitled')
  const other: NoteShelf = shelf === 'family' ? 'mine' : 'family'

  const actions: PageHeaderAction[] = [{
    // Beside the shelves it is a labelled button; on a phone an icon, so the header keeps its title.
    collapse: 'never',
    compact: !panel,
    icon: 'paperclip',
    id: 'family-note-files',
    label: t('note.files'),
    onSelect: () => setDialog('files'),
    priority: 20,
  }, {
    compact: true,
    icon: 'ellipsis',
    id: 'family-note-manage',
    items: [
      ...(targetSpaceId ? [{
        icon: 'folder' as const, id: 'family-note-move', label: t(`move.to.${other}`), onSelect: () => setDialog('move'),
      }] : []),
      { icon: 'trash' as const, id: 'family-note-remove', label: t('note.remove'), onSelect: () => setDialog('remove') },
    ],
    kind: 'menu',
    label: t('note.manage'),
    priority: 10,
  }]

  const move = () => {
    if (!targetSpaceId) return
    // Leave nothing typed behind on the shelf the note is leaving.
    editor.flush()
    transfer.mutate({
      operation: 'move',
      pageIds: [page.id],
      sourceSpaceId: page.spaceId,
      target: { parentPageId: null, spaceId: targetSpaceId },
    }, {
      onError: (failure) => {
        claimError(failure)
        setDialog(null)
        setError(t('move.failed'))
      },
      onSuccess: () => {
        setDialog(null)
        onGone()
      },
    })
  }

  return (
    <div className="family-page fnote-note" data-panel={panel || undefined}>
      <ScreenHeader
        actions={actions}
        role={panel ? 'panel' : 'screen'}
        subtitle={t(`shelf.${shelf}.whoOne`)}
        title={t(`shelf.${shelf}.one`)}
        titleAside={(
          <div className="fnote-note-status">
            <SaveStatus
              error={editor.conflict ? common('autosave.conflict') : null}
              onRetry={editor.conflict ? undefined : editor.retry}
              state={editor.conflict ? 'failed' : editor.state}
            />
            <PresenceStrip presence={editor.presence} />
          </div>
        )}
      />
      {error ? <p className="fnote-error fnote-note-error" role="alert">{error}</p> : null}
      <div className="fnote-editor">
        <PageEditorForm
          bodyRef={editor.setBody}
          formId={formId}
          labelsEditable={false}
          locationEditable={false}
          onChange={(patch) => {
            if (patch.title === undefined) return editor.change(patch)
            setUnnamed(!patch.title)
            editor.change({ ...patch, title: patch.title || hint })
          }}
          onCommit={editor.flush}
          overlay={(
            <DocumentPresenceMarks
              container={editor.body}
              participants={editor.presence.participants}
              registerScrollTo={editor.presence.registerScrollTo}
            />
          )}
          page={page}
          pages={[]}
          // A family writes with bold, italic, headings, lists, quotes and links: no code or page links.
          plainFormatting
          showChangeComment={false}
          spaceName={t(`shelf.${shelf}.title`)}
          titleError={editor.titleError}
          titlePlaceholder={hint}
          values={unnamed && editor.values.title === hint ? { ...editor.values, title: '' } : editor.values}
        />
      </div>

      <AttachmentsDrawer canWrite onClose={() => setDialog(null)} open={dialog === 'files'} pageId={page.id} />
      <ConfirmDialog
        body={<p>{t(`move.body.${other}`, { note: editor.values.title || page.title })}</p>}
        cancelLabel={t('move.cancel')}
        confirmLabel={t(`move.confirm.${other}`)}
        onCancel={() => setDialog(null)}
        onConfirm={move}
        open={dialog === 'move'}
        pending={transfer.isPending}
        stackActionsOnPhone
        title={t(`move.title.${other}`)}
      />
      <ConfirmMutationDialog
        body={<p>{t(`remove.body.${shelf}`)}</p>}
        cancelLabel={t('remove.cancel')}
        confirmLabel={t('remove.confirm')}
        errorFallback={t('remove.failed')}
        mutation={archive}
        onClose={() => setDialog(null)}
        onSuccess={onGone}
        open={dialog === 'remove'}
        stackActionsOnPhone
        title={t('remove.title', { note: editor.values.title || page.title })}
        variables={{ pageId: page.id }}
      />
    </div>
  )
}
