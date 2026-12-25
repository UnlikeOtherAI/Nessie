import { Platform, StyleSheet } from 'react-native'
import type { NativeChatAction } from '../../../modules/nessie-chat'
import { AndroidPage } from '../../components/AndroidPages'
import { Screen } from '../../components/NativeScreens'
import type { Hold } from './hold'

type Props = { hold: Hold; palette: Record<string, string>; receive(event: NativeChatAction): void }

/** Why the organisation may not use Nessie now, and what the person can do about it. */
export function HoldScreen({ hold: { access, owner }, palette, receive }: Props) {
  const drawn = {
    owner, palette: { ...palette, core: 'true', billingAccess: access }, style: StyleSheet.absoluteFill,
    onAction: ({ nativeEvent }: { nativeEvent: NativeChatAction }) => {
      if (nativeEvent.owner === owner) receive(nativeEvent)
    },
  }
  if (Platform.OS === 'android') return <AndroidPage {...drawn} presented />
  return Screen ? <Screen {...drawn} /> : null
}
