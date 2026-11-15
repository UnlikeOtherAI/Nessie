import { useEffect, useState } from 'react'
import { AppState, Button, DeviceEventEmitter, Linking, Modal, PermissionsAndroid, Platform,
  Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { dictationMicrophone } from '../../modules/nessie-dictation'
import { DictationCapture } from '../lib/dictation-capture'
import { localDictation } from '../lib/local-dictation'
import type { DictationStatus } from '../../../native/dictation/contract'
import strings from '../../../native/dictation/ui/strings.json'
import mobileStrings from '../../../native/dictation/ui/mobile-strings.json'
import { PhoneKeyboardDoorway } from './PhoneKeyboard'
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
  const [failed, setFailed] = useState(false)
  const t = strings[locale]
  const m = mobileStrings[locale]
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
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') void capture.cancel().catch(() => setFailed(true))
    })
    return () => { subscription.remove(); void capture.cancel().catch(() => undefined) }
  }, [capture])
  const act = async (work: () => Promise<unknown>) => {
    setFailed(false)
    try { await work() } catch { setFailed(true) }
  }
  const stop = async () => {
    setRecording(false); setBusy(true)
    await act(async () => {
      const audioBase64 = await capture.stop()
      if (audioBase64 === null) return
      const result = await localDictation({ action: 'transcribe', audioBase64 }) as { transcript: string }
      await dictationMicrophone.copy(result.transcript)
    })
    setBusy(false)
  }
  useEffect(() => {
    if (!recording) return undefined
    const timer = setTimeout(() => { void stop() }, 55_000)
    return () => clearTimeout(timer)
    // The recording owns this timer; status polling must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording])
  const start = () => act(() => capture.start(async () => {
    if (Platform.OS === 'android') {
      const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('microphone')
    }
  }))
  const cancel = () => act(() => capture.cancel())
  return <Modal visible={visible} onRequestClose={() => { void cancel(); if (!standalone) setVisible(false) }}>
    <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.body}>
      <Text style={styles.heading}>Nessie Dictation</Text><Text>{t[0]}</Text><Text>{t[27]}</Text>
      {!standalone ? <Button title={m[3]} onPress={() => { void cancel(); setVisible(false) }} /> : null}
      <Text accessibilityLiveRegion="polite">{t[busy ? 17 : recording ? 16 : status?.phase === 'ready' ? 15 : 20]}</Text>
      {failed ? <Text accessibilityRole="alert">{t[18]}</Text> : null}
      {status && ['missing', 'error'].includes(status.phase)
        ? <Button title={t[1]} onPress={() => void act(() => localDictation({ action: 'download' }))} /> : null}
      {status?.phase === 'downloading' ? <Text>{t[19]} {Math.floor(status.downloadedBytes / status.totalBytes * 100)}%</Text> : null}
      <Button title={t[recording ? 3 : 2]} disabled={!status?.enabled || busy || starting}
        onPress={() => { if (recording) void stop(); else void start() }} />
      {recording || starting ? <Button title={t[4]} onPress={() => void cancel()} /> : null}
      <PhoneKeyboardDoorway locale={locale} disabled={recording || starting || busy} />
      <Text>{t[5]}</Text><Text style={styles.title}>{m[1]}</Text><Text>{retain ? m[2] : m[4]}</Text>
      <View style={styles.row}><Text>{t[7]}</Text><Switch value={status?.enabled ?? false} disabled={status?.phase !== 'ready'}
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
