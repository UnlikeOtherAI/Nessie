import { useTranslation } from 'react-i18next'
import type { KnowledgePageSummary } from '@nessie/schemas'
import { useKnowledgePages } from '../../facades/knowledge/hooks'
import { ICONS } from '../primitives/icons'
import { QueryState } from './QueryState'

export type KnowledgeFolderTarget = { spaceId: string; parentPageId: string | null }
type FolderRoot = { spaceId: string; name: string }

const rowsFor = (pages: KnowledgePageSummary[]) => {
  const rows: Array<{ id: string; title: string; depth: number }> = []
  const byParent = new Map<string | null, KnowledgePageSummary[]>()
  for (const page of pages) {
    if (page.kind !== 'folder') continue
    const siblings = byParent.get(page.parentPageId ?? null) ?? []
    siblings.push(page)
    byParent.set(page.parentPageId ?? null, siblings)
  }
  const walk = (parent: string | null, depth: number) => {
    if (depth > 12) return
    for (const page of byParent.get(parent) ?? []) {
      rows.push({ id: page.id, title: page.title, depth })
      walk(page.id, depth + 1)
    }
  }
  walk(null, 1)
  return rows
}

/** The same writable folder tree for Move to and a chat file's Save to Docs. */
export const KnowledgeFolderPicker = ({
  roots, expanded, onExpand, target, onSelect, current, blocked, disabled = false,
}: {
  roots: readonly FolderRoot[]
  expanded: string | null
  onExpand: (spaceId: string | null) => void
  target: KnowledgeFolderTarget | null
  onSelect: (target: KnowledgeFolderTarget) => void
  current?: KnowledgeFolderTarget
  blocked?: (spaceId: string, pageId: string) => string | undefined
  disabled?: boolean
}) => {
  const { t } = useTranslation('knowledgeFinder')
  const { t: common } = useTranslation('common')
  const pages = useKnowledgePages(expanded ?? undefined)
  const Folder = ICONS.folder
  const row = (root: FolderRoot, parentPageId: string | null, title: string, depth: number) => {
    const isCurrent = current?.spaceId === root.spaceId && current.parentPageId === parentPageId
    const refusal = parentPageId ? blocked?.(root.spaceId, parentPageId) : undefined
    const off = disabled || isCurrent || Boolean(refusal)
    const picked = target?.spaceId === root.spaceId && target.parentPageId === parentPageId
    return <button aria-current={picked ? 'true' : undefined} aria-disabled={off || undefined}
      className={'flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-sm)] pr-2 text-left'
        + (off ? ' cursor-default text-[color:var(--tx3)]' : ' text-[color:var(--tx)] hover:bg-[color:var(--overlay)]')}
      data-move-target={parentPageId ?? root.spaceId}
      onClick={() => { if (!off) onSelect({ spaceId: root.spaceId, parentPageId }) }}
      style={{ paddingLeft: `${depth * 16 + (depth ? 44 : 0)}px` }} title={refusal} type="button">
      <Folder aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span className={'min-w-0 flex-1 truncate text-sm' + (picked ? ' font-semibold' : '')}>{title}</span>
      {isCurrent ? <span className="text-xs">{t('current')}</span> : null}
    </button>
  }
  return <ul className="max-h-[min(320px,45dvh)] overflow-y-auto" data-move-to-tree>
    {roots.map((root) => {
      const open = expanded === root.spaceId
      const Chevron = open ? ICONS.chevronDown : ICONS.chevronRight
      return <li key={root.spaceId}>
        <div className="flex items-center">
          <button aria-expanded={open} aria-label={t(open ? 'collapseNamed' : 'expandNamed', { name: root.name })}
            className="flex h-11 w-11 shrink-0 items-center justify-center text-[color:var(--tx3)]"
            disabled={disabled} onClick={() => onExpand(open ? null : root.spaceId)} type="button">
            <Chevron aria-hidden="true" className="h-3 w-3" />
          </button>
          {row(root, null, root.name, 0)}
        </div>
        {open ? <QueryState className="py-2 pl-11" errorLabel={common('attachment.docsFoldersFailed')}
          loadingLabel={t('loading')} query={{ ...pages, isLoading: pages.isLoading || pages.isPlaceholderData }}>
          {() => <ul>{rowsFor((pages.data ?? []).filter((page) => page.spaceId === expanded))
            .map((folder) => <li key={folder.id}>
            {row(root, folder.id, folder.title, folder.depth)}
          </li>)}</ul>}
        </QueryState> : null}
      </li>
    })}
  </ul>
}
