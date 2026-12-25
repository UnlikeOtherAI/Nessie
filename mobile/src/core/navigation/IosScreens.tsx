import { StyleSheet } from 'react-native'
import type { NativeChatAction } from '../../../modules/nessie-chat'
import {
  hasCreationPresenter, NativeCreationPresentation, presentsCreation, Screen,
} from '../../components/NativeScreens'

type Drawn = { palette: Record<string, string>; receive(event: NativeChatAction): void }

/** The app's navigation stack (`PhoneStack.swift`), and on an iPad the work app's two columns beside it. */
export const StackView = ({ family, palette, receive }: Drawn & { family: boolean }) => Screen
  ? <Screen owner={family ? 'family-stack' : 'stack'} palette={palette} style={StyleSheet.absoluteFill}
    onAction={({ nativeEvent }) => receive(nativeEvent)} />
  : null

/** A sheet UIKit presents over the stack. Its view here only says which one; taking it away closes the sheet. */
export const IosSheet = ({ address, owner, palette, receive }: Drawn & { address: string; owner: string | null }) => {
  if (!Screen || !owner) return null
  if (hasCreationPresenter && presentsCreation(address)) {
    return <NativeCreationPresentation owner={owner} palette={palette} />
  }
  return <Screen owner={owner} palette={palette} style={styles.anchor} onAction={({ nativeEvent }) => {
    if (nativeEvent.owner === owner) receive(nativeEvent)
  }} />
}

const styles = StyleSheet.create({ anchor: { position: 'absolute', height: 1, width: 1 } })
