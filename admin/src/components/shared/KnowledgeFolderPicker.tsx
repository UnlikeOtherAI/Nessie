import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageSummary } from '@nessie/schemas'
import {
  destinationSection,
  type DestinationSection,
  type TransferDestination,
} from '../../facades/knowledge/folder-destinations'
import { useKnowledgePages } from '../../facades/knowledge/hooks'
import { agentDocumentsSpaceDisplayName } from '../../lib/document-name'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { Icon } from '../primitives/icons'
import { AgentAvatar } from './AgentAvatar'
import { ProjectAvatar } from './ProjectAvatar'
import { QueryState } from './QueryState'

export type KnowledgeFolderTarget = { spaceId: string; parentPageId: string | null }
type FolderRoot = Pick<TransferDestination, 'spaceId' | 'name' | 'role' | 'ownerAgentId' | 'projectName'
  | 'projectAvatarAttachmentId' | 'projectAvatarEmoji'>

// The Documents menu's sections and headings, in its order: My Documents
// stands under no heading, as it does there.
const SECTIONS: Array<{ id: DestinationSection; heading?: 'projects' | 'agents' | 'spaces' }> = [
  { id: 'personal' }, { heading: 'projects', id: 'projects' }, { heading: 'agents', id: 'agents' },
  { heading: 'spaces', id: 'spaces' },
]
// Deeper than any real tree; it only stops a corrupt parent chain from looping.
const MAX_DEPTH = 12
const PICTURE = 20

// The Documents menu's own default order, by name — numbers as numbers, case
// ignored — so a folder sits where the person last saw it there.
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const menuOrder = (left: KnowledgePageSummary, right: KnowledgePageSummary): number =>
  byName.compare(left.title, right.title) || left.position - right.position || left.id.localeCompare(right.id)

const foldersByParent = (pages: readonly KnowledgePageSummary[]) => {
  const children = new Map<string | null, KnowledgePageSummary[]>()
  const parents = new Map<string, string | null>()
  for (const page of pages) {
    if (page.kind !== 'folder') continue
    const parent = page.parentPageId ?? null
    children.set(parent, [...(children.get(parent) ?? []), page])
    parents.set(page.id, parent)
  }
  for (const siblings of children.values()) siblings.sort(menuOrder)
  return { children, parents }
}

