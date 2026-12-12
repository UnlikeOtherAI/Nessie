import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native'
import { colors, workspaceDivider } from '../WorkspacePrimitives'
import { hapticLight, hapticSelection } from './mailAttachmentBridge'
import { mailText } from './mailStrings'
import { formatMailTimestamp, splitMailSender, type ConnectedMailThreadSummary } from './mailTypes'

export function AndroidMailRow({
  thread, palette, selected, active, selectionMode, showAccountBadge, archiveInsteadOfTrash,
  onPress, onLongPress, onToggleRead, onToggleFlag, onArchive, onTrash,
}: {
  thread: ConnectedMailThreadSummary
  palette: Record<string, string>
  selected: boolean
  active: boolean
  selectionMode: boolean
  showAccountBadge: boolean
  archiveInsteadOfTrash: boolean
  onPress: () => void
  onLongPress: () => void
  onToggleRead: () => void
  onToggleFlag: () => void
  onArchive: () => void
  onTrash: () => void
}) {
  const t = (key: string) => mailText(palette, key)
  const theme = colors(palette)
  const translateX = useRef(new Animated.Value(0)).current
  const [actionsOpen, setActionsOpen] = useState(false)
  const sender = splitMailSender(thread.from ?? '')
  const senderName = sender.name || thread.from || t('Unknown')
  const initials = senderName.trim().split(/\s+/).slice(0, 2)
    .map(p => Array.from(p)[0] ?? '').join('').toUpperCase() || '?'
  const time = formatMailTimestamp(thread.receivedAt, palette.language)

  const snapTo = useCallback((value: number) => {
    setActionsOpen(value < 0)
    Animated.spring(translateX, { toValue: value, useNativeDriver: true, friction: 9, tension: 80 }).start()
  }, [translateX])

  const callbacks = useRef({
    selectionMode, archiveInsteadOfTrash, onToggleRead, onArchive, onTrash,
  })
  callbacks.current = { selectionMode, archiveInsteadOfTrash, onToggleRead, onArchive, onTrash }

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) =>
      !callbacks.current.selectionMode && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.4,
    onPanResponderMove: (_, { dx }) => {
      const clamped = Math.max(-188, Math.min(92, dx))
      translateX.setValue(clamped)
    },
    onPanResponderRelease: (_, { dx }) => {
      if (dx > 64) {
        hapticSelection()
        snapTo(0)
        callbacks.current.onToggleRead()
        return
      }
      if (dx < -130) {
        hapticLight()
        snapTo(0)
        if (callbacks.current.archiveInsteadOfTrash) callbacks.current.onArchive()
        else callbacks.current.onTrash()
        return
      }
      if (dx < -48) {
        snapTo(-176)
        return
      }
      snapTo(0)
    },
    onPanResponderTerminate: () => snapTo(0),
  }), [snapTo, translateX])

  return (
    <View style={[styles.container, workspaceDivider(palette)]}>
      {!selectionMode ? (
        <View style={styles.underlay}>
          <View style={[styles.leftHint, { backgroundColor: theme.accent }]}>
            <MaterialIcons name={thread.unread ? 'mark-email-read' : 'mark-email-unread'}
              size={20} color={theme.onAccent} />
          </View>
          <View style={styles.rightActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Flag')}
              onPress={() => { snapTo(0); hapticSelection(); onToggleFlag() }}
              style={[styles.swipeBtn, { backgroundColor: theme.warning }]}>
              <MaterialIcons name={thread.flagged ? 'flag' : 'outlined-flag'} size={20} color="#ffffff" />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Archive')}
              onPress={() => { snapTo(0); hapticLight(); onArchive() }}
              style={[styles.swipeBtn, { backgroundColor: theme.accent }]}>
              <MaterialIcons name="archive" size={20} color={theme.onAccent} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Trash')}
              onPress={() => { snapTo(0); hapticLight(); onTrash() }}
              style={[styles.swipeBtn, { backgroundColor: theme.danger }]}>
              <MaterialIcons name="delete-outline" size={20} color="#ffffff" />
            </Pressable>
          </View>
        </View>
      ) : null}

      <Animated.View {...pan.panHandlers} style={[styles.foreground, {
        backgroundColor: selected || active ? theme.selection : theme.surface,
        transform: [{ translateX }],
      }]}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: selected || active }}
          onPress={() => {
            if (actionsOpen) { snapTo(0); return }
            onPress()
          }}
          onLongPress={() => { hapticSelection(); snapTo(0); onLongPress() }}
          android_ripple={{ color: theme.controlPressed }}
          style={styles.pressable}>
          <View style={styles.statusCol}>
            {selectionMode ? (
              <MaterialIcons name={selected ? 'check-box' : 'check-box-outline-blank'}
                size={20} color={selected ? theme.accent : theme.muted} />
            ) : (
              <>
                <View style={[styles.unreadDot, { backgroundColor: thread.unread ? theme.accent : 'transparent' }]} />
                {thread.flagged ? <MaterialIcons name="flag" size={13} color={theme.warning} /> : null}
              </>
            )}
          </View>

          <View style={[styles.avatar, { backgroundColor: theme.controlSurface }]}>
            <Text style={[styles.avatarText, { color: theme.ink }]}>{initials}</Text>
          </View>

          <View style={styles.body}>
            <View style={styles.line1}>
              <Text numberOfLines={1} style={[styles.sender, { color: theme.ink }, thread.unread && styles.bold]}>
                {senderName}
              </Text>
              {thread.messageCount > 1 ? (
                <Text style={[styles.count, { color: theme.muted }]}>({thread.messageCount})</Text>
              ) : null}
              {thread.replied ? <MaterialIcons name="reply" size={13} color={theme.muted} /> : null}
              {thread.forwarded ? <MaterialIcons name="forward" size={13} color={theme.muted} /> : null}
              <Text style={[styles.time, { color: theme.muted }]}>{time}</Text>
            </View>

            <View style={styles.line2}>
              <Text numberOfLines={1} style={[styles.subject, {
                color: thread.unread ? theme.ink : theme.muted,
              }, thread.unread && styles.bold]}>
                {thread.subject || t('No subject')}
              </Text>
              {thread.hasAttachments ? <MaterialIcons name="attach-file" size={14} color={theme.muted} /> : null}
              {showAccountBadge && thread.accountRef ? (
                <Text numberOfLines={1} style={[styles.accBadge, {
                  backgroundColor: theme.controlSurface, color: theme.muted,
                }]}>
                  {thread.accountRef.label}
                </Text>
              ) : null}
            </View>

            {thread.snippet ? (
              <Text numberOfLines={2} style={[styles.snippet, { color: theme.muted }]}>{thread.snippet}</Text>
            ) : null}
          </View>
        </Pressable>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { position: 'relative', overflow: 'hidden' },
  underlay: {
    ...StyleSheet.absoluteFillObject, flexDirection: 'row', alignItems: 'stretch', justifyContent: 'space-between',
  },
  leftHint: { width: 92, justifyContent: 'center', alignItems: 'center' },
  rightActions: { flexDirection: 'row', alignItems: 'stretch' },
  swipeBtn: { width: 58, justifyContent: 'center', alignItems: 'center' },
  foreground: { width: '100%' },
  pressable: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 10, paddingVertical: 10, gap: 8 },
  statusCol: { width: 20, alignItems: 'center', paddingTop: 5, gap: 4 },
  unreadDot: { width: 8, height: 8, borderRadius: 4 },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  avatarText: { fontSize: 12, fontWeight: '700' },
  body: { flex: 1, minWidth: 0, gap: 2 },
  line1: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  sender: { fontSize: 14, fontWeight: '500', flexShrink: 1 },
  bold: { fontWeight: '700' },
  count: { fontSize: 12 },
  time: { marginLeft: 'auto', fontSize: 12, fontVariant: ['tabular-nums'] },
  line2: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  subject: { fontSize: 13, flex: 1 },
  accBadge: {
    fontSize: 10, fontWeight: '600', borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1, maxWidth: 96,
  },
  snippet: { fontSize: 12, lineHeight: 17 },
})
