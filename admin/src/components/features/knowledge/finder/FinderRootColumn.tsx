import { Fragment } from 'react'
import { KNOWLEDGE_ICONS } from '../knowledge-icons'
import { useTranslation } from 'react-i18next'
import type { KnowledgeRoot, KnowledgeRootSpace } from '@nessie/schemas'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useProductSurfaces } from '../../../../facades/integrations/useProductSurfaces'
import { prewarmRowHandlers, usePrewarm } from '../../../../navigation/prewarm'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { ProjectAvatar } from '../../../shared/ProjectAvatar'
import { Pill } from '../../../primitives/Pill'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { QueryState } from '../../../shared/QueryState'
import { RowList, type RowDragHandlers } from '../../../shared/RowList'
import { Skeleton } from '../../../primitives/Skeleton'
import { FinderRow } from './FinderRow'
import { TablesIcon } from '../../tables/TablesIcon'
import { TABLES_PATH } from '../../tables/paths'
import { useTablesEnabled } from '../../tables/useTablesEnabled'
import { agentDocumentsSpaceDisplayName } from '../../../../lib/document-name'
import type {
  FinderBackgroundMenuProps,
  FinderRowMenuProps,
} from './FinderContextMenus'

/**
 * The root column (browser-ui.md §3): the first column of the browser, and
 * what replaced the navy `KnowledgeSidebarNav`.
 *
 * Latest, Shared with me, My Documents, Tables, projects and one Agents
 * doorway form the first group; shared folders and product views follow as separate groups.
 * A group with nothing in it omits itself *and* its separator — an empty
 * group with a rule over it is a heading for nothing.
 */

export type FinderRootRow =
  | { kind: 'agents'; id: 'virtual:agents' }
  | { kind: 'latest'; id: 'virtual:latest' }
  | { kind: 'shared-with-me'; id: 'virtual:shared'; count: number }
  /** The team's tables: a page of Docs of its own, not a folder (docs/standards/team-tables.md). */
  | { kind: 'tables'; id: 'virtual:tables' }
  | { kind: 'space'; id: string; space: KnowledgeRootSpace; role: 'personal' | 'project' | 'agent' | 'shared' }
  | {
      kind: 'product-view'
      id: string
      view: string
      label: string
      product: string
      /** The manifest's glyph is a character (an emoji), not an icon name. */
      glyph?: string
  }

export type FinderRootGroup = {
  /**
   * A named section (today only Agents) draws its label as the group's first
   * `<li>`; the rest are headed by their hairline alone, because a group of
   * two rows with a title over it is mostly title.
   */
  label?: string
  rows: FinderRootRow[]
}

/** The order the overview's root model fixes, as data the column just draws. */
export const finderRootGroups = (
  root: KnowledgeRoot | undefined,
  { tables = false }: { tables?: boolean } = {},
): FinderRootGroup[] => {
  if (!root) return []
  // One continuous first group: the hairline that used to split "Shared with
  // me" from "My Documents" separated a person from their own folders, which
  // read as two sections where there is one.
  const mine: FinderRootRow[] = [
    { id: 'virtual:latest', kind: 'latest' },
    { count: root.sharedWithMeCount, id: 'virtual:shared', kind: 'shared-with-me' },
    { id: root.myDocuments.spaceId, kind: 'space', role: 'personal', space: root.myDocuments },
    // Absent where the deployment has Tables off (`features.tables`).
    ...(tables ? [{ id: 'virtual:tables', kind: 'tables' } satisfies FinderRootRow] : []),
    ...root.projects.map((project): FinderRootRow => ({
      id: project.space.spaceId,
      kind: 'space',
      role: 'project',
      space: project.space,
    })),
    { id: 'virtual:agents', kind: 'agents' },
  ]
  const shared: FinderRootRow[] = root.shared.map((space) => ({
      id: space.spaceId,
      kind: 'space',
      role: 'shared',
      space,
    }))
  return [{ rows: mine }, { rows: shared }]
}

