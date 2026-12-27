import type { KnowledgeAccessSummary, KnowledgeItemInfo } from '@nessie/schemas'
import type { KnowledgePageRecord, KnowledgeSpaceRecord } from '../../../../facades/knowledge/hooks'
import type { ContextMenuItem } from '../../../overlays/ContextMenu'
import { ICONS, type IconName } from '../../../primitives/icons'
import type { SidebarMenuAction } from '../../../shared/sidebar-menu/model'
import type { FinderMenuActiveTarget } from './finder-menu-target'
import { sharingSurfaceFor } from './finder-menu'
import type { FinderDialogState } from './finder-menu-types'

/** Both the row menu and Get Info must name the item that opened them. */
export const finderSharingDialog = ({ access, page, projectName, spaceId }: {
  access: KnowledgeAccessSummary
  page?: Pick<KnowledgePageRecord, 'id' | 'kind' | 'title'>
  projectName?: string | null
  spaceId?: string
}): Extract<FinderDialogState, { kind: 'share' | 'readout' }> => {
  if (page && sharingSurfaceFor(access.mode, access.mode === 'personal' && access.canShare) === 'grant') {
    return { kind: 'share', pageId: page.id, spaceId, subjectKind: page.kind, title: page.title }
  }
  return { access, kind: 'readout', pageId: page?.id, title: page?.title, subjectKind: page?.kind, projectName, spaceId }
}

export const sharingDialogForInfo = (info: KnowledgeItemInfo) => finderSharingDialog({
  access: info.access, projectName: info.home.projectName, spaceId: info.home.spaceId,
  page: info.target === 'page' && info.kind !== 'space'
    ? { id: info.id, kind: info.kind, title: info.title } : undefined,
})

/**
 * The small, testable facts the menus need about what they are acting on —
 * the one that matters being which kind of container an item is in. What a
 * delete asks is `delete-confirmation.ts`.
 *
 * They are pure and they are here rather than in the hook because each one is
 * a decision rather than a rendering: whether "Sharing…" can grant at all
 * follows from `spaceAccessSummary` alone.
 */

/**
 * What kind of audience an item's container has. There is deliberately no
 * `KnowledgeSpace.kind` column, so this reads the two metadata flags and the
 * owner agent exactly as the server's own home-line derivation does — a third
 * spelling of the same fact is how "personal" and "project" drift apart.
 *
 * `ownPersonal` is handed in rather than re-derived: only the caller knows who
 * is signed in, and "my own documents" is the whole grant condition.
 */
export const spaceAccessSummary = (
  space: KnowledgeSpaceRecord,
  ownPersonal: boolean,
): KnowledgeAccessSummary => {
  if (space.metadata?.personal === true && ownPersonal) {
    return { canShare: true, mode: 'personal', shareCount: 0 }
  }
  if (space.metadata?.projectDocuments === true) {
    return {
      memberCount: 0,
      mode: 'project',
      projectId: space.projectId,
      // The space is named after the project it documents, so the row's own
      // name is the project's name until the read-out's own fetch says better.
      projectName: space.name,
    }
  }
  if (space.ownerAgentId) {
    return {
      agentId: space.ownerAgentId,
      agentName: space.name.replace(/\s+—\s+Documents$/u, ''),
      memberUserCount: space.memberUserIds.length,
      mode: 'agent',
    }
  }
  return {
    canManageAccess: space.canManageAccess,
    memberAgentCount: space.memberAgentIds.length,
    memberUserCount: space.memberUserIds.length,
    mode: 'space',
    spaceId: space.id,
    spaceName: space.name,
    visibility: space.visibility,
    writeRestricted: space.writeRestricted,
  }
}

