import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, KeyboardAvoidingView, Linking, Modal, PermissionsAndroid, Platform, ScrollView, StyleSheet,
  TextInput, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { dictationMicrophone } from '../../modules/nessie-dictation'
import { DictationCapture } from '../lib/dictation-capture'
import { localDictationSegments, localDictation } from '../lib/local-dictation'
import { useElapsed } from '../lib/dictation-elapsed'
import { typingChunks } from '../lib/typing-chunks'
import type { DictationStatus } from '../../../native/dictation/contract'
import strings from './phone-keyboard-strings.json'
import { DictationButton as Button, DictationKey as Key, DictationText as Text, useDictationColours } from './DictationSurface'
import { useBluetoothKeyboard } from './PhoneKeyboardBluetooth'
import { useLanKeyboard } from './PhoneKeyboardLan'

type Locale = keyof typeof strings
// One screen, two transports: Android is a Bluetooth keyboard; an iPhone cannot be one, so it uses the LAN.
const useTransport = Platform.OS === 'ios' ? useLanKeyboard : useBluetoothKeyboard
const pairingLink = (url: string | null) => url && /^nessie-dictation:\/\/pair[/?]/u.test(url) ? url : null
let launchLinkRead = false

export const PhoneKeyboardDoorway = ({ locale, disabled }: { locale: Locale; disabled: boolean }) => {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  useEffect(() => {
    // A pairing QR scanned with the Camera app opens the app on this link.
    const receive = (url: string | null) => {
      const value = pairingLink(url)
      if (value) { setLink(value); setOpen(true) }
    }
    if (!launchLinkRead) { launchLinkRead = true; void Linking.getInitialURL().then(receive) }
    const links = Linking.addEventListener('url', ({ url }) => receive(url))
    return () => links.remove()
  }, [])
  return <><Button title={strings[locale].title} disabled={disabled} onPress={() => setOpen(true)} />
    {open ? <PhoneKeyboard key={link ?? ''} locale={locale} link={link}
      close={() => { setOpen(false); setLink(null) }} /> : null}</>
}
const PhoneKeyboard = ({ locale, link, close }: { locale: Locale; link: string | null; close: () => void }) => {
  const t = strings[locale]
  const colours = useDictationColours()
  const [model, setModel] = useState<DictationStatus | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sent, setSent] = useState(false)
  const [phase, setPhase] = useState('idle')
  const phaseNow = useRef('idle')
  const transcription = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const heldSince = useRef(0)
  const finishOnRelease = useRef(false)
  const finishWhenRecording = useRef(false)
  const segmentFailed = useRef<() => void>(() => undefined)
  const [capture] = useState(() => new DictationCapture(dictationMicrophone, () => AppState.currentState === 'active',
    (value) => { phaseNow.current = value; setPhase(value) },
    () => {
      // Each recognized segment shows in the preview while the person keeps talking.
      const token = generation.current
      return localDictationSegments((text) => { if (generation.current === token) setDraft(text) })
    }, () => segmentFailed.current()))
  const transport = useTransport(t, { link, sending })
  const latest = useRef(transport)
  latest.current = transport
  const invalidate = useCallback(() => { generation.current++; transcription.current?.abort() }, [])
  const elapsed = useElapsed(phase === 'recording')
  segmentFailed.current = () => {
    invalidate(); setFailed(true)
    void capture.cancel().catch(() => undefined)
  }
  useEffect(() => {
    let active = true
    const refresh = async () => {
      const dictation = await localDictation({ action: 'status' }).catch(() => null)
      if (active) setModel(dictation as DictationStatus | null)
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 1000)
    const changes = AppState.addEventListener('change', (state) => {
      if (state !== 'active') { invalidate(); void capture.cancel().catch(() => undefined) }
    })
    return () => {
      active = false; invalidate(); clearInterval(timer); changes.remove()
      void capture.cancel().catch(() => undefined)
    }
  }, [capture, invalidate])
  // A long dictation is typed in pieces the transport takes in one send, in order.
  const send = async (value: string, control = false) => {
    if (sending) return false
    const token = generation.current
    setSending(true); setFailed(false); setSent(false)
    try {
      for (const piece of control ? [value] : typingChunks(value)) {
        if (generation.current !== token) return false
        await latest.current.send(piece, control)
      }
      setSent(true); return true
    } catch { setFailed(true); return false } finally { setSending(false) }
  }
  const record = async () => {
    setFailed(false); setSent(false); finishWhenRecording.current = false
    try {
      await capture.start(async () => {
        if (Platform.OS !== 'android') return
        const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
        if (permission !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('microphone')
      })
    } catch { setFailed(true) }
  }
  const stopRecording = async () => {
    const token = generation.current
    setBusy(true)
    try {
      const controller = new AbortController()
      transcription.current = controller
      const recording = await capture.stop()
      if (recording === null) return
      const result = await recording.segments.finish(recording.tail, controller.signal).catch((error: unknown) => {
        if (controller.signal.aborted) return null
        throw error
      })
      if (result === null || generation.current !== token || AppState.currentState !== 'active') return
      setDraft(result.transcript)
      if (latest.current.typesOnRecognition && latest.current.ready && result.transcript.trim()) {
        setBusy(false)
        if (await send(result.transcript)) setDraft('')
      }
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  const latestStop = useRef(stopRecording)
  latestStop.current = stopRecording
  useEffect(() => {
    if (phase === 'idle') finishWhenRecording.current = false
    if (phase !== 'recording' || !finishWhenRecording.current) return
    finishWhenRecording.current = false; void latestStop.current()
  }, [phase])
  // A dictation runs until it is finished; native reports its segments, and the hour limit as a finish.
  useEffect(() => {
    const segments = dictationMicrophone.addListener('recordingSegment', (segment) => capture.segment(segment))
    const limit = dictationMicrophone.addListener('recordingLimit', () => {
      if (capture.recording) void latestStop.current()
    })
    return () => { segments.remove(); limit.remove() }
  }, [capture])
  // Hold to talk, or tap to start and tap again to finish.
  const pressIn = () => {
    if (phaseNow.current === 'recording') { finishOnRelease.current = true; return }
    if (phaseNow.current !== 'idle') return
    heldSince.current = Date.now(); finishOnRelease.current = false
    void record()
  }
  const pressOut = () => {
    const held = heldSince.current > 0 && Date.now() - heldSince.current > 400
    heldSince.current = 0
    if (!finishOnRelease.current && !held) return
    finishOnRelease.current = false
    if (phaseNow.current === 'recording') void stopRecording()
    else if (phaseNow.current === 'starting') finishWhenRecording.current = true
  }
  const cancel = async () => {
    invalidate()
    try { await capture.cancel(); await transport.cancel() } catch { setFailed(true) }
  }
  const ready = transport.ready && !sending && !busy && phase === 'idle'
  const validText = draft.length > 0 && typingChunks(draft).every(transport.accepts)
  const dismiss = () => { invalidate(); void capture.cancel().catch(() => undefined); close() }
  const recording = phase === 'recording'
  // A modal is its own native window, so it measures its own safe area.
  return <Modal animationType="slide" onRequestClose={dismiss}><SafeAreaProvider>
    <SafeAreaView style={[styles.flex, { backgroundColor: colours.background }]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}><Text style={[styles.title, styles.flex]}>{t.title}</Text>
          <Button title={t.close} onPress={dismiss} /></View>
        <ScrollView style={styles.flex} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Text style={{ color: colours.muted }}>{transport.intro}</Text>
          {transport.panel}
          <Button title={t.guide} onPress={() => void Linking.openURL(
            'https://nessie.works/docs/local-models#phone-computer-keyboard').catch(() => undefined)} />
        </ScrollView>
        {transport.available ? <View style={[styles.deck,
          { backgroundColor: colours.tray, borderColor: colours.line }]}>
          {busy ? <Text accessibilityLiveRegion="polite">{t.transcribing}</Text> : null}
          {sent ? <Text accessibilityLiveRegion="polite">{transport.sent}</Text> : null}
          {failed ? <Text accessibilityRole="alert" style={{ color: colours.danger }}>{transport.failed}</Text> : null}
          {transport.limits ? <Text style={[styles.small, { color: colours.muted }]}>{transport.limits}</Text> : null}
          <View style={styles.keys}>
            <TextInput style={[styles.input,
              { color: colours.text, borderColor: colours.line, backgroundColor: colours.card }]}
              placeholderTextColor={colours.muted} multiline value={draft} maxLength={262_144}
              onChangeText={(text) => { setDraft(text); setSent(false) }}
              accessibilityLabel={t.preview} placeholder={t.preview} editable={!sending && !busy && phase === 'idle'} />
            <Button primary title={t.type} disabled={!ready || !validText}
              onPress={() => void send(draft).then((typed) => {
              if (typed && transport.typesOnRecognition) setDraft('')
            })} />
          </View>
          {draft && !validText ? <Text accessibilityRole="alert">{transport.invalid}</Text> : null}
          <View style={styles.keys}>{transport.keys.map((key) => <Key key={key} label={t[key]} disabled={!ready}
            onPress={() => void send(key, true)} />)}</View>
          {!model?.enabled ? <Text style={styles.small}>{t.model}</Text> : null}
          {elapsed ? <Text style={[styles.small, { color: colours.muted }]}>{elapsed}</Text> : null}
          <Key wide active={recording} label={busy ? t.transcribing : recording ? t.release : t.hold}
            disabled={!model?.enabled || sending || busy || phase === 'stopping'} onPressIn={pressIn} onPressOut={pressOut} />
          {sending || busy || phase !== 'idle' ? <Button title={t.cancel} onPress={() => void cancel()} /> : null}
        </View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  </SafeAreaProvider></Modal>
}
const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, paddingVertical: 12 },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '700' },
  body: { paddingHorizontal: 20, paddingBottom: 20, gap: 16, maxWidth: 700, width: '100%', alignSelf: 'center' },
  deck: { borderTopWidth: 1, padding: 12, gap: 10 },
  keys: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 8 },
  input: { flex: 1, minWidth: 180, borderWidth: 1, borderRadius: 10, minHeight: 52, maxHeight: 120, padding: 12 },
  small: { fontSize: 13, lineHeight: 18 },
})