/**
 * Where to put something in Documents, drawn the way the Documents menu draws
 * it: My Documents, then Projects, Agents and Spaces under their headings, each
 * with its own picture, and folders that open and close under them. Move to
 * and a chat file's Save to Docs both choose here.
 *
 * One root folder is open at a time, as in the menu: its folders are one
 * query, and fanning out a listing per root on open made the dialog slow for
 * the people with the most of them. The folders on the way to where the item
 * is now, and to the folder chosen, start open.
 */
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
  const { token } = useAuthSession()
  const pages = useKnowledgePages(expanded ?? undefined)
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const tree = useMemo(
    () => foldersByParent((pages.data ?? []).filter((page) => page.spaceId === expanded)),
    [expanded, pages.data],
  )

  // The folders above the current place and the chosen one start open, so
  // both are on screen without hunting.
  const onTheWay = useMemo(() => {
    const open = new Set<string>()
    for (const place of [current, target]) {
      if (!place || place.spaceId !== expanded) continue
      let walk = place.parentPageId ? tree.parents.get(place.parentPageId) ?? null : null
      while (walk && !open.has(walk)) {
        open.add(walk)
        walk = tree.parents.get(walk) ?? null
      }
    }
    return open
  }, [current, expanded, target, tree])
  const folderOpen = (id: string) => toggled[id] ?? onTheWay.has(id)

  const rootLabel = (root: FolderRoot): string => {
    switch (destinationSection(root)) {
      case 'personal': return t('myDocuments')
      case 'projects': return root.projectName ?? root.name
      case 'agents': return agentDocumentsSpaceDisplayName(root.name)
      case 'spaces': return root.name
    }
  }
  const rootPicture = (root: FolderRoot): ReactNode => {
    switch (destinationSection(root)) {
      case 'personal': return <Icon name="home" />
      case 'projects': return <ProjectAvatar avatarAttachmentId={root.projectAvatarAttachmentId}
        avatarEmoji={root.projectAvatarEmoji} size={PICTURE} token={token} />
      case 'agents': return <AgentAvatar agentId={root.ownerAgentId} size={PICTURE} token={token} />
      case 'spaces': return <Icon name="layers" />
    }
  }

  const row = (input: {
    root: FolderRoot
    parentPageId: string | null
    label: string
    picture: ReactNode
    depth: number
    open: boolean
    expandable: boolean
    onToggle: () => void
  }) => {
    const { root, parentPageId, label, depth, open, expandable, onToggle } = input
    const isCurrent = current?.spaceId === root.spaceId && current.parentPageId === parentPageId
    const refusal = parentPageId ? blocked?.(root.spaceId, parentPageId) : undefined
    const off = disabled || isCurrent || Boolean(refusal)
    const picked = target?.spaceId === root.spaceId && target.parentPageId === parentPageId
    return <div className={'flex min-w-0 items-center rounded-[var(--radius-sm)]'
      + (picked ? ' bg-[color:var(--accent-soft)]' : '')} style={{ paddingLeft: `${depth * 16}px` }}>
      <button aria-disabled={off || undefined} aria-pressed={picked}
        className={'flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-sm)] px-2 text-left'
          + (off ? ' cursor-default text-[color:var(--tx3)]' : ' text-[color:var(--tx)] hover:bg-[color:var(--overlay)]')}
        data-move-target={parentPageId ?? root.spaceId}
        onClick={() => {
          if (!off) onSelect({ spaceId: root.spaceId, parentPageId })
          // Choosing a folder shows what is inside it; only the chevron closes.
          if (expandable && !open && !disabled) onToggle()
        }}
        title={refusal} type="button">
        <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center">
          {input.picture}
        </span>
        <span className={'min-w-0 flex-1 truncate text-sm' + (depth === 0 || picked ? ' font-semibold' : '')}>
          {label}
        </span>
        {isCurrent ? <span className="shrink-0 text-xs">{t('current')}</span> : null}
      </button>
      {expandable ? (
        <button aria-expanded={open} aria-label={t(open ? 'collapseNamed' : 'expandNamed', { name: label })}
          className="flex h-11 w-11 shrink-0 items-center justify-center text-[color:var(--tx3)]"
          disabled={disabled} onClick={onToggle} type="button">
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size="xs" />
        </button>
      ) : <span aria-hidden="true" className="w-11 shrink-0" />}
    </div>
  }

  const folders = (root: FolderRoot, parent: string | null, depth: number): ReactNode => {
    const rows = tree.children.get(parent) ?? []
    if (rows.length === 0 || depth > MAX_DEPTH) return null
    return <ul>{rows.map((folder) => {
      const expandable = (tree.children.get(folder.id)?.length ?? 0) > 0
      const open = expandable && folderOpen(folder.id)
      return <li key={folder.id}>
        {row({
          depth, expandable, label: folder.title, open, parentPageId: folder.id, picture: <Icon name="folder" />, root,
          onToggle: () => setToggled((previous) => ({ ...previous, [folder.id]: !open })),
        })}
        {open ? folders(root, folder.id, depth + 1) : null}
      </li>
    })}</ul>
  }

  return <div className="max-h-[min(360px,50dvh)] overflow-y-auto" data-move-to-tree>
    {SECTIONS.map((section) => {
      const listed = roots.filter((root) => destinationSection(root) === section.id)
      if (listed.length === 0) return null
      return <section aria-label={section.heading ? t(section.heading) : undefined} key={section.id}>
        {section.heading ? (
          <h3 className="px-2 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
            {t(section.heading)}
          </h3>
        ) : null}
        <ul>{listed.map((root) => {
          const open = expanded === root.spaceId
          return <li key={root.spaceId}>
            {row({
              depth: 0, expandable: true, label: rootLabel(root), open, parentPageId: null,
              picture: rootPicture(root), root,
              onToggle: () => onExpand(open ? null : root.spaceId),
            })}
            {open ? <QueryState className="py-2 pl-9" errorLabel={common('attachment.docsFoldersFailed')}
              loadingLabel={t('loading')} query={{ ...pages, isLoading: pages.isLoading || pages.isPlaceholderData }}>
              {() => folders(root, null, 1)}
            </QueryState> : null}
          </li>
        })}</ul>
      </section>
    })}
  </div>
}
