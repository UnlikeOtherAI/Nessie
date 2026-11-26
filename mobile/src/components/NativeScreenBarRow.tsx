import { useMemo, useRef } from 'react'
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import Svg, { Path } from 'react-native-svg'
import { SCREEN_BAR_ICONS, type ScreenBar, type ScreenBarItem } from '@nessie/screen-bar'
import { IpadNativeAccountButton, type IpadNativeAccount } from './IpadNativeAccountMenu'
import { NativeFocusModeButton } from './NativeFocusModeButton'
import { NativeTeamAvatar, NativeTeamName } from './NativeTeamAvatar'
import { rememberAndroidTeamPickerTrigger } from './NativeTeamPicker'
import { createIpadNativeChromeTheme, withOpacity } from '../lib/ipad-native-chrome'
import { nativeReadableForeground } from '../lib/native-readable-foreground'
import { partitionNativeScreenBarItems } from '../lib/native-screen-bar'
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
  onTeam?: () => void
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

/** One set of native item controls, shared by phone layers and tablet shell chrome. */
export const NativeScreenBarRow = ({
  bar, layerKey, slotBudget, showLeading = true, showTeamName, width, accentColor, account, dark,
  headerSurface, headerText, onAccentColor, dangerColor,
  onAction, onBack, onMenu, onTeam, teamAvatarUrl, teamName,
}: NativeScreenBarRowProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const teamTrigger = useRef<View>(null)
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
  const pressItem = (item: ScreenBarItem): void => {
    if (item.disabled || layerKey === null) return
    if (item.kind === 'menu') onMenu(layerKey, item.id)
    else onAction(layerKey, item.id)
  }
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
        style={({ pressed }) => [styles.slot, item.primary && !glyph ? styles.textSlot : null,
          active ? { backgroundColor: theme.activeBackgroundColor } : null,
          { opacity: item.disabled ? 0.4 : pressed ? 0.55 : 1 }]}>
        {glyph ? <MaterialIcons color={iconColor} name={glyph} size={22} />
          : <Text numberOfLines={1} style={[styles.label, { color: foreground }]}>{item.label}</Text>}
        {item.badge ? (
          <View style={[styles.badge, onAccentColor
            ? { backgroundColor: active ? onAccentColor : accentColor } : null]}>
            <Text style={[styles.badgeText, onAccentColor
              ? { color: active ? accentColor : onAccentColor } : null]}>{item.badge}</Text>
          </View>
        ) : null}
      </Pressable>
    )
  }
  const rootTeam = bar?.leading?.kind === 'team'
  const team = showLeading && Boolean(bar && (rootTeam || (onTeam && teamName)))
  const hasBack = bar?.leading?.kind === 'back'
  const occupied = visible.reduce((slots, item) => slots + (item.primary && !item.icon
    && item.kind !== 'account' && item.kind !== 'focus' ? 2 : 1), overflow.length ? 1 : 0)
  const labelWidth = width - occupied * 44 - 24 - 64 - (rootTeam ? 0 : (hasBack ? 44 : 0) + 80)
  // Back and trailing share one width, keeping the title physically centered.
  const sideWidth = team || !showLeading ? undefined
    : Math.max(44, (Number.isFinite(slotBudget) ? slotBudget : occupied) * 44)
  return (
    <View style={[styles.content, team ? { paddingHorizontal: 12 } : null]}>
      {!showLeading ? null : team ? (
        <>
        {hasBack && <Pressable accessibilityRole="button" accessibilityLabel={bar?.leading?.label}
          style={styles.slot} onPress={() => layerKey && onBack(layerKey)}>
          <BackChevron color={headerText} />
        </Pressable>}
        <Pressable accessibilityLabel={rootTeam ? bar?.leading?.label : copy.account.switchTeam}
          accessibilityRole="button" ref={teamTrigger}
          onPress={() => {
            if (!layerKey) return
            if (Platform.OS === 'android') rememberAndroidTeamPickerTrigger(() => {
              if (!teamTrigger.current) return
              teamTrigger.current.focus()
              AccessibilityInfo.sendAccessibilityEvent(teamTrigger.current, 'focus')
            })
            if (rootTeam) onAction(layerKey, 'team', '16')
            else onTeam?.()
          }}
          style={({ pressed }) => [styles.team, !rootTeam && styles.detailTeam, pressed && { opacity: 0.6 }]}>
          <NativeTeamAvatar backgroundColor={withOpacity(headerText, 0.10)}
            imageUrl={teamAvatarUrl} label={teamName ?? copy.account.team} size={30}
            textColor={headerText} />
          {showTeamName && <NativeTeamName name={teamName ?? copy.account.team} width={labelWidth}
            style={{ ...styles.teamName, color: headerText }} />}
          <MaterialIcons color={headerText} name="keyboard-arrow-down" size={22} />
        </Pressable>
        {!rootTeam && <View pointerEvents="none" style={styles.titleLane}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: headerText }]}>
            {bar?.title}
          </Text>
          {bar?.subtitle ? <Text numberOfLines={1} style={[styles.subtitle, { color: headerText }]}>
            {bar.subtitle}
          </Text> : null}
        </View>}
        </>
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
            onPress={() => layerKey && onMenu(layerKey, null, overflow.map((item) => item.id))}
            style={({ pressed }) => [styles.circle, circle,
              pressed ? { opacity: 0.55 } : null]}>
            <MaterialIcons color={headerText} name="more-horiz" size={20} />
          </Pressable>
        </View> : null}
        {visible.filter((item) => item.kind === 'focus' || item.kind === 'account').map(renderItem)}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  content: { alignItems: 'center', flex: 1, flexDirection: 'row' },
  circle: { alignItems: 'center', borderRadius: 19, borderWidth: StyleSheet.hairlineWidth,
    height: 38, justifyContent: 'center', width: 38 },
  slot: { alignItems: 'center', borderRadius: 16, height: 44, justifyContent: 'center', width: 44 },
  textSlot: { paddingHorizontal: 4, width: 88 },
  label: { fontSize: 15, fontWeight: '600' },
  title: { fontSize: 15, fontWeight: '700' },
  subtitle: { fontSize: 12, opacity: 0.75 },
  titleLane: { alignItems: 'center', flex: 1, minWidth: 0 },
  trailing: { alignItems: 'center', flexDirection: 'row', justifyContent: 'flex-end' },
  team: { alignItems: 'center', flex: 1, flexDirection: 'row', minWidth: 46, gap: 4 },
  detailTeam: { flex: 0, flexShrink: 0 },
  teamName: { flexShrink: 1, fontSize: 17, fontWeight: '700' },
  badge: { backgroundColor: '#c33232', borderRadius: 10, right: 0, top: 0, position: 'absolute', paddingHorizontal: 4 },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
})
