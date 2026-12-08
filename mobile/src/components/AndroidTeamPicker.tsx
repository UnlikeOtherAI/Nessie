import { useLayoutEffect, useMemo, useRef } from 'react'
import {
  AccessibilityInfo, ActivityIndicator, Animated, Modal, PanResponder, Pressable, ScrollView, StyleSheet,
  Text, useWindowDimensions, View,
} from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import type { TeamPicker, TeamPickerRow } from '../../modules/nessie-chat/catalogue.generated'
import { NativeTeamAvatar } from './NativeTeamAvatar'
import { withOpacity } from '../lib/ipad-native-chrome'
import { nativeReadableForeground } from '../lib/native-readable-foreground'
import { isDark } from '../lib/webview-inject'
import type { NativeShellPresentation } from './native-shell-presentation'

export const AndroidTeamPicker = ({ model, presentation, send }: {
  model: TeamPicker
  presentation: NativeShellPresentation
  send: (id: string) => void
}) => {
  const { height } = useWindowDimensions()
  const { chatColors, chromeSurface, phoneOnAccent, phoneText, phoneTextMuted } = presentation
  const accent = chatColors?.contentAccent ?? presentation.accent
  const surface = chatColors?.surface ?? chromeSurface
  const text = chatColors?.text ?? phoneText
  const muted = chatColors?.textMuted ?? phoneTextMuted
  const glyph = nativeReadableForeground(surface, accent, text)
  const onAccent = nativeReadableForeground(accent, chatColors?.contentOnAccent ?? phoneOnAccent, text)
  const theme = {
    surface, text, muted,
    tile: chatColors?.controlSurface ?? withOpacity(text, 0.10),
    selected: chatColors?.contentSelection ?? withOpacity(text, 0.12),
    error: nativeReadableForeground(surface, chatColors?.danger ?? (isDark(surface) ? '#fca5a5' : '#b91c1c'), text),
    ripple: chatColors?.controlPressed ?? withOpacity(text, 0.16),
    scrim: chatColors?.scrim ?? 'rgba(0,0,0,0.42)',
  }
  const title = useRef<Text>(null)
  const offset = useRef(new Animated.Value(0)).current
  const close = () => {
    if (!model.busy) send('close')
  }
  const dismiss = useRef(close)
  useLayoutEffect(() => { dismiss.current = close })
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => !model.busy && gesture.dy > 8 && gesture.dy > Math.abs(gesture.dx),
    onPanResponderMove: (_, gesture) => offset.setValue(Math.max(gesture.dy, 0)),
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dy > 72 || (gesture.dy > 20 && gesture.vy > 0.8)) dismiss.current()
      Animated.spring(offset, { toValue: 0, useNativeDriver: true }).start()
    },
    onPanResponderTerminate: () => offset.setValue(0),
  }), [model.busy, offset])

  const renderLabel = (row: TeamPickerRow) => (
    <View style={styles.rowLabel}>
      <Text style={[styles.teamName, { color: theme.text }]}>{row.title}</Text>
      {row.organizationMarker ? <Text style={{ color: theme.muted }}>{row.organizationMarker}</Text> : null}
      {row.detail ? <Text style={{ color: theme.muted }}>{row.detail}</Text> : null}
    </View>
  )

  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={close}
      onShow={() => { if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus') }}>
      <SafeAreaProvider>
        <View style={styles.stage}>
          <Pressable accessible={false} disabled={model.busy} onPress={close}
            style={[styles.scrim, { backgroundColor: theme.scrim }]} />
          <Animated.View accessibilityViewIsModal
            style={[styles.sheet, { backgroundColor: theme.surface, maxHeight: height * 0.86,
              transform: [{ translateY: offset }] }]}>
            <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.sheetContents}>
              <View {...pan.panHandlers} style={styles.header}>
                <View style={[styles.handle, { backgroundColor: theme.muted }]} />
                <View style={styles.titleRow}>
                  <Text accessible accessibilityRole="header" ref={title} style={[styles.title, { color: theme.text }]}>
                    {model.title}
                  </Text>
                  <Pressable accessibilityLabel={model.closeLabel} accessibilityRole="button"
                    accessibilityState={{ disabled: model.busy }} disabled={model.busy}
                    android_ripple={{ color: theme.ripple, borderless: true }}
                    onPress={close} style={styles.closeButton}>
                    <MaterialIcons name="close" size={22} color={theme.text} />
                  </Pressable>
                </View>
              </View>
              <ScrollView style={styles.scroll} contentContainerStyle={styles.list}>
                {model.teams.map(row => (
                  <Pressable accessibilityRole="button"
                    accessibilityState={{ selected: row.selected, busy: row.busy, disabled: model.busy }}
                    disabled={model.busy} android_ripple={{ color: theme.ripple }} key={row.id}
                    onPress={() => send(row.id)}
                    style={[styles.row, row.selected ? { backgroundColor: theme.selected } : null]}>
                    <NativeTeamAvatar purpose="team" label={row.title} imageUrl={row.image ?? null} size={34}
                      backgroundColor={theme.tile} textColor={theme.text} />
                    {renderLabel(row)}
                    {row.busy ? <ActivityIndicator color={glyph} /> : row.selected
                      ? <MaterialIcons name="check" size={22} color={theme.text} /> : null}
                  </Pressable>
                ))}
                {model.invitations.length > 0 ? (
                  <>
                    <Text accessibilityRole="header" style={[styles.section, { color: theme.muted }]}>
                      {model.invitationsTitle}
                    </Text>
                    {model.invitations.map(row => (
                      <View style={styles.invitation} key={row.id}>
                        {renderLabel(row)}
                        <View style={styles.actions}>
                          <Pressable accessibilityLabel={[model.acceptLabel, row.title].join(', ')} accessibilityRole="button"
                            accessibilityState={{ disabled: model.busy }} disabled={model.busy}
                            android_ripple={{ color: theme.ripple }} onPress={() => send(row.id)}
                            style={[styles.accept, { backgroundColor: accent }]}>
                            <Text style={{ color: onAccent }}>{model.acceptLabel}</Text>
                          </Pressable>
                          {model.declineLabel ? <Pressable accessibilityRole="button" disabled={model.busy}
                            accessibilityLabel={[model.declineLabel, row.title].join(', ')}
                            onPress={() => send('decline/' + row.id)} style={styles.accept}>
                            <Text style={{ color: theme.text }}>{model.declineLabel}</Text>
                          </Pressable> : null}
                          {row.busy ? <ActivityIndicator color={glyph} /> : null}
                        </View>
                      </View>
                    ))}
                  </>
                ) : null}
                {model.addLabel ? (
                  <Pressable accessibilityRole="button" accessibilityState={{ disabled: model.busy }} disabled={model.busy}
                    android_ripple={{ color: theme.ripple }} onPress={() => send('add')} style={styles.row}>
                    <MaterialIcons name="add" color={theme.text} size={24} />
                    <Text style={[styles.teamName, { color: theme.text }]}>{model.addLabel}</Text>
                  </Pressable>
                ) : null}
                {model.error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
                  style={[styles.notice, { color: theme.error }]}>{model.error}</Text> : null}
                {model.teams.length === 0 && model.invitations.length === 0 && !model.addLabel
                  ? model.loading ? <ActivityIndicator color={glyph} style={styles.notice} />
                    : <Text style={[styles.notice, { color: theme.muted }]}>{model.emptyLabel}</Text>
                  : null}
              </ScrollView>
            </SafeAreaView>
          </Animated.View>
        </View>
      </SafeAreaProvider>
    </Modal>
  )
}

const styles = StyleSheet.create({
  stage: { flex: 1, justifyContent: 'flex-end' },
  scrim: StyleSheet.absoluteFillObject,
  sheet: { width: '100%', maxWidth: 560, alignSelf: 'center', borderTopLeftRadius: 28,
    borderTopRightRadius: 28, overflow: 'hidden' },
  sheetContents: { flexShrink: 1 },
  header: { paddingTop: 12, paddingHorizontal: 20 },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2, marginBottom: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, fontSize: 20, fontWeight: '600' },
  closeButton: { minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center', marginRight: -8 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  list: { paddingBottom: 12 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 54, paddingHorizontal: 20, paddingVertical: 8 },
  invitation: { paddingHorizontal: 20, paddingVertical: 12, gap: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  rowLabel: { flex: 1, gap: 2 },
  teamName: { fontSize: 16, fontWeight: '500' },
  section: { fontWeight: '600', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 },
  accept: { justifyContent: 'center', minHeight: 48, paddingHorizontal: 14, borderRadius: 24 },
  notice: { paddingHorizontal: 20, paddingVertical: 12 },
})
