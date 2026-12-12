import '../../components/features/knowledge/kb-prose.css'
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { QueryState } from '../../components/shared/QueryState'
import { useAgentRealtime } from '../../facades/agents/realtime'
import { useCreateKnowledgePage, useKnowledgePage } from '../../facades/knowledge/hooks'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton, FamilyEmptyState } from '../shell'
import { NewNoteDialog } from './NewNoteDialog'
import { NoteShelves } from './NoteShelves'
import { NoteView } from './NoteView'
import type { NoteShelf } from './note-model'
import { useFamilyNotes } from './useFamilyNotes'
import './family-notes.css'

export const FAMILY_NOTES_ROOT = '/family/notes'
export const familyNotePath = (pageId: string): string => `${FAMILY_NOTES_ROOT}/${encodeURIComponent(pageId)}`

/**
 * Notes. Wider than a phone, the two shelves on the left and the open note
 * beside them; on a phone the shelves and a note are two screens. Which note
 * is open is always the address (`/family/notes/:pageId`), never component
 * state.
 */
export const FamilyNotesPage = () => {
  const { t } = useTranslation('family-notes')
  const notes = useFamilyNotes()
  const { pageId } = useParams()
  const phoneLayout = usePhoneLayout()
  const openRoute = useOpenRoute()
  const [creating, setCreating] = useState(false)
  const createFamily = useCreateKnowledgePage(notes.spaceOf('family'))
  const createMine = useCreateKnowledgePage(notes.spaceOf('mine'))
  const createOn = (chosen: NoteShelf) => (chosen === 'family' ? createFamily : createMine)
  // Presence and the documents' own liveness ride the tab's activity socket;
  // the family frame mounts no work shell, so this screen joins it itself.
  useAgentRealtime({})

  const page = useKnowledgePage(pageId)
  const shelf = notes.shelfOfSpace(page.data?.spaceId)
  const gone = () => void openRoute(FAMILY_NOTES_ROOT, { replace: true })

  const shelvesColumn = (
    <NoteShelves
      activePageId={pageId ?? null}
      onNew={() => setCreating(true)}
      onOpen={(note) => void openRoute(familyNotePath(note.id))}
      shelves={notes.shelves}
    />
  )

  const opened = page.data && shelf ? (
    <NoteView
      key={page.data.id}
      onGone={gone}
      page={page.data}
      panel={!phoneLayout}
      shelf={shelf}
      targetSpaceId={notes.spaceOf(shelf === 'family' ? 'mine' : 'family')}
    />
  ) : (
    <div className="fnote-missing">
      {pageId && page.isPending ? null : (
        <FamilyEmptyState
          action={pageId ? <FamilyButton onClick={() => void openRoute(FAMILY_NOTES_ROOT)} tone="quiet">{t('backToNotes')}</FamilyButton> : undefined}
          body={pageId ? t('missing') : t('pick')}
        />
      )}
    </div>
  )

  const query = { isError: notes.isError, isLoading: notes.isPending, refetch: notes.refetch }
  return (
    <QueryState errorLabel={t('error')} loadingLabel={t('loading')} loadingVariant="list" query={query}>
      {() => (
        <>
          {phoneLayout ? (
            <div className="fnote-page" data-layout="single">{pageId ? opened : shelvesColumn}</div>
          ) : (
            <div className="fnote-page" data-layout="split">
              <div className="fnote-shelves-column">{shelvesColumn}</div>
              <div className="fnote-open-column">{opened}</div>
            </div>
          )}
          {creating ? (
            <NewNoteDialog
              onClose={() => setCreating(false)}
              onCreate={async (chosen) => {
                if (!notes.spaceOf(chosen)) throw new Error('No space for this shelf')
                const created = await createOn(chosen).mutateAsync({ kind: 'document', title: t('untitled') })
                setCreating(false)
                void openRoute(familyNotePath(created.id))
              }}
            />
          ) : null}
        </>
      )}
    </QueryState>
  )
}
