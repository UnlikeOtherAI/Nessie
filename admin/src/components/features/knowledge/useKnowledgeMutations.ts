import { useCallback, useMemo } from 'react'
import {
  useArchiveKnowledgePage,
  useCreateKnowledgePage,
  useCreateKnowledgeSpace,
  useRecoverKnowledgePageCreation,
  usePublishKnowledgePage,
  useRestoreKnowledgeVersion,
  useUpdateKnowledgePage,
  useUpdateKnowledgeSpace,
  type KnowledgePageRecord,
  type KnowledgeSpaceRecord,
  type SavePageInput,
  type UpdateSpaceInput,
} from '../../../facades/knowledge/hooks'
import type { KnowledgeNavigation } from './useKnowledgeNavigation'
import type { PageSaveAttempt } from './page-save-attempt'
import { scopedContentStorageKey } from '../../../lib/team-content-context'
import { removeStored } from '../../../lib/draft-storage'

type UseKnowledgeMutationsInput = {
  navigation: KnowledgeNavigation
  // The page lookup for the space on screen, used to rebuild the ancestor
  // chain of a page created under a parent the reader drilled into.
  pagesById: Map<string, KnowledgePageRecord>
  // In project scope a new space belongs to the project being viewed, not to
  // whichever project the session's claim happens to name.
  projectId?: string
  sessionProjectId?: string
}

/**
 * The Knowledge write path: each wrapper runs one facade mutation and then
 * moves the drill path to wherever the write left the reader — a new space
 * becomes the selected one, a saved page opens, an archived page pops its
 * column. The navigation slice is passed in rather than owned here, because
 * "what changed on the server" and "where the reader now is" are two
 * questions and only the first belongs to a mutation.
 */
