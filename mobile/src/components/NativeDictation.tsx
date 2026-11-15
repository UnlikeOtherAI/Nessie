import { useEffect, useRef, useState } from 'react'
import { AppState, Button, DeviceEventEmitter, Linking, Modal, PermissionsAndroid, Platform,
  Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { dictationMicrophone } from '../../modules/nessie-dictation'
import { DictationCapture } from '../lib/dictation-capture'
import { cancelLocalDictation, localDictation } from '../lib/local-dictation'
import type { DictationStatus } from '../../../native/dictation/contract'
import strings from '../../../native/dictation/ui/strings.json'
import mobileStrings from '../../../native/dictation/ui/mobile-strings.json'
import keyboardStrings from '../../modules/nessie-dictation/keyboard-ios/host-strings.json'
import { readNativeLocale } from '../i18n/native'

type Row = { id: number; text: string }
export const NativeDictation = ({ standalone = false }: { standalone?: boolean }) => {
  const [visible, setVisible] = useState(standalone)
  const [locale, setLocale] = useState<keyof typeof strings>('en')
  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [history, setHistory] = useState<Row[]>([])
  const [retain, setRetain] = useState(true)
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const [starting, setStarting] = useState(false)
  const [capture] = useState(() => new DictationCapture(dictationMicrophone, () => AppState.currentState === 'active',
    (phase) => { setRecording(phase === 'recording'); setStarting(phase === 'starting' || phase === 'stopping') }))
  const keyboardId = useRef<string | null>(null)
  const generation = useRef(0)
  const startLock = useRef(false)
  const stopLock = useRef(false)
  const [completed, setCompleted] = useState<string | null>(null)
  const [delivered, setDelivered] = useState(false)
  const [failed, setFailed] = useState(false)
  const t = strings[locale]
  const m = mobileStrings[locale]
  const k = keyboardStrings[locale]
  useEffect(() => {
    void readNativeLocale().then((value) => setLocale(value.startsWith('en') ? 'en' : value as keyof typeof strings))
    const subscription = DeviceEventEmitter.addListener('nessie:open-dictation', () => setVisible(true))
    const open = (url: string | null) => {
      if (url && /^(nessie|nessie-dictation):\/\/dictation(?:[/?#]|$)/u.test(url)) setVisible(true)
    }
    void Linking.getInitialURL().then(open)
    const links = Linking.addEventListener('url', ({ url }) => open(url))
    return () => { subscription.remove(); links.remove() }
  }, [])
  useEffect(() => {
    if (!visible) return undefined
    let current = true
    const refresh = async () => {
      try {
        const [s, h, p] = await Promise.all([localDictation({ action: 'status' }), localDictation({ action: 'history' }),
          localDictation({ action: 'settings' })])
        if (current) {
          setStatus(s as DictationStatus); setHistory(h as Row[])
          setRetain((p as { retainHistory: boolean }).retainHistory)
        }
      } catch { if (current) setFailed(true) }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 800)
    return () => { current = false; clearInterval(timer) }
  }, [visible])
  useEffect(() => {
    const interruption = Platform.OS === 'ios' ? dictationMicrophone.addListener('recordingInterrupted', () => {
      generation.current += 1; keyboardId.current = null
      void cancelLocalDictation().catch(() => setFailed(true))
      void capture.cancel().finally(() => setFailed(true)).catch(() => undefined)
    }) : null
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        generation.current += 1
        if (Platform.OS === 'ios') void cancelLocalDictation().catch(() => setFailed(true))
        setCompleted(null); setDelivered(false)
        const id = keyboardId.current; keyboardId.current = null
        if (id) void dictationMicrophone.keyboardCancel(id).catch(() => setFailed(true))
        void capture.cancel().catch(() => setFailed(true))
      }
    })
    return () => {
      subscription.remove(); interruption?.remove()
      if (Platform.OS === 'ios') void cancelLocalDictation().catch(() => undefined)
      void capture.cancel().catch(() => undefined)
    }
  }, [capture])
  const act = async (work: () => Promise<unknown>) => {
    setFailed(false)
    try { await work() } catch { setFailed(true) }
  }
  const stop = async () => {
    if (stopLock.current) return
    stopLock.current = true
    const owner = generation.current
    const id = keyboardId.current
    setRecording(false); setBusy(true)
    await act(async () => {
      const audioBase64 = await capture.stop()
      if (audioBase64 === null) return
      const result = await localDictation({ action: 'transcribe', audioBase64 }) as { transcript: string }
      if (owner !== generation.current) return
      if (Platform.OS === 'ios') {
        const sent = id ? await dictationMicrophone.keyboardFinish(id, result.transcript) : false
        keyboardId.current = null
        setCompleted(result.transcript); setDelivered(sent)
      } else await dictationMicrophone.copy(result.transcript)
    })
    if (keyboardId.current === id && id) {
      await dictationMicrophone.keyboardRetry(id).catch(() => setFailed(true))
      keyboardId.current = null
    }
    stopLock.current = false; setBusy(false)
  }
  useEffect(() => {
    if (!recording) return undefined
    const timer = setTimeout(() => { void stop() }, 55_000)
    return () => clearTimeout(timer)
    // The recording owns this timer; status polling must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording])
  const start = () => act(async () => {
    if (startLock.current || stopLock.current || recording) return
    startLock.current = true
    const owner = ++generation.current
    setCompleted(null); setDelivered(false)
    let id: string | null = null
    try {
      if (Platform.OS === 'ios') {
        const pending = await dictationMicrophone.keyboardPending()
        id = pending && await dictationMicrophone.keyboardClaim(pending) ? pending : null
        if (owner !== generation.current || AppState.currentState !== 'active') {
          if (id) await dictationMicrophone.keyboardCancel(id)
          return
        }
        keyboardId.current = id
      }
      const started = await capture.start(async () => {
        if (Platform.OS === 'android') {
          const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
          if (permission !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('microphone')
        }
      })
      if (!started && id) await dictationMicrophone.keyboardCancel(id)
    } catch (error) {
      if (id) await dictationMicrophone.keyboardRetry(id)
      keyboardId.current = null
      throw error
    } finally { startLock.current = false }
  })
  const cancel = () => act(async () => {
    generation.current += 1
    if (Platform.OS === 'ios') await cancelLocalDictation()
    const id = keyboardId.current; keyboardId.current = null
    if (id) await dictationMicrophone.keyboardCancel(id)
    await capture.cancel()
  })
  return <Modal visible={visible} onRequestClose={() => { void cancel(); if (!standalone) setVisible(false) }}>
    <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.body}>
      <Text style={styles.heading}>Nessie Dictation</Text><Text>{t[0]}</Text><Text>{t[27]}</Text>
      {!standalone ? <Button title={m[3]} onPress={() => { void cancel(); setVisible(false) }} /> : null}
      <Text accessibilityLiveRegion="polite">{t[busy ? 17 : recording ? 16 : status?.phase === 'ready' ? 15 : 20]}</Text>
      {failed ? <View><Text accessibilityRole="alert">{Platform.OS === 'ios' ? k.error : t[18]}</Text>
        {Platform.OS === 'ios' ? <Button title={k.settings} onPress={() => void Linking.openSettings()} /> : null}</View> : null}
      {completed !== null ? <View><Text selectable>{completed}</Text><Text accessibilityLiveRegion="polite">
        {completed.trim() ? delivered ? k.ready : k.result : k.empty}</Text>
        <Button title={k.copy} disabled={!completed.trim()}
        onPress={() => void act(() => dictationMicrophone.copy(completed))} /></View> : null}
      {status && ['missing', 'error'].includes(status.phase)
        ? <Button title={t[1]} onPress={() => void act(() => localDictation({ action: 'download' }))} /> : null}
      {status?.phase === 'downloading' ? <Text>{t[19]} {Math.floor(status.downloadedBytes / status.totalBytes * 100)}%</Text> : null}
      <Button title={t[recording ? 3 : 2]} disabled={!status?.enabled || busy || starting}
        onPress={() => { if (recording) void stop(); else void start() }} />
      {recording || starting ? <Button title={t[4]} onPress={() => void cancel()} /> : null}
      <Text>{Platform.OS === 'ios' ? k.record : t[5]}</Text><Text style={styles.title}>{m[1]}</Text>
      <Text>{Platform.OS === 'ios' ? k.setup : retain ? m[2] : m[4]}</Text>
      {Platform.OS === 'ios' ? <Button title={k.settings} onPress={() => void Linking.openSettings()} /> : null}
      <View style={styles.row}><Text>{t[7]}</Text><Switch value={status?.enabled ?? false} disabled={status?.phase !== 'ready' || recording || starting || busy}
        onValueChange={(enabled) => void act(() => localDictation({ action: 'enable', enabled }))} /></View>
      <View style={styles.row}><Text style={styles.flex}>{t[11]}</Text><Switch value={retain}
        onValueChange={(enabled) => void act(() => localDictation({ action: 'retainHistory', enabled }))} /></View>
      <Text style={styles.title}>{t[12]}</Text><Text>{t[13]}</Text>
      <Button title={t[14]} onPress={() => void act(() => localDictation({ action: 'clearHistory' }))} />
      {history.map((row) => <Pressable key={row.id} accessibilityRole="button" style={styles.transcript}
        onPress={() => void act(() => dictationMicrophone.copy(row.text))}><Text>{row.text}</Text></Pressable>)}
    </ScrollView></SafeAreaView>
  </Modal>
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#ffffff' }, body: { padding: 24, gap: 16 }, heading: { fontSize: 26, fontWeight: '700' },
  title: { fontSize: 20, fontWeight: '600' }, row: { flexDirection: 'row', alignItems: 'center', gap: 12 }, flex: { flex: 1 },
  transcript: { padding: 16, borderWidth: 1, borderColor: '#aaaaaa', borderRadius: 8, minHeight: 44 },
})
