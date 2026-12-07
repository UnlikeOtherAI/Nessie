import { type ReactNode } from 'react'
import {
  ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type TextInputProps,
} from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { SafeAreaView } from 'react-native-safe-area-context'

import { chatText } from './strings'
import { workspaceTheme as colors } from './workspace-theme'

export { workspaceTheme as colors } from './workspace-theme'

type Colors = Record<string, string>
type IconName = React.ComponentProps<typeof MaterialIcons>['name']

export function ChatButton({
  palette, title, onPress, disabled, selected, icon, emphasis, danger, row, disclosure, compact,
}: {
  palette: Colors; title: string; onPress: () => void; disabled?: boolean; selected?: boolean
  icon?: IconName; emphasis?: boolean; danger?: boolean; row?: boolean; disclosure?: boolean; compact?: boolean
}) {
  const theme = colors(palette)
  const ink = emphasis ? theme.onAccent : danger ? theme.danger : theme.ink
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} onPress={onPress}
    disabled={disabled} android_ripple={{ color: theme.controlPressed }}
    style={[styles.button, row && [styles.groupRow, workspaceDivider(palette)],
      emphasis && { backgroundColor: theme.accent },
      disabled && styles.disabled]}>
    {icon && <MaterialIcons name={icon} size={20} color={danger || emphasis ? ink : theme.muted} />}
    <Text style={[styles.buttonTitle, { color: ink }, row && styles.fill, compact && styles.small,
      selected && styles.bold]}>{title}</Text>
    {selected ? <MaterialIcons name="check" size={19} color={theme.link} />
      : disclosure ? <MaterialIcons name="chevron-right" size={20} color={theme.muted} /> : null}
  </Pressable>
}

export function WorkspaceIconButton({ palette, name, title, onPress, disabled, rail, emphasis }: {
  palette: Colors; name: IconName; title: string; onPress: () => void; disabled?: boolean
  rail?: boolean; emphasis?: boolean
}) {
  const theme = colors(palette)
  const ink = emphasis ? theme.onAccent : rail ? theme.railInk : theme.link
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled }}
    style={[styles.iconButton, emphasis && { backgroundColor: theme.accent }, disabled && styles.disabled]}
    android_ripple={{ color: rail ? theme.railPressed : theme.controlPressed, borderless: !emphasis }}
    onPress={onPress} disabled={disabled}>
    <MaterialIcons name={name} size={22} color={ink} />
  </Pressable>
}

export const workspaceDivider = (palette: Colors) =>
  ({ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors(palette).divider })

export function WorkspaceGroup({ palette, children }: { palette: Colors; children: ReactNode }) {
  return <View style={[styles.group, { backgroundColor: colors(palette).surface }]}>{children}</View>
}

export function WorkspaceRow({ palette, title, preview, leading, accessory, onPress, bold, selected }: {
  palette: Colors; title: string; preview?: string; leading?: ReactNode; accessory?: ReactNode; onPress: () => void
  bold?: boolean; selected?: boolean
}) {
  const theme = colors(palette)
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    android_ripple={{ color: theme.controlPressed }} style={[styles.row, workspaceDivider(palette)]}>
    {leading}
    <View style={styles.fill}>
      <Text style={[styles.title, { color: theme.ink }, (bold || selected) && styles.bold]}
        numberOfLines={2}>{title}</Text>
      {preview ? <Text style={[styles.preview, { color: theme.muted }]} numberOfLines={3}>{preview}</Text> : null}
    </View>
    {accessory}
    {selected && <MaterialIcons name="check" size={18} color={theme.link} />}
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
  return <TextInput {...props} placeholderTextColor={theme.muted} selectionColor={theme.selection}
    cursorColor={theme.link}
    style={[styles.input, { color: theme.ink, borderColor: theme.divider, backgroundColor: theme.surface },
      props.style]} />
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
  if (pending) return <ActivityIndicator color={colors(palette).link} style={styles.status} />
  return empty ? <View style={styles.status}>
    <WorkspaceText palette={palette} muted>{empty}</WorkspaceText>
  </View> : null
}

export function WorkspaceSheet({ palette, title, onClose, children, leading, trailing }: {
  palette: Colors; title: string; onClose: () => void; children: ReactNode
  leading?: ReactNode; trailing?: ReactNode
}) {
  const theme = colors(palette)
  return <Modal transparent animationType="slide" onRequestClose={onClose}>
    <View style={[styles.scrim, { backgroundColor: theme.scrim }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
      <SafeAreaView edges={['bottom']} accessibilityViewIsModal
        style={[styles.sheet, { backgroundColor: theme.surface }]}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.controlSurface }]} />
        <View style={[styles.sheetHeader, workspaceDivider(palette), { backgroundColor: theme.surface }]}>
          <View style={styles.sheetLeading}>{leading}</View>
          <Text accessibilityRole="header" style={[styles.sheetTitle, { color: theme.ink }]}>{title}</Text>
          <View style={styles.sheetTrailing}>
            {trailing ?? <ChatButton palette={palette} title={chatText(palette, 'Done')} onPress={onClose} />}
          </View>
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
})

const styles = StyleSheet.create({
  fill: { flex: 1 },
  title: { fontSize: 17 },
  preview: { fontSize: 15, marginTop: 2 },
  small: { fontSize: 13 },
  bold: { fontWeight: '600' },
  button: { paddingHorizontal: 12, minHeight: 44, flexDirection: 'row', alignItems: 'center',
    gap: 8, borderRadius: 10 },
  buttonTitle: { fontSize: 16, flexShrink: 1 },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  group: { borderRadius: 12, overflow: 'hidden' },
  groupRow: { paddingHorizontal: 16, minHeight: 46 },
  disabled: { opacity: 0.52 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50,
    paddingHorizontal: 16, paddingVertical: 10 },
  input: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8,
    minHeight: 44, fontSize: 17 },
  status: { padding: 16 },
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '93%', overflow: 'hidden' },
  sheetHeader: { minHeight: 54, paddingHorizontal: 6, paddingVertical: 3, flexDirection: 'row', alignItems: 'center' },
  sheetLeading: { flex: 1, alignItems: 'flex-start' },
  sheetTrailing: { flex: 1, alignItems: 'flex-end' },
  sheetTitle: { flex: 1.8, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  sheetContent: { padding: 16, gap: 14 },
})
