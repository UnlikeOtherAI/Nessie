import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useDocumentPicker, type DocumentPickerProps } from '../../../components/features/knowledge/useDocumentPicker'
import { useAdminList } from './AdminContent'

export function useDocumentFields(props: DocumentPickerProps & { mode: 'file' | 'folder' }): AdminItem[] {
  const { label, mode, selectedId, disabled } = props
  const { t, spaces, spaceId, pages, options, optionTitle, chooseSpace } = useDocumentPicker(props)
  const { state, footer } = useAdminList()
  const prefix = mode + '-'
  const items: AdminItem[] = []
  const pending = state(spaces.query, t('documentPicker.loadError'), prefix + 'spaces-')
  if (pending) items.push(...pending)
  else {
    const current = spaces.items.findIndex(space => space.id === spaceId)
    const title = t('documentPicker.space', { label })
    if (disabled) items.push({ id: prefix + 'space', kind: 'row', label: title, detail: spaces.items[current]?.name })
    else {
      items.push({ id: prefix + 'space', kind: 'select', label: title,
        selected: current === -1 ? 'none' : String(current), choices: [
          { id: 'none', label: t('documentPicker.chooseSpace'), run: () => chooseSpace('') },
          ...spaces.items.map((space, index) => ({ id: String(index), label: space.name,
            run: () => chooseSpace(space.id) })),
        ] })
      for (const item of footer(spaces)) items.push({ ...item, id: prefix + item.id })
    }
  }
  if (!spaceId) return items
  const loading = state(pages, t('documentPicker.loadError'), prefix + 'pages-')
  if (loading) items.push(...loading)
  else {
    const current = options.findIndex(page => page.id === selectedId)
    if (disabled) items.push({ id: prefix + 'document', kind: 'row', label, detail: options[current]?.title })
    else items.push({ id: prefix + 'document', kind: 'select', label, selected: current === -1 ? 'none' : String(current),
      choices: [
        { id: 'none', label: t(mode === 'folder' ? 'documentPicker.spaceRoot' : 'documentPicker.chooseFile'),
          run: () => props.onSelect({ spaceId }) },
        ...options.map((page, index) => ({ id: String(index), label: optionTitle(page),
          run: () => props.onSelect({ spaceId, page }) })),
      ] })
  }
  return items
}
