import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useKnowledgePages, type KnowledgePageRecord, type KnowledgeSpaceRecord } from '../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { useSharedWithMe, useKnowledgeRoot, virtualRows } from '../../../facades/knowledge/finder-hooks'

export type DocumentPickerProps = {
  disabled?: boolean
  filterPage?: (page: KnowledgePageRecord) => boolean
  label: string
  /** The space field's own label, where "<label> space" does not read well. */
  spaceLabel?: string
  mode: 'file' | 'folder' | 'spreadsheet' | 'any'
  onSelect: (selection: { spaceId: string; page?: KnowledgePageRecord }) => void
  selectedId?: string
  selectedSpaceId?: string
}

export function useDocumentPicker({ mode, filterPage, selectedSpaceId, onSelect }: DocumentPickerProps) {
  const { t } = useTranslation('knowledgeContent')
  const { t: finder } = useTranslation('knowledgeFinder')
  const [chosenSpaceId, setSpaceId] = useState<string>()
  const [sharedRoot, setSharedRoot] = useState<string>()
  const spaceId = chosenSpaceId ?? selectedSpaceId ?? ''
  const spaces = usePagedList<KnowledgeSpaceRecord>({ preferenceKey: 'knowledge-document-picker',
    path: '/api/v1/knowledge/spaces', queryKey: knowledgeKeys.spaces,
    paramPrefix: `${mode}-spaces-`,
    params: mode === 'any' ? { includePersonal: 'true' } : undefined,
  })
  const roots = useKnowledgeRoot(mode === 'any')
  const projectNames = new Map(mode === 'any'
    ? roots.data?.projects.map((project) => [project.projectId, project.projectName]) ?? [] : [])
  const shared = useSharedWithMe(mode === 'any')
  const sharedRows = mode === 'any' ? virtualRows(shared.data) : []
  const pages = useKnowledgePages(spaceId || undefined, sharedRoot)
  const options = (pages.data ?? []).filter((page) =>
    page.spaceId === spaceId && (!filterPage || filterPage(page))
    && (mode === 'any' ? true : mode === 'folder' ? page.kind === 'folder'
      : mode === 'spreadsheet' ? page.kind === 'spreadsheet' : page.kind === 'file' || page.kind === 'spreadsheet'),
  )
  const optionTitle = (page: KnowledgePageRecord) => {
    if (mode !== 'any') return page.title
    const names = [page.title]
    const seen = new Set([page.id])
    let parentId = page.parentPageId
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId)
      const parent = pages.data?.find((entry) => entry.id === parentId)
      if (!parent) break
      names.unshift(parent.title)
      parentId = parent.parentPageId
    }
    return names.join(' / ')
  }
  const chooseSpace = (value: string) => {
    const root = sharedRows.find(row => 'shared:' + row.id === value)
    const selectedSpace = root?.home.spaceId ?? value
    setSpaceId(selectedSpace)
    setSharedRoot(root?.id)
    // Changing spaces immediately clears the file, even while the new list is loading.
    // Otherwise a blank picker can still submit the previous space's document.
    onSelect({ spaceId: selectedSpace })
  }
  return { t, finder, spaceId, spaces, pages, projectNames, sharedRoot, shared, sharedRows,
    options, optionTitle, chooseSpace }
}
