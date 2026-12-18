import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { label, number, record, records, string as text, type ChatRecord } from '../conversation-model'
import type { ChatSession } from '../session'
import { colors, workspaceDivider, WorkspaceIconButton, WorkspaceStatus } from '../WorkspacePrimitives'
import { ChannelRowAvatar } from '../ChatAvatar'
import { byId, roomAgent, roomPerson, urlId, type Directory } from '../workspace-data'
import { hapticLight } from './mailAttachmentBridge'
import { buildMailAccountPath, buildMailAccountSettingsPath, stripAddressQuery } from './mailRoutes'
import { mailText } from './mailStrings'
import type { ConnectedMailFolder, ConnectedMailFolderRole, ConnectedMailSource } from './mailTypes'
import { useChannelsInboxData } from './useChannelsInboxData'

export { useChannelsInboxData, type ChannelsInboxMarkReadScope } from './useChannelsInboxData'

type IconName = React.ComponentProps<typeof MaterialIcons>['name']

const folderIcon: Record<ConnectedMailFolderRole, IconName> = {
  inbox: 'inbox',
  flagged: 'flag',
  drafts: 'drafts',
  sent: 'send',
  archive: 'archive',
  junk: 'report-gmailerrorred',
  trash: 'delete-outline',
  custom: 'folder-open',
}

function folderLabel(folder: ConnectedMailFolder, palette: Record<string, string>): string {
  const map: Partial<Record<ConnectedMailFolderRole, string>> = {
    inbox: 'Inbox', flagged: 'Flagged', drafts: 'Drafts', sent: 'Sent',
    archive: 'Archive', junk: 'Junk', trash: 'Trash',
  }
  const key = map[folder.role]
  return key ? mailText(palette, key) : folder.name
}

function providerGlyph(source: ConnectedMailSource): string {
  if (source === 'gmail') return 'G'
  if (source === 'microsoft') return 'M'
  return '@'
}

type MenuRowItem =
  | {
      kind: 'header'; id: string; title: string; unread: number; expanded: boolean
      actionIcon?: IconName; actionLabel?: string; onAction?: () => void
    }
  | {
      kind: 'row'; id: string; depth: number; title: string; subtitle?: string; glyph?: string
      icon?: IconName; unread?: number; selected?: boolean; personal?: boolean; warning?: string
      expanded?: boolean; onToggle?: () => void; onPress: () => void; onMarkRead?: () => void
      channel?: ChatRecord; onReconnect?: () => void
    }
  | { kind: 'note'; id: string; depth: number; title: string }

