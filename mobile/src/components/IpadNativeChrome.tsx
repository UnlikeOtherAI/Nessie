import { useCallback, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native'
import { SHELL_LAYER_KEY, type ScreenBar } from '@nessie/screen-bar'
import { type IpadNativeAccount } from './IpadNativeAccountMenu'
import { IpadNativeTeamSwitcher } from './IpadNativeTeamSwitcher'
import { IpadNativeChromeSurface } from './IpadNativeChromeSurface'
import { NativeScreenBarRow } from './NativeScreenBarRow'
import { nativeTabletBarRowWidth, nativeTabletBarSlotBudget } from '../lib/native-screen-bar'
import {
  getIpadTopChromeLayout, getIpadTeamMenuAnchorLeft, IPAD_NATIVE_CHROME_GAP,
  type IpadNativeChromeTheme, type IpadTopChromeMode,
} from '../lib/ipad-native-chrome'

type Props = {
  account: IpadNativeAccount
  bar: ScreenBar | null
  insetLeft: number
  insetRight: number
  leadingReservedWidth: number
  onAction: (layerKey: string, id: string, itemId?: string) => void
  onBack: (layerKey: string) => void
  onMenu: (layerKey: string, menuId: string | null, itemIds?: readonly string[]) => void
  theme: IpadNativeChromeTheme
  dark: boolean
  top: number
  windowWidth: number
  teamAvatarUrl: string | null
  teamName: string | null
  showTeamName: boolean
}

/** The native tablet toolbar keeps its controls; section navigation belongs to the web rail. */
export const IpadNativeChrome = ({
  account, bar, insetLeft, insetRight, leadingReservedWidth,
  onAction, onBack, onMenu, theme, dark, top, windowWidth, teamAvatarUrl, teamName, showTeamName,
}: Props): React.JSX.Element => {
  const [measuredControls, setMeasuredControls] = useState<Partial<Record<IpadTopChromeMode, number>>>({})
  const layout = getIpadTopChromeLayout({
    compactControlsWidth: measuredControls.compact ?? nativeTabletBarRowWidth(bar?.items ?? [], 'compact') + IPAD_NATIVE_CHROME_GAP,
    fullControlsWidth: measuredControls.full ?? nativeTabletBarRowWidth(bar?.items ?? [], 'full') + IPAD_NATIVE_CHROME_GAP,
    hasTeam: bar?.leading?.kind === 'team',
    iconControlsWidth: measuredControls.icons ?? nativeTabletBarRowWidth(bar?.items ?? [], 'icons') + IPAD_NATIVE_CHROME_GAP,
    insetLeft, insetRight, leadingReservedWidth, screenWidth: windowWidth, trailingReservedWidth: 0,
  })
  const onControlsLayout = useCallback((event: LayoutChangeEvent): void => {
    const width = Math.round(event.nativeEvent.layout.width)
    setMeasuredControls((current) => current[layout.mode] === width ? current : { ...current, [layout.mode]: width })
  }, [layout.mode])
  const itemRowWidth = nativeTabletBarRowWidth(bar?.items ?? [], layout.mode)
  const teamLeft = insetLeft + leadingReservedWidth + IPAD_NATIVE_CHROME_GAP
  return (
    <>
      <View pointerEvents="box-none" style={[styles.layer, { top }]}>
        <View onLayout={onControlsLayout} style={[styles.controls, { right: insetRight + IPAD_NATIVE_CHROME_GAP }]}>
          <IpadNativeChromeSurface style={{ width: itemRowWidth }} theme={theme}>
            <NativeScreenBarRow accentColor={theme.activeTintColor} account={account} bar={bar}
              dark={dark} headerSurface={theme.backgroundColor} headerText={theme.inactiveTintColor}
              layerKey={SHELL_LAYER_KEY} onAction={onAction} onBack={onBack} onMenu={onMenu}
              showLeading={false} showTeamName={false}
              slotBudget={nativeTabletBarSlotBudget(layout.mode)} teamAvatarUrl={teamAvatarUrl}
              teamName={teamName} width={windowWidth} />
          </IpadNativeChromeSurface>
        </View>
      </View>
      {bar?.leading?.kind === 'team' && layout.teamWidth !== null ? (
        <IpadNativeTeamSwitcher imageUrl={teamAvatarUrl} left={teamLeft} maxWidth={layout.teamWidth}
          name={teamName ?? ''} showName={showTeamName} accessibilityLabel={bar.leading.label}
          onPress={() => onAction(SHELL_LAYER_KEY, 'team', String(getIpadTeamMenuAnchorLeft(teamLeft)))}
          theme={theme} top={top} />
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', gap: IPAD_NATIVE_CHROME_GAP, position: 'absolute' },
  layer: { height: 42, left: 0, position: 'absolute', right: 0, zIndex: 20 },
})
