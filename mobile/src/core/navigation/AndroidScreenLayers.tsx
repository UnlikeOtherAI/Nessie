import { useState, useSyncExternalStore } from 'react'
import { StyleSheet, useWindowDimensions, type ViewStyle } from 'react-native'
import type { NativeChatAction } from '../../../modules/nessie-chat'
import { AndroidPage } from '../../components/AndroidPages'
import { androidPageColumns } from '../../lib/android-pages'
import type { AndroidLayer, AndroidScreens } from './android-screens'

type Props = {
  screens: AndroidScreens
  /** `nativeChatPalette` with the dock's clearance. */
  palette: Record<string, string>
  /** More or the team picker is over the screens. */
  covered: boolean
  receive(event: NativeChatAction): void
}

/** The limits `ShellColumns.kt` gives the person who widens the list. */
const WIDEST_PERCENT = 40
const NARROWEST = 280

/** Draws what `AndroidScreens` says is open. Every layer is one Compose view, filling the frame. */
export function AndroidScreenLayers({ screens, palette, covered, receive }: Props) {
  const { address, list, screens: layers, sheet } = useSyncExternalStore(screens.subscribe, screens.getView)
  const { width } = useWindowDimensions()
  const [percent, setPercent] = useState<number>()
  const { menuWidth, channelsWidth } = androidPageColumns(address ?? undefined, width, list !== null, percent)
  const clearance = Number(palette.clearance) || 0
  // A window narrower than a tablet's still keeps the Clients list the core asked for: a third of it, as on iOS.
  const listWidth = menuWidth > 0 || !list ? menuWidth : Math.min(260, Math.floor(width * 0.35))

  const draw = (layer: AndroidLayer, place: ViewStyle, extra: Record<string, string>) => {
    const presented = layer.shown && !covered && (sheet === null || layer === sheet)
    return <AndroidPage key={layer.key} owner={layer.owner} presented={presented} column={layer.column}
      palette={{ ...palette, core: 'true', ...extra, ...layer.palette }}
      style={[StyleSheet.absoluteFill, place, { opacity: layer.shown ? 1 : 0 }]}
      pointerEvents={presented ? 'auto' : 'none'}
      accessibilityElementsHidden={!presented} importantForAccessibility={presented ? 'auto' : 'no-hide-descendants'}
      onAction={({ nativeEvent }) => {
        // A view that is being given another session still sends for the last one.
        if (nativeEvent.owner !== layer.owner) return
        if (nativeEvent.id !== 'resize-sidebar') return receive(nativeEvent)
        const next = Number(nativeEvent.value)
        if (Number.isInteger(next) && next >= 1 && next <= WIDEST_PERCENT) setPercent(next)
      }} />
  }

  return <>
    {list && listWidth > 0 && draw(list, { right: undefined, width: listWidth, bottom: list.column ? clearance : 0 }, {
      sidebarPercent: String(Math.round(100 * listWidth / width)),
      sidebarMinimum: String(Math.ceil(100 * NARROWEST / width)),
    })}
    {layers.map(layer => draw(layer, { left: listWidth, bottom: layer.column ? clearance : 0 }, {
      channelsWidth: String(channelsWidth), besideList: String(listWidth > 0),
    }))}
    {sheet && draw(sheet, {}, {})}
  </>
}
