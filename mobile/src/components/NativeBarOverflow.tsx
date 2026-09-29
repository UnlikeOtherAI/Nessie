import { useEffect } from 'react'
import { ActionSheetIOS, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { BlurView } from 'expo-blur'
import { useNativeCopy } from '../i18n/native'
import { nativeBarSheetLabel, type NativeBarSheetRow } from '../lib/native-screen-bar'

type Props = {
  title: string
  entries: readonly NativeBarSheetRow[]
  onSelect: (id: string) => void
  onClose: () => void
  surface: string
  text: string
  accent: string
}

/** One overflow surface: localized iOS ActionSheet or Android native sheet. */
export const NativeBarOverflow = ({ title, entries, onSelect, onClose, surface, text, accent }: Props) => {
  const copy = useNativeCopy()
  useEffect(() => {
    if (Platform.OS !== 'ios') return
    let active = true
    const actions = entries.filter((entry) => entry.kind === 'item')
    ActionSheetIOS.showActionSheetWithOptions({
      title: title || undefined,
      message: entries.filter((entry) => entry.kind === 'note').map((entry) => entry.label).join('\n') || undefined,
      options: [...actions.map(nativeBarSheetLabel), copy.toolbar.cancel],
      cancelButtonIndex: actions.length,
      disabledButtonIndices: actions.flatMap((entry, index) => entry.disabled ? [index] : []),
      destructiveButtonIndex: actions.flatMap((entry, index) => entry.tone === 'danger' ? [index] : []),
    }, (index) => {
      if (!active) return
      const action = actions[index]
      if (action && !action.disabled) onSelect(action.id)
      else onClose()
    })
    return () => { active = false; ActionSheetIOS.dismissActionSheet() }
  }, [copy.toolbar.cancel, entries, onClose, onSelect, title])

  if (Platform.OS === 'ios') return null
  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible>
      <View style={styles.fill}>
        <Pressable accessibilityLabel={copy.toolbar.cancel} onPress={onClose} style={styles.backdrop} />
        <BlurView intensity={35} style={[styles.sheet, { backgroundColor: surface }]} tint="dark">
          <Text accessibilityRole="header" style={[styles.title, { color: text }]}>{title}</Text>
          <ScrollView>
            {entries.map((entry) => entry.kind === 'separator' ? (
              <View key={entry.id} style={[styles.separator, { backgroundColor: text }]} />
            ) : entry.kind === 'note' ? (
              <Text key={entry.id} style={[styles.note, { color: text }]}>{entry.label}</Text>
            ) : (
              <Pressable
                accessibilityRole={entry.checkbox ? 'checkbox' : 'button'}
                accessibilityState={{ disabled: entry.disabled, checked: entry.checked ?? undefined }}
                disabled={entry.disabled}
                key={entry.id}
                onPress={() => onSelect(entry.id)}
                style={({ pressed }) => [styles.row, { opacity: entry.disabled ? 0.4 : pressed ? 0.6 : 1 }]}
              >
                <Text style={[styles.label, { color: entry.tone === 'danger' ? '#e55353' : text }]}>
                  {nativeBarSheetLabel(entry)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.row}>
            <Text style={[styles.cancel, { color: accent }]}>{copy.toolbar.cancel}</Text>
          </Pressable>
        </BlurView>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.36)' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '75%', overflow: 'hidden', paddingBottom: 24 },
  title: { fontSize: 18, fontWeight: '700', padding: 20 },
  row: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 12 },
  label: { fontSize: 17 },
  note: { fontSize: 14, opacity: 0.7, padding: 20 },
  separator: { height: StyleSheet.hairlineWidth, marginHorizontal: 20, opacity: 0.25 },
  cancel: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
})
