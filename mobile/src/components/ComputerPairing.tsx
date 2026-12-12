import { useCallback, useEffect, useRef, useState } from 'react'
import { Linking, Modal, StyleSheet, TextInput, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { computerLink, type FoundComputer } from '../../modules/nessie-phone-keyboard'
import { normaliseFingerprint, parsePairingLink, shortFingerprint, validManualCode,
  type PairingLink } from '../lib/computer-link'
import { DictationButton as Button, DictationText as Text, useDictationColours } from './DictationSurface'
import type { KeyboardStrings } from './phone-keyboard-transport'

/** Scans the computer's `nessie-dictation://pair` QR code. Only a complete v1 code is accepted. */
export const PairingScanner = ({ t, onCode, close }: {
  t: KeyboardStrings; onCode: (link: PairingLink) => void; close: () => void
}) => {
  const colours = useDictationColours()
  const [permission, request] = useCameraPermissions()
  const [invalid, setInvalid] = useState(false)
  const done = useRef(false)
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void request()
  }, [permission, request])
  const scanned = ({ data }: { data: string }) => {
    if (done.current) return
    const parsed = parsePairingLink(data)
    if (!parsed) { setInvalid(true); return }
    done.current = true
    onCode(parsed)
  }
  const blocked = permission !== null && !permission.granted && !permission.canAskAgain
  return <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={close}><SafeAreaProvider>
    <SafeAreaView style={[styles.flex, { backgroundColor: colours.background }]}>
      <View style={styles.header}><Text style={[styles.title, styles.flex]}>{t.scan}</Text>
        <Button title={t.cancel} onPress={close} /></View>
      <View style={styles.body}>
        {permission?.granted ? <CameraView style={[styles.camera, { borderColor: colours.line }]} facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={scanned} /> : null}
        <Text>{blocked ? t.camera : t.scanHelp}</Text>
        {blocked ? <Button title={t.settings} onPress={() => void Linking.openSettings()} /> : null}
        {permission && !permission.granted && permission.canAskAgain
          ? <Button primary title={t.allowCamera} onPress={() => void request()} /> : null}
        {invalid ? <Text accessibilityRole="alert" style={{ color: colours.danger }}>{t.scanInvalid}</Text> : null}
      </View>
    </SafeAreaView>
  </SafeAreaProvider></Modal>
}

type Search = { denied: boolean; computers: FoundComputer[] }
/** The fallback: find the computer on this network, compare its fingerprint, then type its 6-digit code. */
export const ManualPairing = ({ t, onPair }: { t: KeyboardStrings; onPair: (link: PairingLink) => void }) => {
  const colours = useDictationColours()
  const [search, setSearch] = useState<Search | null>(null)
  const [chosen, setChosen] = useState<FoundComputer | null>(null)
  // undefined while the computer is asked for its certificate; null when it gave none.
  const [fingerprint, setFingerprint] = useState<string | null | undefined>(undefined)
  const [code, setCode] = useState('')
  const run = useRef(0)
  const discover = useCallback(async () => {
    const token = ++run.current
    setSearch(null); setChosen(null)
    const found = await computerLink?.discover(4000).catch(() => null)
    if (token === run.current) setSearch(found ?? { denied: false, computers: [] })
  }, [])
  useEffect(() => {
    void discover()
    // The counter is the invalidation token, not a DOM ref: bumping it drops a search still in flight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { run.current++ }
  }, [discover])
  const choose = async (computer: FoundComputer) => {
    const token = ++run.current
    setChosen(computer); setFingerprint(undefined); setCode('')
    const value = await computerLink?.probe(computer.host, computer.port).catch(() => null)
    if (token === run.current) setFingerprint(value ? normaliseFingerprint(value) : null)
  }
  if (!search) return <Text accessibilityLiveRegion="polite">{t.searching}</Text>
  if (!chosen) return <>
    {search.denied ? <><Text accessibilityRole="alert">{t.denied}</Text>
      <Button title={t.settings} onPress={() => void Linking.openSettings()} /></> : null}
    {!search.denied && !search.computers.length ? <Text>{t.noneFound}</Text> : null}
    {search.computers.map((computer) => <Button key={computer.id} title={computer.name}
      onPress={() => void choose(computer)} />)}
    <Button title={t.searchAgain} onPress={() => void discover()} />
  </>
  return <>
    <Text style={styles.title}>{chosen.name}</Text>
    {fingerprint === undefined ? <Text accessibilityLiveRegion="polite">{t.connecting}</Text> : null}
    {fingerprint === null ? <><Text accessibilityRole="alert">{t.noFingerprint}</Text>
      <Button title={t.searchAgain} onPress={() => void discover()} /></> : null}
    {fingerprint ? <>
      <Text>{t.fingerprint.replace('{fingerprint}', '').trim()}</Text>
      <Text selectable style={styles.fingerprint}>{shortFingerprint(fingerprint)}</Text>
      <TextInput value={code} onChangeText={(value) => setCode(value.replace(/\D/gu, '').slice(0, 6))}
        keyboardType="number-pad" textContentType="oneTimeCode" maxLength={6} accessibilityLabel={t.codeLabel}
        placeholder={t.codeLabel} placeholderTextColor={colours.muted}
        style={[styles.code, { color: colours.text, borderColor: colours.line, backgroundColor: colours.card }]} />
      <Button primary title={t.pairNow} disabled={!validManualCode(code)} onPress={() => onPair({
        host: chosen.host, port: chosen.port, id: chosen.id, fingerprint, code })} />
      <Button title={t.searchAgain} onPress={() => void discover()} />
    </> : null}
  </>
}
const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 20 },
  body: { paddingHorizontal: 20, gap: 16 },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '600' },
  camera: { width: '100%', aspectRatio: 1, borderRadius: 22, borderWidth: 1, overflow: 'hidden' },
  fingerprint: { fontSize: 22, lineHeight: 30, fontWeight: '700', letterSpacing: 1, fontVariant: ['tabular-nums'] },
  code: { borderWidth: 1, borderRadius: 14, minHeight: 56, paddingHorizontal: 16, fontSize: 24, letterSpacing: 6 },
})
