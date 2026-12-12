import { useMemo } from 'react'
import { findTeamMainChat } from '@nessie/schemas'

import { useChannels } from '../../facades/channels/hooks'
import {
  useEnsureMyDocsSpace,
  useEnsureProjectDocumentsSpace,
  useKnowledgePages,
} from '../../facades/knowledge/hooks'
import { shelfNotes, type NoteShelf, type ShelfNote } from './note-model'

/**
 * The two shelves, from the reads the work interface already makes
 * (docs/standards/team-model/family.md → "What a family starts with"):
 *
 * - Family notes are the documents space of the family's own project. The
 *   family chat (`GET /api/v1/messaging/channels`, `findTeamMainChat`) names that project,
 *   and `POST /api/v1/knowledge/projects/:id/documents` returns its one
 *   documents space, the space `findTeamNotesSpace` finds. Everyone in the
 *   family reads and writes it, as every member of a project does.
 * - My notes are the person's own personal space ("My Docs",
 *   `POST /api/v1/knowledge/my-docs`), which only they can read.
 */
export const useFamilyNotes = () => {
  const channels = useChannels()
  const projectId = findTeamMainChat(channels.data ?? [])?.projectId ?? undefined
  const familySpace = useEnsureProjectDocumentsSpace(projectId)
  const mySpace = useEnsureMyDocsSpace()
  const familySpaceId = familySpace.data?.id
  const mySpaceId = mySpace.data?.spaceId
  const familyPages = useKnowledgePages(familySpaceId)
  const myPages = useKnowledgePages(mySpaceId)

  const shelves = useMemo(() => ({
    family: shelfNotes(familyPages.data ?? [], 'family'),
    mine: shelfNotes(myPages.data ?? [], 'mine'),
  }), [familyPages.data, myPages.data])

  const spaceOf = (shelf: NoteShelf): string | undefined => (shelf === 'family' ? familySpaceId : mySpaceId)
  const shelfOfSpace = (spaceId: string | undefined): NoteShelf | null =>
    spaceId && spaceId === familySpaceId ? 'family' : spaceId && spaceId === mySpaceId ? 'mine' : null
  const find = (pageId: string | undefined): ShelfNote | null =>
    pageId ? [...shelves.family, ...shelves.mine].find((note) => note.id === pageId) ?? null : null

  return {
    find,
    isError: channels.isError || familySpace.isError || mySpace.isError || familyPages.isError || myPages.isError,
    // Without a family chat there is no family project, which is an answer, not a wait.
    isPending: channels.isPending || mySpace.isPending || myPages.isPending
      || (Boolean(projectId) && (familySpace.isPending || familyPages.isPending)),
    projectId,
    refetch: () => {
      void channels.refetch()
      void familyPages.refetch()
      void myPages.refetch()
    },
    shelfOfSpace,
    shelves,
    spaceOf,
  }
}

export type FamilyNotes = ReturnType<typeof useFamilyNotes>
