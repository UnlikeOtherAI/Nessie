import { useEffect, useState } from 'react'
import { dictationMicrophone } from '../../modules/nessie-dictation'
import { startKeyboardSession, stopKeyboardSession } from '../lib/local-dictation'
import strings from '../../modules/nessie-dictation/keyboard-ios/host-strings.json'
import { DictationButton as Button, DictationText as Text } from './DictationSurface'

type Props = { locale: keyof typeof strings; disabled: boolean; onActive: (active: boolean) => void }
export const KeyboardSessionControl = ({ locale, disabled, onActive }: Props) => {
  const [expires, setExpires] = useState(0)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const t = strings[locale]
  useEffect(() => {
    let mounted = true
    const refresh = async () => {
      try {
        const state = JSON.parse(await dictationMicrophone.keyboardSessionStatus()) as { expires: number } | null
        if (mounted) { setExpires(state?.expires ?? 0); onActive(!!state) }
      } catch { if (mounted) { setFailed(true); onActive(false); setExpires(0) } }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 500)
    return () => { mounted = false; clearInterval(timer) }
  }, [onActive])
  const act = async (start: boolean) => {
    setPending(true); setFailed(false)
    try { if (start) await startKeyboardSession(); else await stopKeyboardSession() }
    catch { setFailed(true) } finally { setPending(false) }
  }
  return <>
    <Text>{t.sessionHelp}</Text>
    {expires ? <Text accessibilityLiveRegion="polite">{t.sessionOn.replace('{seconds}',
      String(Math.max(0, Math.ceil(expires - Date.now() / 1000))))}</Text> : null}
    <Button title={expires || pending ? t.sessionEnd : t.sessionStart}
      disabled={!expires && !pending && disabled} onPress={() => void act(!expires && !pending)} />
    {failed ? <Text accessibilityRole="alert">{t.error}</Text> : null}
  </>
}
