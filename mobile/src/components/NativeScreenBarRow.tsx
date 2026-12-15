import { useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import Svg, { Path } from 'react-native-svg'
import { SCREEN_BAR_ICONS, type ScreenBar, type ScreenBarIcon, type ScreenBarItem, type ScreenBarMenuEntry } from '@nessie/screen-bar'
import { IpadNativeAccountButton, type IpadNativeAccount } from './IpadNativeAccountMenu'
import { NativeFocusModeButton } from './NativeFocusModeButton'
import { NativeTeamAvatar, NativeTeamName } from './NativeTeamAvatar'
import { rememberAndroidTeamPickerTrigger } from './NativeTeamPicker'
import { createIpadNativeChromeTheme, withOpacity } from '../lib/ipad-native-chrome'
import { nativeReadableForeground } from '../lib/native-readable-foreground'
import { nativeScreenBarItemSlots, partitionNativeScreenBarItems } from '../lib/native-screen-bar'
import { useNativeCopy } from '../i18n/native'

export type NativeScreenBarRowProps = {
  bar: ScreenBar | null
  layerKey: string | null
  slotBudget: number
  showLeading?: boolean
  showTeamName: boolean
  width: number
  accentColor: string
  account: IpadNativeAccount
  dark: boolean
  headerSurface: string
  headerText: string
  onAccentColor?: string
  dangerColor?: string
  onAction: (layerKey: string, id: string, itemId?: string) => void
  onBack: (layerKey: string) => void
  onMenu: (layerKey: string, menuId: string | null, itemIds?: readonly string[]) => void
  teamAvatarUrl: string | null
  teamName: string | null
}

const BackChevron = ({ color }: { color: string }) => (
  <Svg height={20} viewBox="0 0 24 24" width={20}>
    <Path d="m15.5 19-7-7 7-7" fill="none" stroke={color}
      strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.1} />
  </Svg>
)

type NativeMenuEntry =
  | { kind: 'separator'; key: string }
  | { kind: 'note'; key: string; label: string }
  | {
    kind: 'action'
    key: string
    label: string
    detail?: string | null
    icon: ScreenBarIcon | null
    checked?: boolean | null
    disabled?: boolean
    danger?: boolean
    hasSubmenu?: boolean
    onPress: () => void
  }

const fromMenuEntries = (
  layerKey: string, menuId: string, entries: readonly ScreenBarMenuEntry[],
  onAction: NativeScreenBarRowProps['onAction'], close: () => void,
): NativeMenuEntry[] => entries.map((entry, index) => {
  if (entry.kind === 'separator') return { kind: 'separator', key: `${entry.id}-${index}` }
  if (entry.kind === 'note') return { kind: 'note', key: `${entry.id}-${index}`, label: entry.label }
  return {
    kind: 'action',
    key: `${entry.id}-${index}`,
    label: entry.label,
    detail: entry.detail,
    icon: entry.icon,
    checked: entry.checked,
    disabled: entry.disabled,
    onPress: () => {
      close()
      onAction(layerKey, menuId, entry.id)
    },
  }
})

