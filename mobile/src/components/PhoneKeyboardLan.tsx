import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, AppState, Linking, StyleSheet, View } from 'react-native'
import { computerLink, type LinkStatus } from '../../modules/nessie-phone-keyboard'
import { lanKeys, parsePairingLink, type PairingLink } from '../lib/computer-link'
import { ManualPairing, PairingScanner } from './ComputerPairing'
import { DictationButton as Button, DictationText as Text, useDictationColours } from './DictationSurface'
import type { KeyboardStrings, KeyboardTransport, TransportContext } from './phone-keyboard-transport'

type State = 'loading' | 'unpaired' | 'pairing' | 'connecting' | 'connected' | 'offline' | 'denied'
const accepts = (text: string) => text.length > 0 && text.length <= 2000

/**
 * iPhone: the phone dictates on the device and a paired computer on the local network types the text.
 * The computer is found again by its advertised id, and every request is pinned to its certificate.
 */
export const useLanKeyboard = (t: KeyboardStrings, { link }: TransportContext): KeyboardTransport => {
  const colours = useDictationColours()
  const [state, setState] = useState<State>('loading')
  const [computer, setComputer] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(() => link && !parsePairingLink(link) ? t.scanInvalid : null)
  const [mode, setMode] = useState<'scan' | 'manual' | null>(null)
  const [offered, setOffered] = useState<PairingLink | null>(() => link ? parsePairingLink(link) : null)
  const attempt = useRef(0)
  const current = useRef<State>('loading')
  current.current = state
  const settle = useCallback((status: LinkStatus, name?: string) => {
    if (status === 'ok') { setState('connected'); if (name) setComputer(name); setNotice(null); return }
    if (status === 'unpaired') { setState('unpaired'); setComputer(null); setNotice(t.removed); return }
    setState(status === 'denied' ? 'denied' : 'offline')
  }, [t])
  const connect = useCallback(async () => {
    if (!computerLink) return
    const run = ++attempt.current
    const saved = await computerLink.paired().catch(() => null)
    if (run !== attempt.current) return
    if (!saved) { setState('unpaired'); setComputer(null); return }
    setComputer(saved.name); setState('connecting')
    const result = await computerLink.connect().catch(() => ({ status: 'unreachable' as const, name: undefined }))
    if (run === attempt.current) settle(result.status, result.name)
  }, [settle])
  useEffect(() => {
    void connect()
    const changes = AppState.addEventListener('change', (value) => {
      if (value === 'active' && ['offline', 'denied'].includes(current.current)) void connect()
    })
    // The counter is the invalidation token, not a DOM ref: bumping it drops a connect still in flight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { attempt.current++; changes.remove() }
  }, [connect])
  const pair = async (target: PairingLink) => {
    if (!computerLink) return
    attempt.current++
    setMode(null); setOffered(null); setNotice(null); setState('pairing')
    const result = await computerLink.pair(target.host, target.port, target.id, target.fingerprint, target.code)
      .catch(() => ({ status: 'unreachable' as const, name: undefined }))
    if (result.status === 'ok') { settle('ok', result.name); return }
    setState('unpaired')
    setNotice(result.status === 'untrusted' ? t.untrusted : result.status === 'code' ? t.pairCode : t.pairFailed)
  }
  const forget = () => Alert.alert(t.forget, t.forgetConfirm, [
    { text: t.cancel, style: 'cancel' },
    { text: t.forget, style: 'destructive', onPress: () => void computerLink?.forget().then(() => {
      attempt.current++; setComputer(null); setNotice(null); setState('unpaired')
    }) },
  ])
  const line = state === 'connected' ? t.connected : state === 'connecting' ? t.connecting
    : state === 'denied' ? t.denied : t.offline
  const card = [styles.card, { backgroundColor: colours.card, borderColor: colours.line }]
  const panel = !computerLink ? <Text>{t.unavailable}</Text> : <>
    {computer ? <View style={card}>
      <Text style={styles.title}>{t.destination}: {computer}</Text>
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: state === 'connected' ? colours.accent : colours.danger }]} />
        <Text style={styles.flex} accessibilityLiveRegion="polite">{line}</Text>
      </View>
      {state === 'connected' ? <Text style={{ color: colours.muted }}>{t.lanFocus}</Text> : null}
      <View style={styles.row}>
        {state === 'offline' || state === 'denied'
          ? <Button primary title={t.reconnect} onPress={() => void connect()} /> : null}
        {state === 'denied' ? <Button title={t.settings} onPress={() => void Linking.openSettings()} /> : null}
        <Button danger title={t.forget} disabled={state === 'connecting'} onPress={forget} />
      </View>
    </View> : null}
    {!computer && state === 'pairing' ? <Text accessibilityLiveRegion="polite">{t.pairing}</Text> : null}
    {!computer && state === 'unpaired' ? <View style={card}>
      {notice ? <Text accessibilityRole="alert" style={{ color: colours.danger }}>{notice}</Text> : null}
      {offered ? <>
        <Text>{t.linkConfirm.replace('{host}', offered.host)}</Text>
        <Button primary title={t.pairNow} onPress={() => void pair(offered)} />
        <Button title={t.cancel} onPress={() => setOffered(null)} />
      </> : <>
        <Text>{t.lanSetup}</Text>
        <Button primary title={t.scan} onPress={() => setMode('scan')} />
        <Button title={t.manual} onPress={() => setMode(mode === 'manual' ? null : 'manual')} />
        {mode === 'manual' ? <ManualPairing t={t} onPair={(target) => void pair(target)} /> : null}
      </>}
    </View> : null}
    {mode === 'scan' ? <PairingScanner t={t} onCode={(target) => void pair(target)} close={() => setMode(null)} /> : null}
  </>
  return {
    available: computerLink !== null, intro: t.introLan, panel, keys: lanKeys, accepts, typesOnRecognition: true,
    ready: state === 'connected', limits: null, invalid: t.invalid, sent: t.typed, failed: t.lanFailed,
    send: async (value, control) => {
      if (!computerLink) throw new Error('unavailable')
      const status = control ? await computerLink.key(value) : await computerLink.type(value)
      if (status === 'ok') return
      if (status === 'unpaired') settle('unpaired')
      else if (status === 'unreachable') { setState('offline'); void connect() }
      throw new Error(status)
    },
    cancel: async () => undefined,
  }
}
const styles = StyleSheet.create({
  card: { padding: 20, gap: 14, borderWidth: 1, borderRadius: 22 },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '600' }, flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  dot: { width: 10, height: 10, borderRadius: 5 },
})