type FinderRootColumnProps = {
  activeRowId?: string
  columnActive: boolean
  focusedRowId?: string
  /** "New space…" and Refresh, off the column's empty background. */
  backgroundProps?: FinderBackgroundMenuProps
  /**
   * A root folder is the far side of a cross-space move or copy, and the root
   * column is one of only two places one appears (the other is a project tab's
   * sibling-space rows). Without these a drag onto "My Documents" lands on
   * nothing and the move-or-copy prompt is unreachable — Rule zero's defect
   * for the whole transfer feature.
   *
   * `dropHandlersForSpace(spaceId)` is `useFinderDrag`'s
   * `dropHandlersFor(spaceId, { kind: 'folder', parentPageId: null, spaceId })`;
   * `dropTargetId` is its `dropTargetKey`.
   */
  dropHandlersForSpace?: (spaceId: string) => RowDragHandlers
  dropTargetId?: string | null
  onOpen: (row: FinderRootRow) => void
  /** `useFinderMenus().rowProps`, spread on each row. */
  rowProps?: (row: FinderRootRow) => FinderRowMenuProps
  query: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  root?: KnowledgeRoot
}

// A list item, because it sits between `<li>` rows: a `<div>` there is
// invalid inside a `<ul>` and browsers reparent it, which moves the rule.
const Separator = () => <li aria-hidden="true" className="finder-separator" role="separator" />

