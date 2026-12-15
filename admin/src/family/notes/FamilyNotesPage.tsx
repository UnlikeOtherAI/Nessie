import '../../components/features/knowledge/kb-prose.css'
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useAgentRealtime } from '../../facades/agents/realtime'
import { useCreateKnowledgePage, useKnowledgePage } from '../../facades/knowledge/hooks'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilySplitLayout } from '../shell'
import { NewNoteDialog } from './NewNoteDialog'
import { NoteShelves } from './NoteShelves'
import { NoteView } from './NoteView'
import type { NoteShelf } from './note-model'
import { useFamilyNotes } from './useFamilyNotes'
import './family-notes.css'

export const FAMILY_NOTES_ROOT = '/family/notes'
export const familyNotePath = (pageId: string): string => `${FAMILY_NOTES_ROOT}/${encodeURIComponent(pageId)}`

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
  useAgentRealtime({})

  const page = useKnowledgePage(pageId)
  const shelf = notes.shelfOfSpace(page.data?.spaceId)
  const gone = () => void openRoute(FAMILY_NOTES_ROOT, { replace: true })

  return (
    <>
      <FamilySplitLayout
        className="fnote-page"
        detail={page.data && shelf ? (
          <NoteView
            key={page.data.id}
            onGone={gone}
            page={page.data}
            panel={!phoneLayout}
            shelf={shelf}
            targetSpaceId={notes.spaceOf(shelf === 'family' ? 'mine' : 'family')}
          />
        ) : null}
        detailSurface="card"
        errorLabel={t('error')}
        hasSelection={Boolean(pageId)}
        list={(
          <NoteShelves
            activePageId={pageId ?? null}
            onNew={() => setCreating(true)}
            onOpen={(note) => void openRoute(familyNotePath(note.id))}
            shelves={notes.shelves}
          />
        )}
        loadingLabel={t('loading')}
        missingActionLabel={t('backToNotes')}
        missingBody={t('missing')}
        onMissingBack={() => void openRoute(FAMILY_NOTES_ROOT)}
        phoneLayout={phoneLayout}
        pickBody={t('pick')}
        query={{ isError: notes.isError, isLoading: notes.isPending, refetch: notes.refetch }}
        suppressMissing={Boolean(pageId && page.isPending)}
      />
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
  )
}
