import { useEffect, useState } from 'react'
import { AppState, PermissionsAndroid, Platform, StyleSheet, Switch, View } from 'react-native'
import { phoneKeyboard, type KeyboardStatus } from '../../modules/nessie-phone-keyboard'
import { DictationButton as Button, DictationText as Text } from './DictationSurface'
import type { ControlKey, KeyboardStrings, KeyboardTransport, TransportContext } from './phone-keyboard-transport'

const keys: readonly ControlKey[] = ['enter', 'backspace', 'tab', 'escape', 'left', 'right', 'up', 'down']
const accepts = (text: string) => text.length > 0 && text.length <= 2000 && /^[\x20-\x7e]+$/u.test(text)

/** Android: the phone registers as a Bluetooth HID keyboard and sends US-layout key reports. */
export const useBluetoothKeyboard = (t: KeyboardStrings, { sending }: TransportContext): KeyboardTransport => {
  const [status, setStatus] = useState<KeyboardStatus | null>(null)
  const [confirmedFor, setConfirmedFor] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const supported = Platform.OS === 'android' && Number(Platform.Version) >= 28 && phoneKeyboard !== null
  const act = async (action: () => Promise<unknown>) => {
    setFailed(false)
    try { await action() } catch { setFailed(true) }
  }
  useEffect(() => {
    if (!supported) return undefined
    let active = true
    const refresh = async () => {
      const keyboard = await phoneKeyboard?.status().catch(() => null)
      if (active) setStatus(keyboard ?? null)
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 500)
    const changes = AppState.addEventListener('change', (state) => { if (state !== 'active') setConfirmedFor(null) })
    return () => {
      active = false; clearInterval(timer); changes.remove()
      void phoneKeyboard?.stop().catch(() => undefined)
    }
  }, [supported])
  useEffect(() => { setConfirmedFor(null) }, [status?.destination?.id, status?.connection])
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
  const panel = !supported ? <Text>{t.unavailable}</Text> : <>
    {!status?.registered ? <><Text>{t.setup}</Text><Button primary title={t.start} onPress={() => void start()} />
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
    {failed ? <Text accessibilityRole="alert">{t.failed}</Text> : null}
  </>
  return {
    available: supported, intro: t.intro, panel, keys, accepts, typesOnRecognition: false,
    ready: Boolean(status?.destination && confirmedFor === status.connection && status.capsLock !== true),
    limits: t.limits, invalid: t.invalid, sent: t.sent, failed: t.failed,
    send: async (value, control) => {
      const id = status?.destination?.id
      if (!id || !phoneKeyboard || !status) throw new Error('destination')
      await phoneKeyboard.send(id, value, control, confirmedFor === status.connection, status.connection)
    },
    cancel: async () => { await phoneKeyboard?.cancel() },
  }
}
const styles = StyleSheet.create({
  title: { fontSize: 19, lineHeight: 26, fontWeight: '600' }, flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
})
