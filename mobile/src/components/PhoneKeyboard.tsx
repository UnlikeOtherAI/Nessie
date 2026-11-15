import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Linking, Modal, PermissionsAndroid, Platform, ScrollView, StyleSheet,
  Switch, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { phoneKeyboard, type KeyboardStatus } from '../../modules/nessie-phone-keyboard'
import { dictationMicrophone } from '../../modules/nessie-dictation'
import { DictationCapture } from '../lib/dictation-capture'
import { transcribeLocalDictation, localDictation } from '../lib/local-dictation'
import type { DictationStatus } from '../../../native/dictation/contract'
import strings from './phone-keyboard-strings.json'
import { DictationButton as Button, DictationText as Text, useDictationColours } from './DictationSurface'

export const PhoneKeyboardDoorway = ({ locale, disabled }: { locale: keyof typeof strings; disabled: boolean }) => {
  const [open, setOpen] = useState(false)
  return <><Button title={strings[locale].title} disabled={disabled} onPress={() => setOpen(true)} />
    {open ? <PhoneKeyboard locale={locale} close={() => setOpen(false)} /> : null}</>
}
const PhoneKeyboard = ({ locale, close }: { locale: keyof typeof strings; close: () => void }) => {
  const t = strings[locale]
  const colours = useDictationColours()
  const [status, setStatus] = useState<KeyboardStatus | null>(null)
  const [model, setModel] = useState<DictationStatus | null>(null)
  const [confirmedFor, setConfirmedFor] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sent, setSent] = useState(false)
  const [phase, setPhase] = useState('idle')
  const transcription = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const invalidate = useCallback(() => { generation.current++; transcription.current?.abort() }, [])
  const [capture] = useState(() => new DictationCapture(dictationMicrophone, () => AppState.currentState === 'active', setPhase))
  const supported = Platform.OS === 'android' && Number(Platform.Version) >= 28 && phoneKeyboard !== null
  const act = async (action: () => Promise<unknown>) => {
    setFailed(false); setSent(false)
    try { await action() } catch { setFailed(true) }
  }
  useEffect(() => {
    let active = true
    const refresh = async () => {
      const keyboard = supported ? await phoneKeyboard?.status().catch(() => null) : null
      const dictation = await localDictation({ action: 'status' }).catch(() => null)
      if (active) { setStatus(keyboard ?? null); setModel(dictation as DictationStatus | null) }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 500)
    const changes = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        invalidate(); setConfirmedFor(null)
        void capture.cancel().catch(() => undefined)
      }
    })
    return () => {
      active = false; invalidate(); clearInterval(timer); changes.remove()
      void capture.cancel().catch(() => undefined); void phoneKeyboard?.stop().catch(() => undefined)
    }
  }, [capture, supported, invalidate])
  useEffect(() => { setConfirmedFor(null); setSent(false) }, [status?.destination?.id, status?.connection])
  const start = () => act(async () => {
    if (!phoneKeyboard) return
    if (Number(Platform.Version) >= 31) {
      const permissions = [PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE]
      const result = await PermissionsAndroid.requestMultiple(permissions)
      if (permissions.some((permission) => result[permission] !== PermissionsAndroid.RESULTS.GRANTED)) throw new Error('permission')
    }
    await phoneKeyboard.start()
  })
  const record = () => act(async () => {
    await capture.start(async () => {
      const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        throw new Error('microphone')
      }
    })
  })
  const stopRecording = async () => {
    const token = generation.current
    setBusy(true)
    await act(async () => {
      const controller = new AbortController()
      transcription.current = controller
      const audioBase64 = await capture.stop()
      if (audioBase64 === null) return
      const result = await transcribeLocalDictation(audioBase64, controller.signal).catch((error: unknown) => {
        if (controller.signal.aborted) return null
        throw error
      })
      if (result === null) return
      if (generation.current === token && AppState.currentState === 'active') setDraft(result.transcript)
    })
    setBusy(false)
  }
  useEffect(() => {
    if (phase !== 'recording') return undefined
    const timer = setTimeout(() => void stopRecording(), 55_000)
    return () => clearTimeout(timer)
    // This timer belongs to the capture, not the status polling render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])
  const cancel = () => act(async () => {
    invalidate(); await capture.cancel(); await phoneKeyboard?.cancel()
  })
  const send = async (value: string, control = false) => {
    const id = status?.destination?.id
    const keyboard = phoneKeyboard
    if (!id || !keyboard || sending || !status) return
    setSending(true)
    await act(async () => {
      await keyboard.send(id, value, control, confirmedFor === status.connection, status.connection)
      setSent(true)
    })
    setSending(false)
  }
  const ready = Boolean(status?.destination && confirmedFor === status.connection && status.capsLock !== true
    && !sending && !busy && phase === 'idle')
  const validText = draft.length > 0 && draft.length <= 2000 && /^[\x20-\x7e]+$/u.test(draft)
  const controls = ['enter', 'backspace', 'tab', 'escape', 'left', 'right', 'up', 'down'] as const
  const dismiss = () => {
    invalidate(); void capture.cancel().catch(() => undefined)
    void phoneKeyboard?.stop().catch(() => undefined); close()
  }
  return <Modal onRequestClose={dismiss}><SafeAreaView style={[styles.safe, { backgroundColor: colours.background }]}>
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>{t.title}</Text><Button title={t.close} onPress={dismiss} />
      {!supported ? <Text>{t.ios}</Text> : <>
        <Text>{t.intro}</Text>
        <Button title={t.guide} onPress={() => void act(() =>
          Linking.openURL('https://nessie.works/docs/local-models#phone-computer-keyboard'))} />
        {!status?.registered ? <><Text>{t.setup}</Text><Button title={t.start} onPress={() => void start()} />
          {status?.phase === 'starting' ? <Text>{t.starting}</Text> : null}
          {['unsupported', 'unavailable'].includes(status?.phase ?? '') ? <Text>{t.unsupported}</Text> : null}</> : null}
        {status?.registered && !status.destination ? <>
          <Text>{t.pair}</Text><Button title={t.discover} onPress={() => void act(() => phoneKeyboard!.discover())} />
          <Text>{t.choose}</Text>{status.devices.map((device) => <Button key={device.id}
            title={`${device.name} · ${device.id}`} disabled={status.phase === 'connecting'}
            onPress={() => void act(() => phoneKeyboard!.connect(device.id))} />)}
          {status.phase === 'connecting' ? <Text>{t.connecting}</Text> : null}
        </> : null}
        {status?.destination ? <>
          <Text style={styles.title}>{t.destination}: {status.destination.name}</Text>
          <Text>{status.destination.id}</Text><Text>{t.focus}</Text>
          <Button title={t.disconnect} onPress={() => void act(() => phoneKeyboard!.disconnect())} />
          <View style={styles.row}><Text style={styles.flex}>{t.layout}</Text>
            <Switch value={confirmedFor === status.connection}
              onValueChange={(value) => setConfirmedFor(value ? status.connection : null)}
              disabled={sending} accessibilityLabel={t.layout} /></View>
          {status.capsLock === true ? <Text accessibilityRole="alert">{t.caps}</Text> : null}
        </> : null}
        <Text>{t.limits}</Text>
        <TextInput
          style={[styles.input, { color: colours.text, borderColor: colours.line, backgroundColor: colours.card }]}
          placeholderTextColor={colours.muted} multiline value={draft}
          onChangeText={(text) => { setDraft(text); setSent(false) }}
          accessibilityLabel={t.preview} placeholder={t.preview} editable={!sending && !busy} maxLength={2000} />
        {draft && !validText ? <Text accessibilityRole="alert">{t.invalid}</Text> : null}
        <Button title={t.type} disabled={!ready || !validText} onPress={() => void send(draft)} />
        <View style={styles.row}>{controls.map((key) => <Button key={key} title={t[key]} disabled={!ready}
          onPress={() => void send(key, true)} />)}</View>
        {!model?.enabled ? <Text>{t.model}</Text> : null}
        <Button title={phase === 'recording' ? t.stopRecording : t.dictate}
          disabled={!model?.enabled || sending || busy || ['starting', 'stopping'].includes(phase)}
          onPress={() => { if (phase === 'recording') void stopRecording(); else void record() }} />
        {busy ? <Text>{t.transcribing}</Text> : null}
        {sending || busy || phase !== 'idle' ? <Button title={t.cancel} onPress={() => void cancel()} /> : null}
        {sent ? <Text accessibilityLiveRegion="polite">{t.sent}</Text> : null}
        {failed ? <Text accessibilityRole="alert">{t.failed}</Text> : null}
      </>}
    </ScrollView></SafeAreaView></Modal>
}
const styles = StyleSheet.create({
  safe: { flex: 1 }, body: { padding: 24, gap: 16, maxWidth: 700, width: '100%', alignSelf: 'center' },
  title: { fontSize: 24, fontWeight: '600' }, row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  flex: { flex: 1 }, input: { borderWidth: 1, borderColor: '#777', borderRadius: 8, minHeight: 100, padding: 12 },
})
