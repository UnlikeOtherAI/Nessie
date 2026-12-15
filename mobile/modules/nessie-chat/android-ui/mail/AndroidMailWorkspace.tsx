import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback } from 'react'
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import type { ChatSession } from '../session'
import {
  ChatButton, colors, WorkspaceIconButton, WorkspaceStatus, WorkspaceText,
} from '../WorkspacePrimitives'
import { AndroidMailComposeSheet } from './AndroidMailComposeSheet'
import { AndroidMailFolderSheet } from './AndroidMailFolderSheet'
import { AndroidMailRow } from './AndroidMailRow'
import { AndroidMailSearchHeader } from './AndroidMailSearchHeader'
import { AndroidMailThreadScreen } from './AndroidMailThreadScreen'
import { hapticLight } from './mailAttachmentBridge'
import type { ParsedComposeRoute, ParsedMailRoute } from './mailRoutes'
import { mailText } from './mailStrings'
import { useMailWorkspaceController, type ActiveThreadRef } from './useMailWorkspaceController'

export function AndroidMailWorkspace({
  api, palette, initialRoute, dockClearance = 0, onBack, onNavigate,
}: {
  api: ChatSession; palette: Record<string, string>
  initialRoute: ParsedMailRoute | ParsedComposeRoute
  dockClearance?: number; onBack?: () => void; onNavigate: (path: string) => void
}) {
  const t = useCallback((key: string, ...args: Array<string | number>) => mailText(palette, key, ...args), [palette])
  const theme = colors(palette)
  const { width } = useWindowDimensions()
  const split = width >= 600
  const ctrl = useMailWorkspaceController({ api, initialRoute, split, t, onBack })
  const {
    accounts, scope, setScope, source, setSource, accountId, setAccountId, folder, setFolder, folders,
    filter, setFilter, searchOpen, setSearchOpen, searchInput, setSearchInput, searchFilters, setSearchFilters,
    threads, nextCursor, loaded, pending, problem, selectedThread, setSelectedThread,
    selectedIds, setSelectedIds, selectionMode, folderSheetMode, setFolderSheetMode,
    moveTargets, setMoveTargets, undoOrganise, heldSend, setHeldSend, secondsLeft, bannerText, setBannerText,
    composeDraft, setComposeDraft, composeSuggestions, loadThreads, refForSummary, runOrganise,
    performUndoOrganise, performUndoSend, openThread, openNewCompose, openReplyCompose,
  } = ctrl

  const selectedRefs = threads.filter(item => selectedIds.has(item.id)).map(refForSummary)
    .filter((r): r is ActiveThreadRef => r !== null)
  const activeAccount = accounts.find(a => a.source === (selectedThread?.source ?? source)
    && a.id === (selectedThread?.accountId ?? accountId))
  const headerTitle = scope === 'all' || !activeAccount
    ? t('All Inboxes')
    : (folder && folder !== 'INBOX' ? `${activeAccount.label} · ${folder}` : activeAccount.label)

  const listPane = (
    <View style={[styles.listPane, split ? [styles.splitList, { borderRightColor: theme.divider }] : styles.fill]}>
      {selectionMode ? (
        <View style={[styles.header, { backgroundColor: theme.rail }]}>
          <WorkspaceIconButton palette={palette} rail name="close" title={t('Clear selection')}
            onPress={() => setSelectedIds(new Set())} />
          <Text numberOfLines={1} style={[styles.headerTitle, { color: theme.railInk }]}>
            {t('%lld selected', selectedIds.size)}
          </Text>
          <WorkspaceIconButton palette={palette} rail name="select-all" title={t('Select all')}
            onPress={() => setSelectedIds(new Set(threads.map(i => i.id)))} />
          <WorkspaceIconButton palette={palette} rail name="mark-email-read" title={t('Mark read')}
            onPress={() => { void runOrganise(selectedRefs, 'mark_read') }} />
          <WorkspaceIconButton palette={palette} rail name="flag" title={t('Flag')}
            onPress={() => { void runOrganise(selectedRefs, 'flag') }} />
          <WorkspaceIconButton palette={palette} rail name="drive-file-move" title={t('Move')}
            onPress={() => { setMoveTargets(selectedRefs); setFolderSheetMode('move') }} />
          <WorkspaceIconButton palette={palette} rail name="archive" title={t('Archive')}
            onPress={() => { void runOrganise(selectedRefs, 'archive') }} />
          <WorkspaceIconButton palette={palette} rail name="delete-outline" title={t('Trash')}
            onPress={() => { void runOrganise(selectedRefs, 'trash') }} />
        </View>
      ) : (
        <View style={[styles.header, { backgroundColor: theme.rail }]}>
          {onBack ? <WorkspaceIconButton palette={palette} rail name="arrow-back" title={t('Back')}
            onPress={onBack} /> : <View style={styles.spacer} />}
          <Pressable accessibilityRole="button" onPress={() => setFolderSheetMode('browse')} style={styles.titleBtn}>
            <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: theme.railInk }]}>
              {headerTitle}
            </Text>
            <MaterialIcons name="expand-more" size={18} color={theme.railInk} />
          </Pressable>
          <WorkspaceIconButton palette={palette} rail name="tune" title={t('Filters')}
            onPress={() => setSearchOpen(v => !v)} />
        </View>
      )}

      <AndroidMailSearchHeader
        palette={palette}
        searchInput={searchInput}
        searchOpen={searchOpen}
        searchFilters={searchFilters}
        filter={filter}
        onChangeInput={setSearchInput}
        onChangeFilters={setSearchFilters}
        onChangeFilter={setFilter}
      />

      <FlatList
        data={threads}
        keyExtractor={item => `${item.accountRef?.accountId ?? accountId ?? ''}:${item.id}`}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: dockClearance + 88 }}
        refreshControl={<RefreshControl refreshing={pending && loaded} onRefresh={() => { void loadThreads() }} />}
        ListHeaderComponent={<WorkspaceStatus palette={palette} problem={problem}
          retry={problem ? () => { void loadThreads() } : undefined} pending={!loaded && !problem} />}
        ListEmptyComponent={loaded && !problem ? (
          <WorkspaceStatus palette={palette}
            empty={t(searchInput ? 'No matching emails' : 'No emails in this folder')} />
        ) : null}
        ListFooterComponent={nextCursor
          ? <ChatButton palette={palette} title={t('Load more')} disabled={pending}
            onPress={() => { void loadThreads(nextCursor) }} />
          : null}
        renderItem={({ item }) => {
          const ref = refForSummary(item)
          const archiveMode = (ref?.folder ?? folder).toLowerCase() === 'trash'
          return (
            <AndroidMailRow
              thread={item}
              palette={palette}
              selected={selectedIds.has(item.id)}
              active={selectedThread?.id === item.id}
              selectionMode={selectionMode}
              showAccountBadge={scope === 'all'}
              archiveInsteadOfTrash={!archiveMode}
              onPress={() => openThread(item)}
              onLongPress={() => setSelectedIds(prev => new Set(prev).add(item.id))}
              onToggleRead={() => {
                if (ref) void runOrganise([ref], item.unread ? 'mark_read' : 'mark_unread')
              }}
              onToggleFlag={() => {
                if (ref) void runOrganise([ref], item.flagged ? 'unflag' : 'flag')
              }}
              onArchive={() => { if (ref) void runOrganise([ref], 'archive') }}
              onTrash={() => { if (ref) void runOrganise([ref], 'trash') }}
            />
          )
        }}
      />

      {!selectionMode ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('New email')}
          onPress={openNewCompose}
          android_ripple={{ color: theme.railPressed }}
          style={[styles.fab, { backgroundColor: theme.accent, bottom: dockClearance + 16 }]}>
          <MaterialIcons name="edit" size={20} color={theme.onAccent} />
          <Text style={[styles.fabText, { color: theme.onAccent }]}>{t('New email')}</Text>
        </Pressable>
      ) : null}
    </View>
  )

  const detailPane = selectionMode && split ? (
    <View style={[styles.emptyDetail, { backgroundColor: theme.surface }]}>
      <MaterialIcons name="mark-email-read" size={40} color={theme.accent} />
      <WorkspaceText palette={palette} heading>{t('%lld conversations selected', selectedIds.size)}</WorkspaceText>
      <View style={styles.bulkActions}>
        <ChatButton palette={palette} title={t('Mark read')}
          onPress={() => { void runOrganise(selectedRefs, 'mark_read') }} />
        <ChatButton palette={palette} title={t('Flag')}
          onPress={() => { void runOrganise(selectedRefs, 'flag') }} />
        <ChatButton palette={palette} title={t('Archive')}
          onPress={() => { void runOrganise(selectedRefs, 'archive') }} />
        <ChatButton palette={palette} title={t('Trash')} danger
          onPress={() => { void runOrganise(selectedRefs, 'trash') }} />
      </View>
    </View>
  ) : selectedThread ? (
    <AndroidMailThreadScreen
      key={`${selectedThread.source}:${selectedThread.accountId}:${selectedThread.id}`}
      api={api}
      palette={palette}
      source={selectedThread.source}
      accountId={selectedThread.accountId}
      accountLabel={activeAccount?.label ?? selectedThread.source}
      accountScope={activeAccount?.scope ?? 'personal'}
      threadId={selectedThread.id}
      folder={selectedThread.folder}
      flagged={selectedThread.flagged}
      showBack={!split}
      dockClearance={dockClearance}
      onBack={() => setSelectedThread(null)}
      onOrganise={act => { void runOrganise([selectedThread], act) }}
      onMove={() => { setMoveTargets([selectedThread]); setFolderSheetMode('move') }}
      onCompose={openReplyCompose}
      onNavigate={onNavigate}
    />
  ) : (
    <View style={[styles.emptyDetail, { backgroundColor: theme.surface }]}>
      <MaterialIcons name="mail-outline" size={40} color={theme.muted} />
      <WorkspaceText palette={palette} muted>{t('Open a conversation to read it here')}</WorkspaceText>
    </View>
  )

  return (
    <View style={[styles.fill, { backgroundColor: theme.surface }]}>
      {split ? (
        <View style={styles.splitRoot}>{listPane}<View style={styles.fill}>{detailPane}</View></View>
      ) : (
        selectedThread ? detailPane : listPane
      )}

      {heldSend ? (
        <View style={[styles.snackbar, { backgroundColor: theme.rail, bottom: dockClearance + 14 }]}>
          <Text style={[styles.snackText, { color: theme.railInk }]}>
            {secondsLeft > 0 ? t('Sending in %llds…', secondsLeft) : t('Sending…')}
          </Text>
          {secondsLeft > 0 ? (
            <ChatButton palette={palette} title={t('Undo')} emphasis compact onPress={() => { void performUndoSend() }} />
          ) : null}
        </View>
      ) : undoOrganise ? (
        <View style={[styles.snackbar, { backgroundColor: theme.rail, bottom: dockClearance + 14 }]}>
          <Text style={[styles.snackText, { color: theme.railInk }]}>{undoOrganise.label}</Text>
          <ChatButton palette={palette} title={t('Undo')} emphasis compact
            onPress={() => { void performUndoOrganise() }} />
        </View>
      ) : bannerText ? (
        <View style={[styles.snackbar, { backgroundColor: theme.rail, bottom: dockClearance + 14 }]}>
          <Text style={[styles.snackText, { color: theme.railInk }]}>{bannerText}</Text>
          <WorkspaceIconButton palette={palette} rail name="close" title={t('Dismiss')}
            onPress={() => setBannerText('')} />
        </View>
      ) : null}

      {folderSheetMode ? (
        <AndroidMailFolderSheet
          palette={palette}
          mode={folderSheetMode}
          accounts={accounts}
          folders={folders}
          scope={scope}
          source={source}
          accountId={accountId}
          folder={folder}
          onClose={() => setFolderSheetMode(null)}
          onSelectAllInboxes={() => {
            setScope('all'); setSource(undefined); setAccountId(undefined); setFolderSheetMode(null)
          }}
          onSelectAccount={(nextSrc, nextId) => {
            setScope('account'); setSource(nextSrc); setAccountId(nextId); setFolder('INBOX')
            setFolderSheetMode(null)
          }}
          onSelectFolder={target => {
            const targets = moveTargets
            setFolderSheetMode(null)
            setMoveTargets([])
            if (folderSheetMode === 'move') {
              void runOrganise(targets, 'move', target)
            } else {
              if (!source && accounts[0]) { setSource(accounts[0].source); setAccountId(accounts[0].id) }
              setScope('account')
              setFolder(target)
            }
          }}
        />
      ) : null}

      {composeDraft ? (
        <AndroidMailComposeSheet
          api={api}
          palette={palette}
          accounts={accounts}
          initialDraft={composeDraft}
          extraSuggestions={composeSuggestions}
          onClose={() => setComposeDraft(null)}
          onSent={(held, msg) => {
            if (held) setHeldSend(held)
            else setBannerText(msg)
            hapticLight()
            void loadThreads()
          }}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  splitRoot: { flex: 1, flexDirection: 'row' },
  listPane: { minWidth: 0, position: 'relative' },
  splitList: { width: 340, borderRightWidth: StyleSheet.hairlineWidth },
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 6 },
  spacer: { width: 44 },
  titleBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  headerTitle: { fontSize: 17, fontWeight: '600', textAlign: 'center', flexShrink: 1 },
  fab: {
    position: 'absolute', right: 16, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12,
    flexDirection: 'row', alignItems: 'center', gap: 8, elevation: 6,
  },
  fabText: { fontSize: 14, fontWeight: '700' },
  emptyDetail: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  bulkActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  snackbar: {
    position: 'absolute', left: 16, right: 16, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, elevation: 8,
  },
  snackText: { flex: 1, fontSize: 14, fontWeight: '600' },
})