export const useKnowledgeMutations = ({
  navigation,
  pagesById,
  projectId,
  sessionProjectId,
}: UseKnowledgeMutationsInput) => {
  const {
    closeOverlays,
    openPagePath,
    browseTo,
    readEditor,
    readPagePath,
    selectedSpaceId,
    selectSpace,
    setEditor,
    setSpaceSettingsOpen,
  } = navigation

  const createSpaceMutation = useCreateKnowledgeSpace()
  const updateSpaceMutation = useUpdateKnowledgeSpace()
  const createPageMutation = useCreateKnowledgePage(selectedSpaceId)
  const updatePageMutation = useUpdateKnowledgePage()
  const publishPageMutation = usePublishKnowledgePage()
  const archivePageMutation = useArchiveKnowledgePage()
  const restoreVersionMutation = useRestoreKnowledgeVersion()
  const recoverCreationMutation = useRecoverKnowledgePageCreation(selectedSpaceId)

  const createSpace = useCallback(async (
    name: string,
    memberAgentIds?: string[],
    visibility?: KnowledgeSpaceRecord['visibility'],
  ): Promise<KnowledgeSpaceRecord> => {
    const created = await createSpaceMutation.mutateAsync({
      name,
      memberAgentIds,
      projectId: projectId ?? sessionProjectId,
      visibility,
    })
    selectSpace(created.id)
    closeOverlays()
    return created
  }, [
    closeOverlays,
    createSpaceMutation,
    projectId,
    sessionProjectId,
    selectSpace,
  ])

  const updateSpace = useCallback(async (
    input: Omit<UpdateSpaceInput, 'spaceId'>,
  ): Promise<void> => {
    if (!selectedSpaceId) return
    await updateSpaceMutation.mutateAsync({ spaceId: selectedSpaceId, ...input })
    setSpaceSettingsOpen(false)
  }, [selectedSpaceId, setSpaceSettingsOpen, updateSpaceMutation])

  const savePage = useCallback(async (
    input: SavePageInput, publish = false, attempt?: PageSaveAttempt,
  ): Promise<void> => {
    const editor = readEditor()
    attempt?.bindEditorOwner(() => readEditor() === editor)
    const completeEditor = () => readEditor() === editor && (attempt?.completeDraft() ?? true)
    if (editor?.mode === 'edit') {
      await updatePageMutation.mutateAsync({ ...input, pageId: editor.page.id })
      if (completeEditor()) setEditor(null)
      return
    }

    if (!editor) return
    if (!attempt?.creation) throw new Error('Document creation requires its durable recovery reference')
    const created = await recoverCreationMutation.mutateAsync({
      recovery: attempt.creation, values: input, publish,
    })
    if (!completeEditor()) return
    const key = scopedContentStorageKey(`knowledge-page-creation:${attempt.creation.key}`)
    if (key) removeStored(key)
    const parentPageId = input.parentPageId ?? null
    if (parentPageId) {
      const parentPath: string[] = []
      const visited = new Set<string>()
      let current = pagesById.get(parentPageId)
      while (current && !visited.has(current.id)) {
        visited.add(current.id)
        parentPath.unshift(current.id)
        current = current.parentPageId ? pagesById.get(current.parentPageId) : undefined
      }
      openPagePath([...parentPath, created.id])
    } else {
      openPagePath([created.id])
    }
    setEditor(null)
  }, [
    pagesById,
    openPagePath,
    readEditor,
    recoverCreationMutation,
    setEditor,
    updatePageMutation,
  ])

  // A folder is a real page kind, not a `metadata.folder` convention. The flag
  // is deliberately *not* written any more: the backfill has run, `kind` is
  // what every reader uses, and a new row still carrying the retired flag keeps
  // the convention alive for the next person who greps for it — which is how a
  // second source of truth survives its own migration. Unlike savePage we never
  // open it as a document: it appears in the active column, ready to be drilled
  // into.
  const createFolder = useCallback(async (
    parentPageId: string | null,
    title: string,
  ): Promise<void> => {
    await createPageMutation.mutateAsync({ kind: 'folder', parentPageId, title })
  }, [createPageMutation])

  // Publish and restore are fire-and-forget from their menu items, so they run
  // through `mutate`: the failure lands on the mutation's own error state
  // instead of becoming an unhandled rejection nothing in the tree can see.
  const publishPage = useCallback((pageId: string, expectedVersionId: string): void => {
    publishPageMutation.mutate({ pageId, expectedVersionId })
  }, [publishPageMutation])

  const restoreVersion = useCallback((input: { pageId: string; versionId: string }): void => {
    restoreVersionMutation.mutate({
      ...input,
      changeComment: 'Restored from admin version history',
    })
  }, [restoreVersionMutation])

  const archivePage = useCallback(async (pageId: string): Promise<void> => {
    await archivePageMutation.mutateAsync({ pageId })
    const currentPath = readPagePath()
    const pageIndex = currentPath.indexOf(pageId)
    const nextPath = pageIndex >= 0 ? currentPath.slice(0, pageIndex) : []
    browseTo(nextPath)
    closeOverlays()
  }, [archivePageMutation, browseTo, closeOverlays, readPagePath])

  // Memoized so the provider's context value can be memoized in turn: this
  // object changes identity only when a wrapper or a pending flag moved.
  return useMemo(() => ({
    archivePage,
    archivePending: archivePageMutation.isPending,
    createFolder,
    createFolderPending: createPageMutation.isPending,
    createSpace,
    createSpacePending: createSpaceMutation.isPending,
    publishPage,
    publishPending: publishPageMutation.isPending,
    restorePending: restoreVersionMutation.isPending,
    restoreVersion,
    savePage,
    savePending: createPageMutation.isPending || updatePageMutation.isPending || publishPageMutation.isPending
      || recoverCreationMutation.isPending,
    updateSpace,
    updateSpacePending: updateSpaceMutation.isPending,
  }), [
    archivePage,
    archivePageMutation.isPending,
    createFolder,
    createPageMutation.isPending,
    createSpace,
    createSpaceMutation.isPending,
    publishPage,
    publishPageMutation.isPending,
    restoreVersion,
    recoverCreationMutation.isPending,
    restoreVersionMutation.isPending,
    savePage,
    updatePageMutation.isPending,
    updateSpace,
    updateSpaceMutation.isPending,
  ])
}