export const resolveFinderSpaceTarget = (
  target: FinderMenuActiveTarget | null,
  space: KnowledgeSpaceRecord | null | undefined,
  ownPersonal: boolean,
) => {
  const rootSpace = target?.kind === 'root' && target.row.kind === 'space' ? target.row : null
  if (rootSpace && rootSpace.space.spaceId !== space?.id) {
    return {
      spaceId: rootSpace.space.spaceId,
      name: rootSpace.space.name,
      projectId: rootSpace.space.projectId,
      canWrite: rootSpace.space.canWrite,
      canManageAccess: rootSpace.space.canManageAccess,
      personal: rootSpace.role === 'personal',
      rootSpace,
    }
  }
  return space
    ? {
      spaceId: space.id,
      name: space.name,
      projectId: space.projectId,
      canWrite: space.canWrite,
      canManageAccess: space.canManageAccess,
      personal: ownPersonal,
      record: space,
    }
    : null
}

/** Resolves the effective access summary for the clicked Finder target or current space. */
export const finderTargetAccessSummary = (
  target: FinderMenuActiveTarget | null,
  space: KnowledgeSpaceRecord | null | undefined,
  ownPersonal: boolean,
): KnowledgeAccessSummary | null => {
  if (target?.kind === 'virtual' && target.row.access) {
    return {
      access: target.row.access,
      mode: 'shared_to_me',
      sharedByUserId: target.row.sharedByUserId ?? '',
    }
  }
  const targetSpace = resolveFinderSpaceTarget(target, space, ownPersonal)
  if (!targetSpace) return null
  if ('record' in targetSpace && targetSpace.record) {
    return spaceAccessSummary(targetSpace.record, targetSpace.personal)
  }
  const { rootSpace } = targetSpace
  if (!rootSpace) return null
  if (rootSpace.role === 'personal') return { canShare: true, mode: 'personal', shareCount: 0 }
  if (rootSpace.role === 'project') {
    return {
      memberCount: 0,
      mode: 'project',
      projectId: rootSpace.space.projectId,
      projectName: rootSpace.space.projectName ?? rootSpace.space.name,
    }
  }
  if (rootSpace.role === 'agent' && rootSpace.space.ownerAgentId) {
    return {
      agentId: rootSpace.space.ownerAgentId,
      agentName: rootSpace.space.name.replace(/\s+—\s+Documents$/u, ''),
      memberUserCount: 0,
      mode: 'agent',
    }
  }
  return {
    canManageAccess: rootSpace.space.canManageAccess,
    memberAgentCount: 0,
    memberUserCount: 0,
    mode: 'space',
    spaceId: rootSpace.space.spaceId,
    spaceName: rootSpace.space.name,
    visibility: rootSpace.space.visibility,
    writeRestricted: rootSpace.space.writeRestricted,
  }
}

const lucideNames = new Map(Object.entries(ICONS).map(([name, component]) => [component, name]))

const entryIconName = (
  entry: Extract<ContextMenuItem, { kind: 'item' } | { kind: 'radio' } | { kind: 'submenu' }>,
): IconName => {
  if ('iconName' in entry && entry.iconName) return entry.iconName
  if (entry.kind === 'item') {
    if (entry.outlineIcon) {
      const match = lucideNames.get(entry.outlineIcon as never)
      if (match) return match as IconName
    }
  }
  return 'ellipsis'
}

/** Converts Finder context menu items into native sidebar-menu actions, preserving submenus. */
export const contextMenuToSidebarActions = (
  menuItems: readonly ContextMenuItem[],
): SidebarMenuAction[] => {
  const convert = (entry: ContextMenuItem): SidebarMenuAction | null => {
    if (entry.kind === 'separator' || entry.kind === 'heading') return null
    if (entry.kind === 'submenu') {
      const subItems = entry.items.map(convert).filter((value): value is SidebarMenuAction => value !== null)
      if (!subItems.length) return null
      return {
        id: entry.id,
        label: entry.label,
        icon: entryIconName(entry),
        items: subItems,
        onPress: () => undefined,
      }
    }
    return {
      id: entry.id,
      label: entry.label,
      icon: entryIconName(entry),
      disabled: entry.kind === 'item' ? entry.disabled : false,
      tone: entry.kind === 'item' && entry.destructive ? 'danger' : 'default',
      onPress: entry.onSelect,
    }
  }
  return menuItems.map(convert).filter((value): value is SidebarMenuAction => value !== null)
}
