import { useEffect, useRef, useState } from 'react'
import { Alert, AppState, DeviceEventEmitter, Linking, Modal, PermissionsAndroid, Platform,
  Pressable, ScrollView, StatusBar, StyleSheet, Switch, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { dictationCore, dictationMicrophone } from '../../modules/nessie-dictation'
import { DictationCapture } from '../lib/dictation-capture'
import { localDictationSegments, localDictation } from '../lib/local-dictation'
import { useElapsed } from '../lib/dictation-elapsed'
import type { DictationStatus } from '../../../native/dictation/contract'
import strings from '../../../native/dictation/ui/strings.json'
import mobileStrings from '../../../native/dictation/ui/mobile-strings.json'
import { KeyboardSessionControl } from './KeyboardSessionControl'
import { PhoneKeyboardDoorway } from './PhoneKeyboard'
import keyboardStrings from '../../modules/nessie-dictation/keyboard-ios/host-strings.json'
import { readNativeLocale } from '../i18n/native'
import { DictationButton as Button, DictationText as Text, useDictationColours } from './DictationSurface'
import { isDark } from '../lib/native-colour'

type Row = { id: number; text: string }
export const NativeDictation = ({ standalone = false }: { standalone?: boolean }) => {
  const [visible, setVisible] = useState(standalone)
  const [locale, setLocale] = useState<keyof typeof strings>('en')
  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [history, setHistory] = useState<Row[]>([])
  const [retain, setRetain] = useState(true)
  const [historySync, setHistorySync] = useState('')
  const [keyboardActive, setKeyboardActive] = useState(false)
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const [starting, setStarting] = useState(false)
  const segmentFailed = useRef<() => void>(() => undefined)
  const [capture] = useState(() => new DictationCapture(dictationMicrophone, () => AppState.currentState === 'active',
    (phase) => { setRecording(phase === 'recording'); setStarting(phase === 'starting' || phase === 'stopping') },
    () => localDictationSegments(), () => segmentFailed.current()))
  const elapsed = useElapsed(recording)
  const keyboardId = useRef<string | null>(null)
  const transcription = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const startLock = useRef(false)
  const stopLock = useRef(false)
  const [completed, setCompleted] = useState<string | null>(null)
  const [delivered, setDelivered] = useState(false)
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const colours = useDictationColours()
  useEffect(() => {
    if (!copied) return undefined
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  const t = strings[locale]
  const m = mobileStrings[locale]
  const k = keyboardStrings[locale]
  useEffect(() => {
    void readNativeLocale().then((value) => setLocale(value.startsWith('en') ? 'en' : value as keyof typeof strings))
    const subscription = DeviceEventEmitter.addListener('nessie:open-dictation', () => setVisible(true))
    const open = (url: string | null) => {
      // A computer-keyboard pairing link opens here too; the keyboard doorway below takes the link.
      if (!url || !(/^(nessie|nessie-dictation):\/\/dictation(?:[/?#]|$)/u.test(url)
        || /^nessie-dictation:\/\/pair[/?]/u.test(url))) return
      setVisible(true)
      // The Android keyboard cannot ask for the microphone; it opens this link to have the app ask.
      if (Platform.OS === 'android' && /[?&]request=microphone(?:[&#]|$)/u.test(url)) {
        void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO).catch(() => undefined)
      }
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
          if (Platform.OS === 'ios') {
            const cloud = await dictationCore('historySync') as { status: string }
            if (current) setHistorySync(cloud.status)
          }
        }
      } catch { if (current) setFailed(true) }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 800)
    return () => { current = false; clearInterval(timer) }
  }, [visible])
  useEffect(() => {
    const interruption = dictationMicrophone.addListener('recordingInterrupted', () => {
      if (Platform.OS === 'android' && !capture.recording) return
      generation.current += 1; keyboardId.current = null
      transcription.current?.abort()
      void capture.cancel().finally(() => setFailed(true)).catch(() => undefined)
    })
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        generation.current += 1
        transcription.current?.abort()
        setCompleted(null); setDelivered(false)
        const id = keyboardId.current; keyboardId.current = null
        if (id) void dictationMicrophone.keyboardCancel(id).catch(() => setFailed(true))
        void capture.cancel().catch(() => setFailed(true))
      }
    })
    return () => {
      subscription.remove(); interruption.remove()
      transcription.current?.abort()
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
      const controller = new AbortController()
      transcription.current = controller
      const recording = await capture.stop()
      if (recording === null) return
      const result = await recording.segments.finish(recording.tail, controller.signal).catch((error: unknown) => {
        if (controller.signal.aborted) return null
        throw error
      })
      if (result === null) return
      if (owner !== generation.current) return
      if (Platform.OS === 'ios') {
        const sent = id ? await dictationMicrophone.keyboardFinish(id, result.transcript) : false
        keyboardId.current = null
        setCompleted(result.transcript); setDelivered(sent)
      } else { await dictationMicrophone.copy(result.transcript); setCopied(true) }
    })
    if (keyboardId.current === id && id) {
      await dictationMicrophone.keyboardRetry(id).catch(() => setFailed(true))
      keyboardId.current = null
    }
    stopLock.current = false; setBusy(false)
  }
  // A dictation runs until Stop. Native reports its closed segments, and the hour limit as a Stop.
  const latestStop = useRef(stop)
  latestStop.current = stop
  segmentFailed.current = () => {
    generation.current += 1
    transcription.current?.abort()
    const id = keyboardId.current; keyboardId.current = null
    if (id) void dictationMicrophone.keyboardRetry(id).catch(() => undefined)
    void capture.cancel().finally(() => setFailed(true)).catch(() => undefined)
  }
  useEffect(() => {
    const segments = dictationMicrophone.addListener('recordingSegment', (segment) => capture.segment(segment))
    const limit = dictationMicrophone.addListener('recordingLimit', () => {
      if (capture.recording) void latestStop.current()
    })
    return () => { segments.remove(); limit.remove() }
  }, [capture])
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
    transcription.current?.abort()
    const id = keyboardId.current; keyboardId.current = null
    if (id) await dictationMicrophone.keyboardCancel(id)
    await capture.cancel()
  })
  const syncIndex = ({ icloud_connecting: 152, icloud_ready: 153, icloud_pending: 154,
    icloud_signed_out: 155, icloud_unavailable: 156, icloud_account_changed: 157, icloud_error: 158,
  } as Record<string, number>)[historySync] ?? 158
  const close = () => { void cancel(); if (!standalone) setVisible(false) }
  const timedOut = status?.error === 'recognition_timeout'
  const ready = status?.phase === 'ready'
  const downloading = status?.phase === 'downloading' || status?.phase === 'checking'
  const progress = status ? Math.min(100, Math.floor(status.downloadedBytes / status.totalBytes * 100)) : 0
  const card = [styles.card, { backgroundColor: colours.card, borderColor: colours.line }]
  const clear = () => Alert.alert(t[69], t[70], [
    { text: t[4], style: 'cancel' },
    { text: t[71], style: 'destructive', onPress: () => void act(() => localDictation({ action: 'clearHistory' })) },
  ])
  return <Modal visible={visible} onRequestClose={close}>
    {visible && !standalone ? <StatusBar barStyle={isDark(colours.background) ? 'light-content' : 'dark-content'} /> : null}
    <SafeAreaView style={[styles.safe, { backgroundColor: colours.background }]}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.header}><View style={styles.flex}>
          <Text style={styles.brand}>Nessie</Text><Text style={styles.heading}>{t[30]}</Text>
        </View>{!standalone ? <Button title={m[3]} onPress={close} /> : null}</View>
        <View style={card}>
          <Text style={styles.status} accessibilityLiveRegion="polite">
            {t[busy ? 17 : recording ? 16 : ready ? status?.enabled ? 15 : 31 : status?.phase === 'unsupported' ? 58 : downloading ? 19 : 32]}
          </Text>
          {elapsed ? <Text style={[styles.clock, { color: colours.muted }]}>{elapsed}</Text> : null}
          {timedOut ? <Text accessibilityRole="alert">{m[5]}</Text> : null}
          {!ready && !timedOut ? <><Text>{t[0]}</Text><Text style={{ color: colours.muted }}>{t[27]}</Text>
            {downloading ? <>
              <View style={[styles.track, { backgroundColor: colours.line }]} accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: 100, now: progress }}>
                <View style={[styles.fill, { backgroundColor: colours.accent, width: `${progress}%` }]} />
              </View><Text>{t[81].replace('{done}', `${Math.floor((status?.downloadedBytes ?? 0) / 1_000_000)} MB`)
                .replace('{total}', `${Math.ceil((status?.totalBytes ?? 0) / 1_000_000)} MB`)}</Text><Text>{t[35]}</Text>
            </> : null}
            {status && ['missing', 'error'].includes(status.phase)
              ? <Button primary title={t[status.phase === 'error' ? 57 : 1]}
                onPress={() => void act(() => localDictation({ action: 'download' }))} /> : null}
          </> : ready ? <>
            <Button primary title={t[recording ? 3 : status.enabled ? 2 : 7]}
              disabled={busy || starting || keyboardActive}
              onPress={() => { if (!status.enabled) void act(() => localDictation({ action: 'enable', enabled: true }));
                else if (recording) void stop(); else void start() }} />
            {recording || starting || busy ? <Button title={t[4]} onPress={() => void cancel()} /> : null}
            <Text style={{ color: colours.muted }}>{Platform.OS === 'ios' ? k.record : t[5]}</Text>
          </> : null}
          {failed ? <><Text accessibilityRole="alert" style={{ color: colours.danger }}>
            {Platform.OS === 'ios' ? k.error : t[18]}</Text>
            <Button title={t[159]} onPress={() => void act(() => Linking.openSettings())} /></> : null}
          {completed !== null ? <View style={styles.result}>
            <Text selectable>{completed}</Text><Text accessibilityLiveRegion="polite">
              {completed.trim() ? delivered ? k.ready : k.result : k.empty}</Text>
            <Button title={k.copy} disabled={!completed.trim()} onPress={() => void act(async () => {
              await dictationMicrophone.copy(completed); setCopied(true)
            })} /></View> : null}
          {copied ? <Text accessibilityLiveRegion="polite">{t[21]}</Text> : null}
        </View>
        <View style={card}>
          <Text style={styles.title}>{m[1]}</Text>
          <Text>{Platform.OS === 'ios' ? k.setup : retain ? m[2] : m[4]}</Text>
          {Platform.OS === 'ios' ? <Button title={k.settings} onPress={() => void act(() => Linking.openSettings())} /> : null}
          {Platform.OS === 'ios' ? <KeyboardSessionControl locale={locale}
            disabled={!ready || !status?.enabled || recording || starting || busy}
            onActive={setKeyboardActive} /> : null}
          <PhoneKeyboardDoorway locale={locale} disabled={recording || starting || busy || keyboardActive} />
        </View>
        <View style={card}>
          <Text style={styles.title}>{t[6]}</Text>
          <View style={styles.row}><Text style={styles.flex}>{t[7]}</Text>
            <Switch value={status?.enabled ?? false}
              trackColor={colours.switchTrack}
              disabled={!ready || recording || starting || busy || keyboardActive}
              accessibilityLabel={t[7]} onValueChange={(enabled) => void act(() => localDictation({ action: 'enable', enabled }))} /></View>
          <View style={styles.row}><Text style={styles.flex}>{t[11]}</Text>
            <Switch value={retain} accessibilityLabel={t[11]} trackColor={colours.switchTrack}
            onValueChange={(enabled) => void act(() => localDictation({ action: 'retainHistory', enabled }))} /></View>
          {historySync ? <Text accessibilityLiveRegion="polite" style={{ color: colours.muted }}>{t[151]} {t[syncIndex]}</Text> : null}
        </View>
        {ready || history.length ? <View style={card}>
          <View style={styles.row}><Text style={[styles.title, styles.flex]}>{t[12]}</Text>
            <Button danger disabled={!history.length || busy || recording} title={t[14]} onPress={clear} /></View>
          {!history.length ? <Text style={{ color: colours.muted }}>{t[retain ? 29 : 50]}</Text> : null}
          {history.map((row) => <Pressable key={row.id} accessibilityRole="button" style={[styles.transcript, { borderColor: colours.line }]}
            onPress={() => void act(async () => { await dictationMicrophone.copy(row.text); setCopied(true) })}>
            <Text selectable={false}>{row.text}</Text></Pressable>)}
        </View> : null}
      </ScrollView>
    </SafeAreaView>
  </Modal>
}
const styles = StyleSheet.create({
  result: { gap: 12 }, clock: { fontSize: 15, fontVariant: ['tabular-nums'] },
  safe: { flex: 1 }, body: { padding: 20, gap: 18, width: '100%', maxWidth: 700, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 12 },
  brand: { fontSize: 13, fontWeight: '600', letterSpacing: 1 }, heading: { fontSize: 30, lineHeight: 38, fontWeight: '700' },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '600' }, status: { fontSize: 17, fontWeight: '600' },
  card: { padding: 20, gap: 16, borderWidth: 1, borderRadius: 22 }, row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { flex: 1 }, track: { height: 6, borderRadius: 3, overflow: 'hidden' }, fill: { height: 6 },
  transcript: { paddingVertical: 16, borderTopWidth: 1, minHeight: 48 },
})