/** One set of native item controls, shared by phone layers and tablet shell chrome. */
export const NativeScreenBarRow = ({
  bar, layerKey, slotBudget, showLeading = true, showTeamName, accentColor, account, dark,
  headerSurface, headerText, onAccentColor, dangerColor,
  onAction, onBack, teamAvatarUrl, teamName,
}: NativeScreenBarRowProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const teamTrigger = useRef<View>(null)
  const [teamWidth, setTeamWidth] = useState(0)
  const [nativeMenu, setNativeMenu] = useState<{ title: string; entries: NativeMenuEntry[] } | null>(null)
  const { visible, overflow } = useMemo(
    () => partitionNativeScreenBarItems(bar?.items ?? [], slotBudget), [bar, slotBudget],
  )
  const theme = createIpadNativeChromeTheme({
    activeForegroundColor: onAccentColor ?? headerText, activeTintColor: accentColor, dark,
    inactiveTintColor: withOpacity(headerText, 0.78), surfaceColor: headerSurface,
  })
  const circle = onAccentColor ? {
    backgroundColor: withOpacity(headerText, 0.10),
    borderColor: withOpacity(headerText, 0.18),
  } : {
    backgroundColor: dark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.9)',
    borderColor: dark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.06)',
  }
  const openOverflowMenu = (activeLayer: string): void => {
    setNativeMenu({
      title: copy.toolbar.moreActions,
      entries: overflow.map((item, index): NativeMenuEntry => ({
        kind: 'action',
        key: `${item.id}-${index}`,
        label: item.accessibilityLabel ?? item.label,
        icon: item.icon,
        checked: item.kind === 'toggle' ? item.checked : item.selected,
        disabled: item.disabled,
        danger: item.tone === 'danger',
        hasSubmenu: item.kind === 'menu' && item.entries.length > 0,
        onPress: () => {
          if (item.kind === 'menu' && item.entries.length > 0) {
            setNativeMenu({
              title: item.accessibilityLabel ?? item.label,
              entries: fromMenuEntries(activeLayer, item.id, item.entries, onAction, () => setNativeMenu(null)),
            })
            return
          }
          setNativeMenu(null)
          onAction(activeLayer, item.id)
        },
      })),
    })
  }
  const pressItem = (item: ScreenBarItem): void => {
    if (item.disabled || layerKey === null) return
    if (item.kind === 'menu') {
      if (item.entries.length > 0) {
        setNativeMenu({
          title: item.accessibilityLabel ?? item.label,
          entries: fromMenuEntries(layerKey, item.id, item.entries, onAction, () => setNativeMenu(null)),
        })
      }
      return
    }
    onAction(layerKey, item.id)
  }
  const menuBg = dark ? '#1f1f23' : '#ffffff'
  const menuInk = dark ? '#f5f5f5' : '#1a1a1a'
  const menuMuted = dark ? 'rgba(245,245,245,0.68)' : 'rgba(26,26,26,0.65)'
  const menuDivider = dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)'
  const alertBadge = overflow.find(item => item.id === 'alerts')?.badge ?? 0
  const renderBadge = (value: number, active: boolean) => (
    <View style={[styles.badge, onAccentColor ? { backgroundColor: active ? onAccentColor : accentColor } : null]}>
      <Text style={[styles.badgeText, onAccentColor ? { color: active ? accentColor : onAccentColor } : null]}>
        {value}
      </Text>
    </View>
  )
  const renderItem = (item: ScreenBarItem): React.JSX.Element => {
    const label = item.accessibilityLabel ?? item.label
    if (item.kind === 'account') return (
      <View key={item.id} style={styles.slot}>
        <IpadNativeAccountButton {...account} accessibilityLabel={label} avatarForeground={headerText}
          disabled={item.disabled} selected={item.selected} onPress={() => pressItem(item)} theme={theme} />
      </View>
    )
    if (item.kind === 'focus') return (
      <View key={item.id} style={styles.slot}>
        <NativeFocusModeButton accessibilityLabel={label} disabled={item.disabled}
          activeBackgroundColor={theme.activeBackgroundColor} activeTintColor={theme.activeForegroundColor}
          enabled={item.checked} inactiveTintColor={theme.inactiveTintColor} onPress={() => pressItem(item)} />
      </View>
    )
    const glyph = item.icon === null ? null : SCREEN_BAR_ICONS[item.icon]
    const checked = item.kind === 'toggle' ? item.checked : undefined
    const active = Boolean(item.selected || checked)
    const foreground = active && onAccentColor ? onAccentColor : headerText
    const iconColor = item.tone === 'danger' ? onAccentColor
      ? nativeReadableForeground(active ? accentColor : headerSurface, dangerColor ?? '#e55353', foreground)
      : '#e55353' : foreground
    return (
      <Pressable accessibilityLabel={item.badge ? `${label}, ${item.badge}` : label}
        accessibilityRole={item.kind === 'toggle' ? 'switch' : item.kind === 'link' ? 'link' : 'button'}
        accessibilityState={{ disabled: item.disabled, selected: item.selected, checked }}
        disabled={item.disabled} key={item.id} onPress={() => pressItem(item)}
        style={({ pressed }) => [styles.slot, nativeScreenBarItemSlots(item) > 1 ? styles.textSlot : null,
          active ? { backgroundColor: theme.activeBackgroundColor } : null,
          { opacity: item.disabled ? 0.4 : pressed ? 0.55 : 1 }]}>
        {glyph ? <MaterialIcons color={iconColor} name={glyph} size={22} />
          : <Text numberOfLines={2} style={[styles.label, { color: foreground }]}>{item.label}</Text>}
        {item.badge !== null && item.badge > 0 ? renderBadge(item.badge, active) : null}
      </Pressable>
    )
  }
  const team = showLeading && bar?.leading?.kind === 'team'
  const occupied = visible.reduce(
    (slots, item) => slots + nativeScreenBarItemSlots(item), overflow.length ? 1 : 0,
  )
  const showChevron = teamWidth >= 30 + 4 + 22
  const labelWidth = teamWidth - 30 - 22 - 8
  // Back and trailing share one width, keeping the title physically centered.
  const sideWidth = team || !showLeading ? undefined
    : Math.max(44, (Number.isFinite(slotBudget) ? slotBudget : occupied) * 44)
  return (
    <View style={[styles.content, team ? { paddingHorizontal: 12 } : null]}>
      {!showLeading ? null : team ? (
        <Pressable accessibilityLabel={bar.leading?.label}
          accessibilityRole="button" ref={teamTrigger}
          onLayout={event => setTeamWidth(event.nativeEvent.layout.width)}
          onPress={() => {
            if (!layerKey) return
            if (Platform.OS === 'android') rememberAndroidTeamPickerTrigger(() => {
              if (!teamTrigger.current) return
              teamTrigger.current.focus()
              AccessibilityInfo.sendAccessibilityEvent(teamTrigger.current, 'focus')
            })
            onAction(layerKey, 'team', '16')
          }}
          style={({ pressed }) => [styles.team, pressed && { opacity: 0.6 }]}>
          <NativeTeamAvatar backgroundColor={withOpacity(headerText, 0.10)}
            imageUrl={teamAvatarUrl} label={teamName ?? copy.account.team} size={30}
            textColor={headerText} />
          {showTeamName && showChevron && <NativeTeamName name={teamName ?? copy.account.team} width={labelWidth}
            style={{ ...styles.teamName, color: headerText }} />}
          {showChevron && <MaterialIcons color={headerText} name="keyboard-arrow-down" size={22} />}
        </Pressable>
      ) : (
        <>
          <View style={{ width: sideWidth, paddingLeft: 12 }}>
            {bar?.leading?.kind === 'back' ? <Pressable accessibilityLabel={bar.leading.label}
              accessibilityRole="button" onPress={() => layerKey && onBack(layerKey)}
              style={({ pressed }) => [styles.circle, circle, pressed ? { opacity: 0.55 } : null]}>
              <BackChevron color={headerText} />
            </Pressable> : null}
          </View>
          <View pointerEvents="none" style={styles.titleLane}>
            <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: headerText }]}>
              {bar?.title}
            </Text>
            {bar?.subtitle ? <Text numberOfLines={1} style={[styles.subtitle, { color: headerText }]}>
              {bar.subtitle}
            </Text> : null}
          </View>
        </>
      )}
      <View style={[styles.trailing, !team ? { width: sideWidth } : null]}>
        {visible.filter((item) => item.kind !== 'account' && item.kind !== 'focus').map(renderItem)}
        {overflow.length ? <View style={styles.slot}>
          <Pressable accessibilityLabel={copy.toolbar.moreActions} accessibilityRole="button"
            accessibilityValue={alertBadge <= 0 ? undefined : { text: String(alertBadge) }}
            onPress={() => layerKey && openOverflowMenu(layerKey)}
            style={({ pressed }) => [
              team ? styles.slot : [styles.circle, circle],
              pressed ? { opacity: 0.55 } : null,
            ]}>
            <MaterialIcons color={headerText} name="more-horiz" size={team ? 22 : 20} />
            {alertBadge > 0 ? renderBadge(alertBadge, false) : null}
          </Pressable>
        </View> : null}
        {visible.filter((item) => item.kind === 'focus' || item.kind === 'account').map(renderItem)}
      </View>
      <Modal animationType="fade" onRequestClose={() => setNativeMenu(null)} transparent visible={nativeMenu !== null && layerKey !== null}>
        <View style={styles.menuBackdrop}>
          <Pressable accessible={false} onPress={() => setNativeMenu(null)} style={StyleSheet.absoluteFill} />
          <View accessibilityLabel={nativeMenu?.title} accessibilityRole="menu" accessibilityViewIsModal
            style={[styles.menuCard, { backgroundColor: menuBg, borderColor: menuDivider }]}>
            <ScrollView keyboardShouldPersistTaps="handled">
              {nativeMenu?.entries.map((entry) => {
                if (entry.kind === 'separator') {
                  return <View key={entry.key} style={[styles.menuSeparator, { backgroundColor: menuDivider }]} />
                }
                if (entry.kind === 'note') {
                  return <Text key={entry.key} style={[styles.menuNote, { color: menuMuted }]}>{entry.label}</Text>
                }
                const glyph = entry.icon ? SCREEN_BAR_ICONS[entry.icon] : null
                const tint = entry.danger ? (dangerColor ?? (dark ? '#ffb4ad' : '#c33232')) : menuInk
                return (
                  <Pressable accessibilityLabel={entry.label} accessibilityRole="menuitem"
                    accessibilityState={{ disabled: entry.disabled, selected: Boolean(entry.checked) }}
                    disabled={entry.disabled} key={entry.key} onPress={entry.onPress}
                    style={({ pressed }) => [
                      styles.menuRow,
                      entry.disabled ? { opacity: 0.45 }
                        : pressed ? { backgroundColor: withOpacity(menuInk, 0.08) } : null,
                    ]}>
                    {glyph ? <MaterialIcons color={tint} name={glyph} size={19} /> : null}
                    <View style={styles.menuLabelColumn}>
                      <Text numberOfLines={2} style={[styles.menuLabel, { color: tint }]}>{entry.label}</Text>
                      {entry.detail ? <Text numberOfLines={2} style={[styles.menuDetail, { color: menuMuted }]}>
                        {entry.detail}
                      </Text> : null}
                    </View>
                    {entry.checked ? <MaterialIcons color={accentColor} name="check" size={18} />
                      : entry.hasSubmenu ? <MaterialIcons color={menuMuted} name="chevron-right" size={18} />
                        : null}
                  </Pressable>
                )
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  content: { alignItems: 'center', flex: 1, flexDirection: 'row' },
  circle: { alignItems: 'center', borderRadius: 19, borderWidth: StyleSheet.hairlineWidth,
    height: 38, justifyContent: 'center', width: 38 },
  slot: { alignItems: 'center', borderRadius: 16, height: 44, justifyContent: 'center', width: 44 },
  textSlot: { paddingHorizontal: 4, width: 88 },
  label: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  title: { fontSize: 15, fontWeight: '700' },
  subtitle: { fontSize: 12, opacity: 0.75 },
  titleLane: { alignItems: 'center', flex: 1, minWidth: 0 },
  trailing: { alignItems: 'center', flexDirection: 'row', justifyContent: 'flex-end' },
  team: { alignItems: 'center', flex: 1, flexDirection: 'row', minWidth: 46, gap: 4 },
  teamName: { flexShrink: 1, fontSize: 17, fontWeight: '700' },
  badge: { backgroundColor: '#c33232', borderRadius: 10, right: 0, top: 0, position: 'absolute', paddingHorizontal: 4 },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  menuBackdrop: { backgroundColor: 'rgba(0,0,0,0.28)', flex: 1, justifyContent: 'flex-start', alignItems: 'flex-end',
    paddingTop: 56, paddingHorizontal: 12 },
  menuCard: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, maxHeight: 420, minWidth: 220, maxWidth: 320,
    paddingVertical: 6, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  menuRow: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 44, paddingHorizontal: 14, paddingVertical: 8 },
  menuLabelColumn: { flex: 1, minWidth: 0 },
  menuLabel: { fontSize: 15, fontWeight: '500' },
  menuDetail: { fontSize: 12, marginTop: 2 },
  menuSeparator: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  menuNote: { fontSize: 12, paddingHorizontal: 14, paddingVertical: 6 },
})