export function AndroidChannelsInboxMenu({
  api, directory, palette, activePath, onNavigate, onCreate,
}: {
  api: ChatSession; directory: Directory; palette: Record<string, string>
  activePath?: string; onNavigate: (path: string) => void
  onCreate?: (kind: 'project' | 'channel' | 'message') => void
}) {
  const t = useCallback((key: string, ...args: Array<string | number>) => mailText(palette, key, ...args), [palette])
  const theme = colors(palette)
  const clearance = Math.max(0, Number(palette.clearance) || 0)
  const {
    accounts, summary, unread, foldersByAccount, loadingFolders, refreshing, problem,
    refresh, loadFolders, markScopeRead,
  } = useChannelsInboxData(api, true)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedItems, setExpandedItems] = useState<ReadonlySet<string>>(() => new Set())
  const [projectsList, setProjectsList] = useState<ChatRecord[]>([])

  useEffect(() => {
    let alive = true
    void api.get('/api/v1/tasks/projects').then(raw => {
      if (alive) setProjectsList(records(raw))
    }).catch(() => undefined)
    return () => { alive = false }
  }, [api])

  const toggleGroup = (id: string) => {
    setCollapsed(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleExpanded = (id: string, onExpand?: () => void) => {
    setExpandedItems(current => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
        onExpand?.()
      }
      return next
    })
  }

  const rows = useMemo<MenuRowItem[]>(() => {
    const items: MenuRowItem[] = []
    const currentPath = stripAddressQuery(activePath ?? '')
    const readable = accounts.filter(acc => acc.canRead)
    const summaryById = new Map(summary.accounts.map(item => [`${item.source}:${item.accountId}`, item]))
    const totalMailUnread = readable.reduce((sum, acc) => {
      return sum + (summaryById.get(`${acc.source}:${acc.id}`)?.unreadCount ?? 0)
    }, 0)
    const totalInboxUnread = totalMailUnread + unread.threadsUnreadTotal
      + unread.projectsUnreadTotal + unread.directUnreadTotal + unread.sharedUnreadTotal
    const inboxExpanded = !collapsed.has('inbox')

    items.push({
      kind: 'header', id: 'inbox', title: t('Inbox'), unread: totalInboxUnread, expanded: inboxExpanded,
      actionIcon: 'edit', actionLabel: t('New email'), onAction: () => onNavigate('/channels/inbox/compose'),
    })

    if (inboxExpanded) {
      if (readable.length >= 2) {
        items.push({
          kind: 'row', id: 'inbox:all', depth: 1, title: t('All Inboxes'), icon: 'all-inbox',
          unread: totalMailUnread, selected: currentPath === '/channels/inbox/all',
          onPress: () => onNavigate('/channels/inbox/all'),
        })
      }
      if (accounts.length === 0) {
        items.push({
          kind: 'row', id: 'inbox:connect', depth: 1, title: t('Connect email'),
          subtitle: t('Connect a mailbox in Settings to read and send email here.'),
          icon: 'mail-outline', onPress: () => onNavigate('/settings/accounts'),
        })
      }
      for (const acc of accounts) {
        const key = `${acc.source}:${acc.id}`
        const sumItem = summaryById.get(key)
        const accExpanded = expandedItems.has(`mail:${key}`)
        const accPath = buildMailAccountPath(acc.source, acc.id)
        const needsReauth = acc.status === 'needs_reauthorization' || sumItem?.status === 'needs_reauthorization'
        const warning = needsReauth
          ? t('Needs sign-in')
          : sumItem?.status === 'degraded' ? t('Connection degraded') : undefined
        const settingsPath = buildMailAccountSettingsPath(acc.source, acc.id, acc.scope)
        items.push({
          kind: 'row', id: `mail:${key}`, depth: 1,
          title: acc.label || acc.address,
          subtitle: acc.label && acc.address && acc.label !== acc.address ? acc.address : undefined,
          glyph: providerGlyph(acc.source),
          unread: sumItem?.unreadCount ?? 0,
          personal: acc.scope === 'personal',
          warning,
          selected: currentPath === stripAddressQuery(accPath),
          expanded: accExpanded,
          onToggle: () => toggleExpanded(`mail:${key}`, () => { void loadFolders(acc.source, acc.id) }),
          onPress: () => onNavigate(accPath),
          onReconnect: needsReauth ? () => onNavigate(settingsPath) : undefined,
        })
        if (accExpanded) {
          const folders = foldersByAccount[key] ?? []
          if (loadingFolders[key] && !folders.length) {
            items.push({ kind: 'note', id: `mail:${key}:loading`, depth: 2, title: 'â€¦' })
          } else {
            for (const folder of folders.filter(f => f.selectable)) {
              const folderPath = buildMailAccountPath(acc.source, acc.id, folder.id)
              items.push({
                kind: 'row', id: `mail:${key}:folder:${folder.id}`, depth: 2,
                title: folderLabel(folder, palette), icon: folderIcon[folder.role],
                unread: folder.unreadCount,
                onPress: () => onNavigate(folderPath),
              })
            }
          }
        }
      }

      // Threads is always visible inside INBOX (clickable at 0)
      items.push({
        kind: 'row', id: 'inbox:threads', depth: 1, title: t('Threads'), icon: 'forum',
        unread: unread.threadsUnreadTotal, selected: currentPath === '/channels/inbox/threads',
        onPress: () => onNavigate('/channels/inbox/threads'),
        onMarkRead: unread.threadsUnreadTotal > 0 ? () => { void markScopeRead({ scope: 'threads' }) } : undefined,
      })

      // Dynamic unread Projects rows (hidden at 0 unread)
      for (const proj of unread.projects.filter(p => p.unreadCount > 0)) {
        const projKey = `inbox:project:${proj.projectId}`
        const projExpanded = expandedItems.has(projKey)
        items.push({
          kind: 'row', id: projKey, depth: 1, title: proj.name,
          glyph: proj.icon || undefined, icon: proj.icon ? undefined : 'folder-open',
          unread: proj.unreadCount,
          selected: currentPath === `/channels/inbox/projects/${proj.projectId}`,
          expanded: projExpanded,
          onToggle: () => toggleExpanded(projKey),
          onPress: () => onNavigate(`/channels/inbox/projects/${proj.projectId}`),
          onMarkRead: () => { void markScopeRead({ scope: 'project', projectId: proj.projectId }) },
        })
        if (projExpanded) {
          for (const ch of proj.channels) {
            items.push({
              kind: 'row', id: `${projKey}:${ch.channelId}`, depth: 2, title: ch.label,
              subtitle: ch.preview, icon: 'tag', unread: ch.unreadCount,
              onPress: () => onNavigate(ch.href),
              onMarkRead: () => { void markScopeRead({ scope: 'channel', channelId: ch.channelId }) },
            })
          }
        }
      }

      // Dynamic unread Direct row (hidden at 0 unread)
      if (unread.directUnreadTotal > 0) {
        const directExpanded = expandedItems.has('inbox:direct')
        items.push({
          kind: 'row', id: 'inbox:direct', depth: 1, title: t('Direct'), icon: 'chat-bubble-outline',
          unread: unread.directUnreadTotal, selected: currentPath === '/channels/inbox/direct',
          expanded: directExpanded,
          onToggle: () => toggleExpanded('inbox:direct'),
          onPress: () => onNavigate('/channels/inbox/direct'),
          onMarkRead: () => { void markScopeRead({ scope: 'direct' }) },
        })
        if (directExpanded) {
          for (const ch of unread.direct) {
            items.push({
              kind: 'row', id: `inbox:direct:${ch.channelId}`, depth: 2, title: ch.label,
              subtitle: ch.preview, icon: 'person-outline', unread: ch.unreadCount,
              onPress: () => onNavigate(ch.href),
              onMarkRead: () => { void markScopeRead({ scope: 'channel', channelId: ch.channelId }) },
            })
          }
        }
      }

      // Dynamic unread Shared row (hidden at 0 unread)
      if (unread.sharedUnreadTotal > 0) {
        const sharedExpanded = expandedItems.has('inbox:shared')
        items.push({
          kind: 'row', id: 'inbox:shared', depth: 1, title: t('Shared'), icon: 'tag',
          unread: unread.sharedUnreadTotal, selected: currentPath === '/channels/inbox/shared',
          expanded: sharedExpanded,
          onToggle: () => toggleExpanded('inbox:shared'),
          onPress: () => onNavigate('/channels/inbox/shared'),
          onMarkRead: () => { void markScopeRead({ scope: 'shared' }) },
        })
        if (sharedExpanded) {
          for (const ch of unread.shared) {
            items.push({
              kind: 'row', id: `inbox:shared:${ch.channelId}`, depth: 2, title: ch.label,
              subtitle: ch.preview, icon: 'tag', unread: ch.unreadCount,
              onPress: () => onNavigate(ch.href),
              onMarkRead: () => { void markScopeRead({ scope: 'channel', channelId: ch.channelId }) },
            })
          }
        }
      }
    }

    // Starred section (preferences.starred)
    const starredRefs = records(record(record(directory.me.user).preferences).starred)
    if (starredRefs.length > 0) {
      const starredRows: MenuRowItem[] = []
      for (const entry of starredRefs) {
        const kind = text(entry.type)
        const targetId = byId(entry)
        if (!targetId) continue
        if (kind === 'channel') {
          const ch = directory.channels.find(c => byId(c) === targetId)
          if (ch) {
            starredRows.push({
              kind: 'row', id: `starred:ch:${targetId}`, depth: 1, title: label(ch),
              icon: ch.type === 'dm' ? 'chat-bubble-outline' : 'tag', unread: number(ch.unreadCount),
              selected: currentPath === `/channels/${targetId}`,
              onPress: () => onNavigate('/channels/' + urlId(targetId)),
            })
          }
        } else if (kind === 'project') {
          const proj = projectsList.find(p => byId(p) === targetId)
          if (proj) {
            starredRows.push({
              kind: 'row', id: `starred:proj:${targetId}`, depth: 1, title: label(proj),
              glyph: text(proj.avatarEmoji) || undefined, icon: text(proj.avatarEmoji) ? undefined : 'folder',
              onPress: () => onNavigate(`/channels/inbox/projects/${urlId(targetId)}`),
            })
          }
        }
      }
      if (starredRows.length > 0) {
        const starredExpanded = !collapsed.has('starred')
        const starredUnread = starredRows.reduce(
          (sum, row) => sum + (row.kind === 'row' ? (row.unread ?? 0) : 0), 0,
        )
        items.push({
          kind: 'header', id: 'starred', title: t('Starred'), unread: starredUnread, expanded: starredExpanded,
        })
        if (starredExpanded) items.push(...starredRows)
      }
    }

    // Projects section
    const projectsExpanded = !collapsed.has('projects')
    const rooms = directory.channels.filter(c => c.type !== 'dm' && c.scope !== 'clients')
    const standalone = rooms.filter(c => c.scope === 'standalone')
    const projectRooms = rooms.filter(c => c.scope !== 'standalone' && text(c.projectId))
    const projectTotalUnread = projectRooms.reduce((s, c) => s + number(c.unreadCount), 0)
    items.push({
      kind: 'header', id: 'projects', title: t('Projects'), unread: projectTotalUnread, expanded: projectsExpanded,
      actionIcon: onCreate ? 'add' : undefined, actionLabel: onCreate ? t('New project') : undefined,
      onAction: onCreate ? () => onCreate('project') : undefined,
    })
    if (projectsExpanded) {
      for (const proj of projectsList) {
        const pid = byId(proj)
        const pKey = `dir:project:${pid}`
        const pExpanded = expandedItems.has(pKey)
        const pRooms = projectRooms.filter(c => text(c.projectId) === pid)
        items.push({
          kind: 'row', id: pKey, depth: 1, title: label(proj),
          glyph: text(proj.avatarEmoji) || undefined, icon: text(proj.avatarEmoji) ? undefined : 'folder',
          unread: pRooms.reduce((s, c) => s + number(c.unreadCount), 0),
          expanded: pExpanded,
          onToggle: () => toggleExpanded(pKey),
          onPress: () => toggleExpanded(pKey),
        })
        if (pExpanded) {
          for (const ch of pRooms) {
            const cid = byId(ch)
            const locked = ch.visibility === 'protected' || ch.visibility === 'private'
            items.push({
              kind: 'row', id: `dir:ch:${cid}`, depth: 2, title: label(ch),
              channel: locked ? undefined : ch, icon: locked ? 'lock-outline' : 'tag', unread: number(ch.unreadCount),
              selected: currentPath === `/channels/${cid}`,
              onPress: () => onNavigate('/channels/' + urlId(cid)),
            })
          }
        }
      }
    }

    // Shared channels section. A guest of the team has none: their rooms are all in their projects.
    const guest = record(directory.me.context).standing === 'guest'
    const sharedExpanded = !guest && !collapsed.has('channels')
    const sharedTotal = standalone.reduce((s, c) => s + number(c.unreadCount), 0)
    if (guest && onCreate) items.push({
      kind: 'row', id: 'projects:new-channel', depth: 1, title: t('New channel'), icon: 'add',
      onPress: () => onCreate('channel'),
    })
    if (!guest) items.push({
      kind: 'header', id: 'channels', title: t('Shared channels'), unread: sharedTotal, expanded: sharedExpanded,
      actionIcon: onCreate ? 'add' : undefined, actionLabel: onCreate ? t('New channel') : undefined,
      onAction: onCreate ? () => onCreate('channel') : undefined,
    })
    if (sharedExpanded) {
      for (const ch of standalone) {
        const cid = byId(ch)
        const locked = ch.visibility === 'protected' || ch.visibility === 'private'
        items.push({
          kind: 'row', id: `shared:${cid}`, depth: 1, title: label(ch),
          channel: locked ? undefined : ch, icon: locked ? 'lock-outline' : 'tag', unread: number(ch.unreadCount),
          selected: currentPath === `/channels/${cid}`,
          onPress: () => onNavigate('/channels/' + urlId(cid)),
        })
      }
    }

    // Direct messages section
    const dmsExpanded = !collapsed.has('dms')
    const dmRooms = directory.channels.filter(c => c.type === 'dm')
    const dmsTotal = dmRooms.reduce((s, c) => s + number(c.unreadCount), 0)
    items.push({
      kind: 'header', id: 'dms', title: t('Direct messages'), unread: dmsTotal, expanded: dmsExpanded,
      actionIcon: onCreate ? 'add' : undefined, actionLabel: onCreate ? t('New message') : undefined,
      onAction: onCreate ? () => onCreate('message') : undefined,
    })
    if (dmsExpanded) {
      const assistantCh = record(directory.assistant.channel)
      if (byId(assistantCh)) {
        items.push({
          kind: 'row', id: `dm:${byId(assistantCh)}`, depth: 1, title: t('Personal Assistant'),
          channel: assistantCh, icon: 'bolt', unread: number(assistantCh.unreadCount),
          selected: currentPath === `/channels/${byId(assistantCh)}`,
          onPress: () => onNavigate('/channels/' + urlId(byId(assistantCh))),
        })
      }
      for (const ch of dmRooms.filter(c => byId(c) !== byId(assistantCh))) {
        const cid = byId(ch)
        items.push({
          kind: 'row', id: `dm:${cid}`, depth: 1, title: label(ch),
          channel: ch, icon: ch.isGroupDm ? 'group' : 'person-outline', unread: number(ch.unreadCount),
          selected: currentPath === `/channels/${cid}`,
          onPress: () => onNavigate('/channels/' + urlId(cid)),
        })
      }
    }
    return items
  }, [
    accounts, activePath, collapsed, directory.assistant.channel, directory.channels, directory.me,
    expandedItems, foldersByAccount, loadFolders, loadingFolders, markScopeRead, onCreate, onNavigate, palette,
    projectsList, summary.accounts, t, unread,
  ])

  return (
    <View style={[styles.fill, { backgroundColor: theme.surface }]} testID="nessie.android.inbox.menu">
      <FlatList
        data={rows}
        keyExtractor={item => item.id}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(true) }} />}
        contentContainerStyle={{ paddingBottom: clearance + 12 }}
        ListHeaderComponent={problem ? <WorkspaceStatus palette={palette} problem={problem}
          retry={() => { void refresh(true) }} /> : null}
        renderItem={({ item }) => {
          if (item.kind === 'header') {
            return (
              <View style={[styles.headerRow, workspaceDivider(palette)]}>
                <Pressable accessibilityRole="button" onPress={() => toggleGroup(item.id)}
                  android_ripple={{ color: theme.controlPressed }} style={styles.headerPress}>
                  <MaterialIcons name={item.expanded ? 'expand-more' : 'chevron-right'} size={18} color={theme.muted} />
                  <Text style={[styles.headerText, { color: theme.muted }]}>
                    {item.title.toLocaleUpperCase(palette.language || undefined)}
                  </Text>
                  {!item.expanded && item.unread > 0 ? (
                    <Text style={[styles.badge, { backgroundColor: theme.accent, color: theme.onAccent }]}>
                      {item.unread}
                    </Text>
                  ) : null}
                </Pressable>
                {item.actionIcon && item.onAction ? (
                  <WorkspaceIconButton palette={palette} name={item.actionIcon}
                    title={item.actionLabel ?? item.title} onPress={item.onAction} />
                ) : null}
              </View>
            )
          }
          if (item.kind === 'note') {
            return (
              <View style={[styles.noteRow, { paddingStart: 12 + item.depth * 14 }]}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={{ color: theme.muted, fontSize: 13 }}>{item.title}</Text>
              </View>
            )
          }
          const unreadCount = item.unread ?? 0
          return (
            <View style={[styles.row, { paddingStart: 8 + item.depth * 14,
              backgroundColor: item.selected ? theme.selection : undefined }]}>
              <Pressable accessibilityRole="button" accessibilityLabel={item.title}
                onPress={item.onPress}
                onLongPress={item.onMarkRead ? () => { hapticLight(); item.onMarkRead?.() } : undefined}
                android_ripple={{ color: theme.controlPressed }} style={styles.rowPress}>
                <View style={styles.leading}>
                  {item.channel ? <ChannelRowAvatar api={api} palette={palette} channel={item.channel} size={24}
                    agent={roomAgent(directory, item.channel)} person={roomPerson(directory, item.channel)} />
                    : item.glyph ? <Text style={[styles.glyph, { color: theme.ink }]}>{item.glyph}</Text>
                    : item.icon ? <MaterialIcons name={item.icon} size={18}
                      color={item.selected ? theme.ink : theme.muted} /> : null}
                </View>
                <View style={styles.rowBody}>
                  <View style={styles.rowTitleLine}>
                    <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.ink },
                      (unreadCount > 0 || item.selected) && styles.bold]}>{item.title}</Text>
                    {item.personal ? <MaterialIcons name="lock-outline" size={14} color={theme.muted} /> : null}
                    {item.warning ? <MaterialIcons name="warning-amber" size={15} color={theme.warning} /> : null}
                  </View>
                  {item.subtitle ? (
                    <Text numberOfLines={1} style={[styles.subtitle, { color: theme.muted }]}>{item.subtitle}</Text>
                  ) : null}
                </View>
                {unreadCount > 0 ? (
                  <Text style={[styles.badge, { backgroundColor: theme.accent, color: theme.onAccent }]}>
                    {unreadCount}
                  </Text>
                ) : null}
              </Pressable>
              {item.onReconnect ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t('Reconnect')}
                  onPress={item.onReconnect} android_ripple={{ color: theme.controlPressed }}
                  style={styles.reconnectBtn}>
                  <Text style={[styles.reconnectLabel, { color: theme.accent }]}>{t('Reconnect')}</Text>
                </Pressable>
              ) : null}
              {item.onMarkRead ? (
                <WorkspaceIconButton palette={palette} name="done-all"
                  title={t('Mark as read')} onPress={item.onMarkRead} />
              ) : null}
              {item.onToggle ? (
                <Pressable accessibilityRole="button"
                  accessibilityLabel={t(item.expanded ? 'Collapse %@' : 'Expand %@', item.title)}
                  onPress={item.onToggle} android_ripple={{ color: theme.controlPressed }} style={styles.chevronBtn}>
                  <MaterialIcons name={item.expanded ? 'expand-more' : 'chevron-right'} size={18} color={theme.muted} />
                </Pressable>
              ) : null}
            </View>
          )
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingHorizontal: 10, marginTop: 4 },
  headerPress: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 },
  headerText: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, marginHorizontal: 6, marginVertical: 1 },
  rowPress: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 42, paddingVertical: 6, paddingEnd: 6,
  },
  leading: { width: 22, alignItems: 'center', justifyContent: 'center' },
  glyph: { fontSize: 13, fontWeight: '700' },
  rowBody: { flex: 1, minWidth: 0 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rowTitle: { fontSize: 15, flexShrink: 1 },
  subtitle: { fontSize: 12 },
  bold: { fontWeight: '700' },
  badge: {
    borderRadius: 100, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'],
    paddingHorizontal: 7, paddingVertical: 2,
  },
  chevronBtn: { width: 34, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  reconnectBtn: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 },
  reconnectLabel: { fontSize: 12, fontWeight: '600' },
})
