import { type ReactNode } from 'react'
import {
  ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type TextInputProps,
} from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { SafeAreaView } from 'react-native-safe-area-context'

import { chatText } from './strings'

type Colors = Record<string, string>
type IconName = React.ComponentProps<typeof MaterialIcons>['name']

export const colors = (palette: Colors) => ({
  surface: palette.list || '#fff',
  ink: palette.ink || '#141a22',
  muted: palette.muted || '#586171',
  accent: palette.accent || '#2363c1',
  onAccent: palette.onAccent || '#fff',
  rail: palette.rail || palette.list || '#fff',
  railInk: palette.railInk || palette.ink || '#141a22',
})

export function ChatButton({ palette, title, onPress, disabled, selected, icon, emphasis = false, danger = false }: {
  palette: Colors; title: string; onPress: () => void; disabled?: boolean; selected?: boolean
  icon?: IconName; emphasis?: boolean; danger?: boolean
}) {
  const theme = colors(palette)
  const ink = emphasis ? theme.onAccent : danger ? (palette.danger || '#d83b47') : theme.ink
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} onPress={onPress}
    disabled={disabled} android_ripple={{ color: '#8883' }}
    style={[styles.button, emphasis && { backgroundColor: theme.accent }, disabled && styles.disabled]}>
    {icon && <MaterialIcons name={icon} size={20} color={ink} />}
    <Text style={[styles.buttonTitle, { color: ink }, selected && styles.bold]}>{title}</Text>
    {selected && <MaterialIcons name="check" size={19} color={theme.accent} />}
  </Pressable>
}

export function WorkspaceRow({ palette, title, preview, accessory, onPress, bold, selected }: {
  palette: Colors; title: string; preview?: string; accessory?: ReactNode; onPress: () => void
  bold?: boolean; selected?: boolean
}) {
  const theme = colors(palette)
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    android_ripple={{ color: '#8883' }} style={styles.row}>
    <View style={styles.fill}>
      <Text style={[styles.title, { color: theme.ink }, (bold || selected) && styles.bold]}
        numberOfLines={2}>{title}</Text>
      {preview ? <Text style={[styles.small, { color: theme.muted }]} numberOfLines={3}>{preview}</Text> : null}
    </View>
    {accessory}
    {selected && <MaterialIcons name="check" size={18} color={theme.accent} />}
  </Pressable>
}

export function WorkspaceText({ palette, children, muted, heading = false }: {
  palette: Colors; children: ReactNode; muted?: boolean; heading?: boolean
}) {
  const theme = colors(palette)
  return <Text accessibilityRole={heading ? 'header' : undefined}
    style={[styles.title, { color: muted ? theme.muted : theme.ink }, heading && styles.bold]}>{children}</Text>
}

export function WorkspaceInput({ palette, ...props }: TextInputProps & { palette: Colors }) {
  const theme = colors(palette)
  return <TextInput {...props} placeholderTextColor={theme.muted}
    style={[styles.input, { color: theme.ink, borderColor: theme.muted }, props.style]} />
}

export function WorkspaceStatus({ palette, problem, retry, pending, empty }: {
  palette: Colors; problem?: unknown; retry?: () => void; pending?: boolean; empty?: string
}) {
  const t = (key: string) => chatText(palette, key)
  if (problem) return <View style={styles.status} accessibilityLiveRegion="polite">
    <WorkspaceText palette={palette}>
      {problem instanceof Error && problem.message ? problem.message : t('Try again')}
    </WorkspaceText>
    {retry && <ChatButton palette={palette} title={t('Try again')} onPress={retry} />}
  </View>
  if (pending) return <ActivityIndicator color={colors(palette).accent} style={styles.status} />
  return empty ? <View style={styles.status}>
    <WorkspaceText palette={palette} muted>{empty}</WorkspaceText>
  </View> : null
}

export function WorkspaceSheet({ palette, title, onClose, children, trailing }: {
  palette: Colors; title: string; onClose: () => void; children: ReactNode; trailing?: ReactNode
}) {
  const theme = colors(palette)
  return <Modal transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.scrim}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
      <SafeAreaView edges={['bottom']} accessibilityViewIsModal
        style={[styles.sheet, { backgroundColor: theme.surface }]}>
        <View style={styles.sheetHeader}>
          <WorkspaceText palette={palette} heading>{title}</WorkspaceText>
          {trailing ?? <ChatButton palette={palette} title={chatText(palette, 'Done')} onPress={onClose} />}
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetContent}>
          {children}
        </ScrollView>
      </SafeAreaView>
    </View>
  </Modal>
}

export const workspaceStyles = StyleSheet.create({
  fill: { flex: 1 },
  pad: { paddingHorizontal: 16, paddingVertical: 10 },
  stack: { gap: 8 },
  strip: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#8885' },
})

const styles = StyleSheet.create({
  fill: { flex: 1 },
  title: { fontSize: 16 },
  small: { fontSize: 13, marginTop: 4 },
  bold: { fontWeight: '600' },
  button: { paddingHorizontal: 12, minHeight: 44, flexDirection: 'row', alignItems: 'center',
    gap: 8, borderRadius: 10 },
  buttonTitle: { fontSize: 15 },
  disabled: { opacity: 0.52 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#8884' },
  input: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8,
    minHeight: 44, fontSize: 16 },
  status: { padding: 16 },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0007' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '93%' },
  sheetHeader: { minHeight: 55, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#8885' },
  sheetContent: { padding: 14, gap: 8 },
})