export const FinderRootColumn = ({
  activeRowId,
  backgroundProps,
  columnActive,
  dropHandlersForSpace,
  dropTargetId,
  focusedRowId,
  onOpen,
  query,
  root,
  rowProps,
}: FinderRootColumnProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const { token } = useAuthSession()
  const { documentsSections } = useProductSurfaces()
  const prewarm = usePrewarm()
  const tables = useTablesEnabled()

  const groups = finderRootGroups(root, { tables })
  // Dashboards is deliberately absent. It carried an interim row here while
  // its only doorway was the navy sidebar this redesign deleted; it is now a
  // project section (`/projects/:projectId/dashboards`) and the global
  // `/dashboards` route no longer exists, so a row here would be a doorway to
  // a 404 — the opposite of the rule it was added for.
  const links: FinderRootRow[] = [
    ...documentsSections.map((section): FinderRootRow => ({
      glyph: section.iconGlyph,
      id: `view:${section.view}`,
      kind: 'product-view',
      label: section.label,
      product: section.productName,
      view: section.view,
    })),
  ]
  const rendered = [...groups, { rows: links }].filter((group) => group.rows.length > 0)
  const firstId = rendered[0]?.rows[0]?.id

  // Where a row goes, so the fetch starts on the press rather than on the
  // landing: an unwarmed row is a screen that arrives empty after the slide.
  const destination = (row: FinderRootRow): string | null => {
    switch (row.kind) {
      case 'agents': return '/knowledge-base/agents'
      case 'latest': return '/knowledge-base/latest'
      case 'shared-with-me': return '/knowledge-base/shared-with-me'
      case 'tables': return TABLES_PATH
      case 'space': return `/knowledge-base/spaces/${encodeURIComponent(row.space.spaceId)}`
      case 'product-view': return `/knowledge-base/views/${encodeURIComponent(row.view)}`
      default: return null
    }
  }

  const renderRow = (row: FinderRootRow) => {
    const selected = activeRowId === row.id
    const to = destination(row)
    // Only a real root folder can receive a transfer. Latest and Shared with
    // me are listings the server computes and Dashboards is a link: a drop on
    // any of them has no destination to write to.
    const droppableSpaceId = row.kind === 'space' ? row.space.spaceId : null
    const shared = {
      chevron: true,
      columnActive,
      ...(droppableSpaceId && dropHandlersForSpace
        ? {
          dragHandlers: dropHandlersForSpace(droppableSpaceId),
          dropTarget: dropTargetId === droppableSpaceId,
        }
        : {}),
      id: row.id,
      ...(rowProps ? rowProps(row) : {}),
      onOpen: () => onOpen(row),
      prewarm: to ? prewarmRowHandlers(prewarm, to) : undefined,
      selected,
      // Roving tabindex: one row per column is tabbable, so Tab leaves the
      // column instead of walking every file in it.
      tabIndex: (focusedRowId ?? activeRowId ?? firstId) === row.id ? 0 : -1,
      variant: 'root' as const,
    }

    switch (row.kind) {
      case 'agents':
        return (
          <FinderRow
            {...shared}
            icon={KNOWLEDGE_ICONS.bot}
            iconTone="--tx3"
            key={row.id}
            kind="virtual"
            title={t('agents')}
          />
        )
      case 'latest':
        return (
          <FinderRow
            {...shared}
            ariaLabel={t('latestDocuments')}
            icon={KNOWLEDGE_ICONS.history}
            iconTone="--tx3"
            key={row.id}
            kind="virtual"
            title={t('latest')}
          />
        )
      case 'shared-with-me':
        return (
          <FinderRow
            {...shared}
            icon={KNOWLEDGE_ICONS.share}
            iconTone="--tx3"
            key={row.id}
            kind="virtual"
            title={t('sharedWithMe')}
            trailing={row.count > 0
              ? <Pill size="sm" tone="accent">{row.count}</Pill>
              : undefined}
          />
        )
      case 'tables':
        return (
          <FinderRow
            {...shared}
            key={row.id}
            kind="virtual"
            leading={<TablesIcon className="h-4 w-4 text-[color:var(--tx3)]" />}
            title={t('tables')}
          />
        )
      case 'space': {
        const { space } = row
        if (row.role === 'personal') {
          return (
            <FinderRow
              {...shared}
              icon={KNOWLEDGE_ICONS.home}
              iconTone="--tx3"
              key={row.id}
              kind="space"
              title={t('myDocuments')}
            />
          )
        }
        if (row.role === 'project') {
          return (
            <FinderRow
              {...shared}
              key={row.id}
              kind="space"
              // One identity tile, never a folder glyph standing in for a
              // project that already has a picture.
              leading={(
                <ProjectAvatar
                  avatarAttachmentId={space.projectAvatarAttachmentId}
                  avatarEmoji={space.projectAvatarEmoji}
                  size={16}
                  token={token}
                />
              )}
              title={space.projectName ?? space.name}
            />
          )
        }
        if (row.role === 'agent') {
          return (
            <FinderRow
              {...shared}
              key={row.id}
              kind="space"
              leading={space.ownerAgentId
                ? <AgentAvatar agentId={space.ownerAgentId} size={20} token={token} />
                : undefined}
              locked={space.writeRestricted}
              // The " — Documents" suffix the space is named with is furniture
              // under a label that already says Agents.
              title={agentDocumentsSpaceDisplayName(space.name)}
            />
          )
        }
        return (
          <FinderRow
            {...shared}
            icon={KNOWLEDGE_ICONS.layers}
            iconTone="--tx3"
            key={row.id}
            kind="space"
            locked={space.writeRestricted}
            subtitle={space.projectName ?? undefined}
            title={space.name}
          />
        )
      }
      case 'product-view':
        return (
          <FinderRow
            {...shared}
            icon={row.glyph ? undefined : KNOWLEDGE_ICONS.book}
            iconTone="--tx2"
            key={row.id}
            kind="link"
            leading={row.glyph
              ? (
                <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center text-sm">
                  {row.glyph}
                </span>
              )
              : undefined}
            subtitle={row.product}
            title={row.label}
          />
        )
    }
  }

  return (
    <div className="h-full" {...backgroundProps}>
      <QueryState
        className="py-6"
        errorLabel={t('loadError')}
        loadingLabel={t('loading')}
        query={query}
      >
        {() =>
          root === undefined ? (
            <Skeleton count={5} variant="list" />
          ) : (
            <RowList label={t('browse')} role="listbox" variant="finder">
              {rendered.map((group, index) => (
                <Fragment key={index}>
                  {index > 0 ? <Separator /> : null}
                  {group.label
                    ? (
                      // A list item, for the same reason the Separator is one:
                      // a <div> between <li> rows is invalid inside a <ul> and
                      // browsers reparent it, which moves the label. Not
                      // aria-hidden: "Agents" is a real name, not decoration.
                      <li className="finder-section-label" role="presentation">
                        <SectionLabel as="span" size="2xs">{group.label}</SectionLabel>
                      </li>
                    )
                    : null}
                  {group.rows.map(renderRow)}
                </Fragment>
              ))}
            </RowList>
          )
        }
      </QueryState>
    </div>
  )
}
