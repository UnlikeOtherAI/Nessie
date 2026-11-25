import { useRef, useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { loadNativeChatView, type NativeChatAction } from '../../modules/nessie-chat'
import { ADMIN_URL } from '../app-variant'
import { isNativeFileExportSource } from '../lib/native-file-export'

const installed = Platform.OS === 'ios' && requireOptionalNativeModule<{ teamPickerVersion?: number }>('NessieChat')?.teamPickerVersion === 1
const Picker = installed ? loadNativeChatView() : null
export const nativeTeamPickerAvailable = Boolean(Picker)

type Snapshot = { owner: string; revision: number; model: unknown }
type Message = { owner?: unknown; revision?: unknown; epoch?: unknown; picker?: unknown }

/** The installed renderer takes display data from the current document. It never receives a session grant. */
export function useNativeTeamPicker(runScript: (script: string) => void) {
  const document = useRef(0)
  const ready = useRef(false)
  const revisions = useRef(new Map<string, number>())
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const retire = () => {
    document.current++
    ready.current = false
    revisions.current.clear()
    setSnapshot(null)
  }
  const documentReady = (url: string) => {
    if (!Picker || !isNativeFileExportSource(url, ADMIN_URL)) return
    ready.current = true
    if (!document.current) document.current++
    runScript('window.__nessieTeamPickerEpoch=' + document.current
      + ";window.dispatchEvent(new Event('nessie:team-picker-ready'));")
  }
  const receive = (raw: unknown, source: string) => {
    if (!raw || typeof raw !== 'object') return
    const { owner, revision, epoch, picker } = raw as Message
    if (!Picker || !ready.current || !isNativeFileExportSource(source, ADMIN_URL) || epoch !== document.current
      || typeof owner !== 'string' || !/^[a-f0-9-]{36}$/i.test(owner)
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision <= (revisions.current.get(owner) ?? 0)) return
    revisions.current.set(owner, revision)
    if (picker === null) {
      setSnapshot(previous => previous?.owner === owner ? null : previous)
    } else if (picker && typeof picker === 'object' && 'teams' in picker && Array.isArray(picker.teams)
      && 'invitations' in picker && Array.isArray(picker.invitations)) {
      setSnapshot({ owner, revision, model: picker })
    }
  }
  const send = ({ nativeEvent }: { nativeEvent: NativeChatAction }) => {
    if (!snapshot || !ready.current || nativeEvent.owner !== snapshot.owner
      || (nativeEvent.id !== 'close' && nativeEvent.revision !== snapshot.revision)) return
    const detail = { id: nativeEvent.id, owner: snapshot.owner, epoch: document.current, revision: snapshot.revision }
    runScript("window.dispatchEvent(new CustomEvent('nessie:team-picker-command',{detail:" + JSON.stringify(detail) + '}))')
  }
  const render = (palette: Record<string, string>) => Picker && (
    <Picker owner="team-picker" teamPicker={snapshot ? JSON.stringify(snapshot) : undefined}
      palette={palette} style={styles.presenter} onAction={send} />
  )
  return { receive, documentReady, retire, render }
}
const styles = StyleSheet.create({ presenter: { position: 'absolute', width: 1, height: 1 } })
