import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { loadNativeChatView, type NativeChatAction } from '../../modules/nessie-chat'
import { ADMIN_URL } from '../app-variant'
import { isNativeFileExportSource } from '../lib/native-file-export'
import { readTeamPickerModel } from '../lib/native-team-picker-model'
import {
  cancelTeamPickerScript, openTeamPickerScript, TeamPickerSession, type TeamPickerSnapshot,
} from '../lib/native-team-picker-session'
import { AndroidTeamPicker } from './AndroidTeamPicker'
import { AndroidPage, hasAndroidPages } from './AndroidPages'
import { sendNativeStack } from './NativeChatCapabilities'
import { nativeChatPalette } from './native-chat-palette'
import type { NativeLocale } from '../i18n/native'
import { applyNativeFocusChrome } from './native-focus-chrome'
import type { NativeShellPresentation } from './native-shell-presentation'

const installed = Platform.OS === 'ios'
  && requireOptionalNativeModule<{ teamPickerVersion?: number }>('NessieChat')?.teamPickerVersion === 1
const Picker = installed ? loadNativeChatView() : null
const androidPicker = Platform.OS === 'android'
export const nativeTeamPickerAvailable = androidPicker || Boolean(Picker)

let restoreAndroidTrigger: (() => void) | undefined
export const rememberAndroidTeamPickerTrigger = (restore: () => void) => { restoreAndroidTrigger = restore }

type Message = { owner?: unknown; revision?: unknown; epoch?: unknown; picker?: unknown }

/**
 * The installed renderer takes display data from the current document. It never receives a session grant.
 * On iOS the sheet is up from the press (`TeamPickerSession`); Android opens it when the page has its rows.
 */
export function useNativeTeamPicker(runScript: (script: string) => void) {
  const document = useRef(0)
  const ready = useRef(false)
  const revisions = useRef(new Map<string, number>())
  const [snapshot, setSnapshot] = useState<TeamPickerSnapshot | null>(null)
  const asked = useRef(0)
  const [session] = useState(() => new TeamPickerSession({
    command: (picker, id) => {
      const detail = { id, owner: picker.owner, epoch: document.current, revision: picker.revision }
      runScript("window.dispatchEvent(new CustomEvent('nessie:team-picker-command',{detail:" + JSON.stringify(detail) + '}))')
    },
    opening: team => sendNativeStack({ t: 'team', user: null, organization: '', team: '', ...team }),
    cancel: () => runScript(cancelTeamPickerScript),
    changed: setSnapshot,
  }))
  useEffect(() => () => session.forget(), [session])
  /** The person pressed the team switcher. */
  const request = useCallback(() => {
    if (!installed) runScript('window.__nessieToggleTeamMenu?.(16)')
    else if (session.request()) runScript(openTeamPickerScript(++asked.current))
  }, [runScript, session])
  const presented = useRef(false)
  useEffect(() => {
    if (!androidPicker) return
    if (snapshot) presented.current = true
    else if (presented.current) {
      presented.current = false
      const restore = restoreAndroidTrigger
      restoreAndroidTrigger = undefined
      if (restore) requestAnimationFrame(restore)
    }
  }, [snapshot])
  const retire = () => {
    restoreAndroidTrigger = undefined
    document.current++
    ready.current = false
    revisions.current.clear()
    session.documentLeft()
  }
  const documentReady = (url: string) => {
    if (!nativeTeamPickerAvailable || !isNativeFileExportSource(url, ADMIN_URL)) return
    ready.current = true
    if (!document.current) document.current++
    runScript('window.__nessieTeamPickerEpoch=' + document.current
      + ";window.dispatchEvent(new Event('nessie:team-picker-ready'));")
    if (session.waiting) runScript(openTeamPickerScript(asked.current))
  }
  const receive = (raw: unknown, source: string) => {
    if (!raw || typeof raw !== 'object') return
    const { owner, revision, epoch, picker } = raw as Message
    if (!nativeTeamPickerAvailable || !ready.current || !isNativeFileExportSource(source, ADMIN_URL)
      || epoch !== document.current
      || typeof owner !== 'string' || !/^[a-f0-9-]{36}$/i.test(owner)
      || typeof revision !== 'number' || !Number.isSafeInteger(revision)
      || revision <= (revisions.current.get(owner) ?? 0)) return
    const model = picker === null ? null : readTeamPickerModel(picker)
    if (picker !== null && model === null) return
    revisions.current.set(owner, revision)
    if (model) session.receive({ owner, revision, model })
    else session.withdraw(owner)
  }
  const send = ({ nativeEvent }: { nativeEvent: NativeChatAction }) => {
    if (nativeEvent.owner) session.press(nativeEvent.owner, nativeEvent.id)
  }
  const render = (presentation: NativeShellPresentation, language: NativeLocale) => {
    const theme = applyNativeFocusChrome(presentation)
    if (hasAndroidPages && snapshot) return (
      <AndroidPage key={snapshot.owner} owner="team-picker" column={JSON.stringify(snapshot)}
        palette={nativeChatPalette(theme, 0, language)} onAction={({ nativeEvent }) => {
          if (nativeEvent.revision === snapshot.revision) {
            send({ nativeEvent: { ...nativeEvent, owner: snapshot.owner } })
          }
        }} />
    )
    if (androidPicker && snapshot) return (
      <AndroidTeamPicker key={snapshot.owner} model={snapshot.model} presentation={theme}
        send={id => send({ nativeEvent: { id, owner: snapshot.owner, revision: snapshot.revision, value: '' } })} />
    )
    return Picker && <Picker owner="team-picker" teamPicker={snapshot ? JSON.stringify(snapshot) : undefined}
      palette={{ surface: theme.background, text: theme.phoneText, textMuted: theme.phoneTextMuted,
        accent: theme.accent, onAccent: theme.phoneOnAccent, ...theme.chatColors, language }}
      style={styles.presenter} onAction={send} />
  }
  return { receive, documentReady, retire, render, request, forget: () => session.forget(), open: snapshot !== null }
}
const styles = StyleSheet.create({ presenter: { position: 'absolute', width: 1, height: 1 } })
