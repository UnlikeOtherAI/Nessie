import { useCallback, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import Svg, { Path } from 'react-native-svg'
import { SCREEN_BAR_ICONS, type ScreenBar, type ScreenBarItem } from '@nessie/screen-bar'
import { IpadNativeAccountButton, type IpadNativeAccount } from './IpadNativeAccountMenu'
import { NativeFocusModeButton } from './NativeFocusModeButton'
import { NativeTeamAvatar } from './NativeTeamAvatar'
import { NativeBarOverflow } from './NativeBarOverflow'
import { createIpadNativeChromeTheme, withOpacity } from '../lib/ipad-native-chrome'
import { nativeBarMenuRows, nativeBarSheetRows, nativeScreenBarItemSlots, partitionNativeScreenBarItems } from '../lib/native-screen-bar'
import { useNativeCopy } from '../i18n/native'

export type NativeScreenBarRowProps = {
  bar: ScreenBar | null
  layerKey: string | null
  slotBudget: number
  showLeading?: boolean
  width: number
  accentColor: string
  account: IpadNativeAccount
  dark: boolean
  headerSurface: string
  headerText: string
  onAction: (layerKey: string, id: string, itemId?: string) => void
  onBack: (layerKey: string) => void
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
  bar, layerKey, slotBudget, showLeading = true, width, accentColor, account, dark, headerSurface, headerText,
  onAction, onBack, teamAvatarUrl, teamName,
}: NativeScreenBarRowProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const [sheet, setSheet] = useState<string | null>(null)
  const { visible, overflow } = useMemo(
    () => partitionNativeScreenBarItems(bar?.items ?? [], slotBudget), [bar, slotBudget],
  )
  const menu = bar?.items.find((item) => item.id === sheet && item.kind === 'menu')
  const rows = useMemo(() => menu?.kind === 'menu' ? nativeBarMenuRows(menu.entries)
    : nativeBarSheetRows(overflow), [menu, overflow])
  const closeSheet = useCallback(() => setSheet(null), [])
  const chooseItem = useCallback((id: string): void => {
    if (!layerKey) return
    if (menu?.kind === 'menu') {
      const entry = menu.entries.find((candidate) => candidate.id === id)
      if (entry?.kind !== 'item' || entry.disabled || menu.disabled) return
      setSheet(null)
      onAction(layerKey, menu.id, id)
      return
    }
    const item = bar?.items.find((candidate) => candidate.id === id)
    if (!item || item.disabled) return
    if (item.kind === 'menu') setSheet(item.id)
    else { setSheet(null); onAction(layerKey, item.id) }
  }, [bar, layerKey, menu, onAction])
  const theme = createIpadNativeChromeTheme({
    activeForegroundColor: headerText, activeTintColor: accentColor, dark,
    inactiveTintColor: withOpacity(headerText, 0.78), surfaceColor: headerSurface,
  })
  const circle = {
    backgroundColor: dark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.9)',
    borderColor: dark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.06)',
  }
  const pressItem = (item: ScreenBarItem): void => {
    if (item.disabled || layerKey === null) return
    if (item.kind === 'menu') setSheet(item.id)
    else onAction(layerKey, item.id)
  }
  const renderItem = (item: ScreenBarItem): React.JSX.Element => {
    const label = item.accessibilityLabel ?? item.label
    if (item.kind === 'account') return (
      <View key={item.id} style={styles.slot}>
        <IpadNativeAccountButton {...account} accessibilityLabel={label} disabled={item.disabled}
          selected={item.selected} onPress={() => pressItem(item)} theme={theme} />
      </View>
    )
    if (item.kind === 'focus') return (
      <View key={item.id} style={styles.slot}>
        <NativeFocusModeButton accessibilityLabel={label} disabled={item.disabled}
          activeBackgroundColor={theme.activeBackgroundColor} activeTintColor={headerText}
          enabled={item.checked} inactiveTintColor={theme.inactiveTintColor} onPress={() => pressItem(item)} />
      </View>
    )
    const glyph = item.icon === null ? null : SCREEN_BAR_ICONS[item.icon]
    const checked = item.kind === 'toggle' ? item.checked : undefined
    return (
      <Pressable accessibilityLabel={item.badge ? `${label}, ${item.badge}` : label}
        accessibilityRole={item.kind === 'toggle' ? 'switch' : item.kind === 'link' ? 'link' : 'button'}
        accessibilityState={{ disabled: item.disabled, selected: item.selected, checked }}
        disabled={item.disabled} key={item.id} onPress={() => pressItem(item)}
        style={({ pressed }) => [styles.slot, nativeScreenBarItemSlots(item) > 1 ? styles.textSlot : null,
          (item.selected || checked) ? { backgroundColor: theme.activeBackgroundColor } : null,
          { opacity: item.disabled ? 0.4 : pressed ? 0.55 : 1 }]}>
        {glyph ? <MaterialIcons color={item.tone === 'danger' ? '#e55353' : headerText} name={glyph} size={22} />
          : <Text numberOfLines={2} style={[styles.label, { color: headerText }]}>{item.label}</Text>}
        {item.badge ? <View style={styles.badge}><Text style={styles.badgeText}>{item.badge}</Text></View> : null}
      </Pressable>
    )
  }
  const team = showLeading && bar?.leading?.kind === 'team'
  const occupied = visible.reduce(
    (slots, item) => slots + nativeScreenBarItemSlots(item), overflow.length ? 1 : 0,
  )
  const showTeamName = width - occupied * 44 - 24 - 46 >= 72
  // Back and trailing share one width, keeping the title physically centered.
  const sideWidth = team || !showLeading ? undefined
    : Math.max(44, (Number.isFinite(slotBudget) ? slotBudget : occupied) * 44)
  return (
    <View style={[styles.content, team ? { paddingHorizontal: 12 } : null]}>
      {!showLeading ? null : team ? (
        <Pressable accessibilityLabel={bar.leading?.label} accessibilityRole="button"
          onPress={() => layerKey && onAction(layerKey, 'team', '16')}
          style={({ pressed }) => [styles.team, pressed ? { opacity: 0.6 } : null]}>
          <NativeTeamAvatar backgroundColor={withOpacity(accentColor, 0.45)} imageUrl={teamAvatarUrl}
            label={teamName ?? copy.account.team} size={30} textColor={headerText} />
          {showTeamName ? <Text numberOfLines={1} style={[styles.teamName, { color: headerText }]}>
            {teamName ?? copy.account.team}
          </Text> : null}
          <MaterialIcons color={headerText} name="keyboard-arrow-down" size={22} />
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
            onPress={() => setSheet('@overflow')} style={({ pressed }) => [
              team ? styles.slot : [styles.circle, circle],
              pressed ? { opacity: 0.55 } : null,
            ]}>
            <MaterialIcons color={headerText} name="more-horiz" size={team ? 22 : 20} />
          </Pressable>
        </View> : null}
        {visible.filter((item) => item.kind === 'focus' || item.kind === 'account').map(renderItem)}
      </View>
      {sheet !== null && layerKey !== null && (sheet === '@overflow' || menu) ? (
        <NativeBarOverflow accent={accentColor} entries={rows} onClose={closeSheet} onSelect={chooseItem}
          surface={headerSurface} text={headerText} title={menu?.label ?? bar?.title ?? ''} />
      ) : null}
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
})
